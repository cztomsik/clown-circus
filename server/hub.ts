import { EventEmitter } from 'node:events';
import { exhaustive } from './changes.ts';
import type { Change } from './changes.ts';

const MAX_EVENTS = 500; // bounded per-session replay ring for SSE `?since`

// The SSE source: seq assignment + replay ring + fan-out, and the sole
// translator from domain changes to wire events. Knows nothing about the
// DB or the session's state — it only derives wire events from a committed
// change (plus the status the session had before it).
export class SseHub {
  seq: number;
  events: any[];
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
  publishEvent(event: string, data: any) {
    this.seq += 1;
    const rec = { seq: this.seq, event, data };
    this.events.push(rec);
    if (this.events.length > MAX_EVENTS) this.events.shift();
    this.emitter.emit('event', rec);
  }

  // A status event rides last_error from the applied row, so the client's
  // banner updates on the transition, not on a later re-fetch.
  statusEvent(status: string, row: any) {
    this.publishEvent('status', { status, last_error: row.last_error });
  }

  // Derive + publish the wire events for a committed change. `prevStatus` is
  // the session's status before the change, so a status event goes out only
  // when the status actually moved (a `run.completed` to the status the
  // session already reports is persistence-only, like the old setStatus).
  // `row` is the session row after the change was applied.
  publish(change: Change, { prevStatus, row }: { prevStatus: string; row: any }) {
    switch (change.kind) {
      case 'message.appended':
        this.publishEvent('message', { message: change.message });
        break;
      case 'messages.removed':
        if (change.ids.length) this.publishEvent('remove', { ids: change.ids });
        break;
      case 'transcript.rewritten':
      case 'transcript.replaced': {
        const status = change.rowPatch.status;
        if (status && status !== prevStatus) this.statusEvent(status, row);
        this.publishEvent('refresh', {});
        break;
      }
      case 'row.patched': {
        const status = change.patch.status;
        if (status && status !== prevStatus) this.statusEvent(status, row);
        break;
      }
      case 'run.failed':
        this.publishEvent('error', { message: change.error });
        if (prevStatus !== 'error') this.statusEvent('error', row);
        break;
      case 'run.completed':
        if (change.status !== prevStatus) this.statusEvent(change.status, row);
        this.publishEvent('done', { total_tokens: change.total_tokens });
        break;
      case 'session.destroyed':
        this.statusEvent('stopped', row);
        this.emitter.emit('end');
        break;
      // No wire events: create/import are always dispatched quiet.
      case 'session.created':
      case 'transcript.imported':
        break;
      default:
        exhaustive(change);
    }
  }
}
