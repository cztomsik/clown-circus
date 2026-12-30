import { EventEmitter } from 'node:events';
import { exhaustive, rowPatchOf } from './changes.ts';
import type { Change } from './changes.ts';

const MAX_EVENTS = 500; // bounded per-session replay ring for SSE `?since`

export type WireEvent =
  | { event: 'message'; data: { message: any } }
  | { event: 'remove'; data: { ids: number[] } }
  | { event: 'status'; data: { status: string; last_error: any } }
  | { event: 'refresh'; data: Record<string, never> }
  | { event: 'error'; data: { message: string } }
  | { event: 'done'; data: { total_tokens: number } };

export type StoredEvent = WireEvent & { seq: number };

export const toWire = (
  change: Change,
  { prevStatus, row }: { prevStatus: string; row: any },
): WireEvent[] => {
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
    case 'session.created':
    case 'transcript.imported':
      return [];
    default:
      return exhaustive(change);
  }
};

export class SseHub {
  seq: number;
  events: StoredEvent[];
  emitter: EventEmitter;

  constructor() {
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(0);
    this.seq = Date.now(); // clock-seeded: a stale `since` from a previous process 410s instead of replaying wrong events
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

  publishEvent(ev: WireEvent) {
    this.seq += 1;
    const rec: StoredEvent = { seq: this.seq, ...ev };
    this.events.push(rec);
    if (this.events.length > MAX_EVENTS) this.events.shift();
    this.emitter.emit('event', rec);
  }

  publish(change: Change, ctx: { prevStatus: string; row: any }) {
    for (const ev of toWire(change, ctx)) this.publishEvent(ev);
    if (change.kind === 'session.destroyed') this.emitter.emit('end');
  }
}
