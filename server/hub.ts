import { EventEmitter } from 'node:events';
import { exhaustive, rowPatchOf } from './changes.ts';
import type { Change } from './changes.ts';

const MAX_EVENTS = 500; // bounded per-session replay ring for SSE `?since`

// The wire vocabulary: one discriminated shape per SSE event, `data` is the
// JSON payload. The client types its handlers from this union (webui/api.ts).
export type WireEvent =
  | { event: 'message'; data: { message: any } }
  | { event: 'remove'; data: { ids: number[] } }
  | { event: 'status'; data: { status: string; last_error: any } }
  | { event: 'refresh'; data: Record<string, never> }
  | { event: 'error'; data: { message: string } }
  | { event: 'done'; data: { total_tokens: number } };

// A wire event as stored in the ring / fanned out: `seq` assigned on publish.
export type StoredEvent = WireEvent & { seq: number };

// Pure change → wire-event translation, kept side-effect-free so the mapping
// is testable without a hub. `prevStatus` is the session's status before the
// change, so a status event goes out only when the status actually moved (a
// `run.completed` to the status the session already reports is
// persistence-only). `row` is the session row after the change was applied.
export const toWire = (
  change: Change,
  { prevStatus, row }: { prevStatus: string; row: any },
): WireEvent[] => {
  // A status event rides last_error from the applied row, so the client's
  // banner updates on the transition, not on a later re-fetch. Derived once
  // via rowPatchOf — the same mapping store/apply use — instead of
  // re-checking per kind; callers keep their event order (e.g. run.failed
  // reports `error` before the `status` it implies).
  const status = (): WireEvent[] => {
    const s = rowPatchOf(change).status;
    return s && s !== prevStatus ? [{ event: 'status', data: { status: s, last_error: row.last_error } }] : [];
  };
  switch (change.kind) {
    case 'message.appended':
      return [{ event: 'message', data: { message: change.message } }];
    case 'messages.removed':
      return change.ids.length ? [{ event: 'remove', data: { ids: change.ids } }] : [];
    case 'transcript.rewritten':
    case 'transcript.replaced':
      return [...status(), { event: 'refresh', data: {} }];
    case 'row.patched':
      return status();
    case 'run.failed':
      return [{ event: 'error', data: { message: change.error } }, ...status()];
    case 'run.completed':
      return [...status(), { event: 'done', data: { total_tokens: change.total_tokens } }];
    case 'session.destroyed':
      return [{ event: 'status', data: { status: 'stopped', last_error: row.last_error } }];
    // No wire events: create/import are always dispatched quiet.
    case 'session.created':
    case 'transcript.imported':
      return [];
    default:
      return exhaustive(change);
  }
};

// The SSE source: seq assignment + replay ring + fan-out. The sole
// translator from domain changes to wire events is toWire above; the hub
// only stamps `seq` and broadcasts. Knows nothing about the DB or the
// session's state.
export class SseHub {
  seq: number;
  events: StoredEvent[];
  emitter: EventEmitter;

  constructor() {
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(0);
    // Seed the seq from the clock (per process): a stale cross-process `since`
    // from an older server process is then always far below this stream's ring
    // and gets cleanly 410'd instead of replaying the wrong process's events.
    this.seq = Date.now();
    this.events = [];
  }

  on(event: string, fn: (...args: any[]) => void) {
    this.emitter.on(event, fn);
  }

  off(event: string, fn: (...args: any[]) => void) {
    this.emitter.off(event, fn);
  }

  eventsSince(seq: number) {
    return this.events.filter((e) => e.seq > seq);
  }

  // Append a wire event to the ring and fan it out; `seq` is assigned here,
  // so the ring and the live stream can never disagree on ordering.
  publishEvent(ev: WireEvent) {
    this.seq += 1;
    const rec: StoredEvent = { seq: this.seq, ...ev };
    this.events.push(rec);
    if (this.events.length > MAX_EVENTS) this.events.shift();
    this.emitter.emit('event', rec);
  }

  // Publish the wire events for a committed change. `end` is the one
  // unsequenced signal: it closes live streams after the `status: stopped`
  // above has gone out (destroyed sessions 404 on any later connection, so
  // there is nothing to replay).
  publish(change: Change, ctx: { prevStatus: string; row: any }) {
    for (const ev of toWire(change, ctx)) this.publishEvent(ev);
    if (change.kind === 'session.destroyed') this.emitter.emit('end');
  }
}
