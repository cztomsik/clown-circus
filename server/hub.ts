import { EventEmitter } from 'node:events';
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

  // Derive + publish the wire events for a committed change. `prevStatus` is
  // the session's status before the change, so a status event goes out only
  // when the status actually moved (a `run.completed` to the status the
  // session already reports is persistence-only, like the old setStatus).
  // `row` is the session row after the change was applied, for last_error.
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
        if (change.rowPatch.status && change.rowPatch.status !== prevStatus)
          this.publishEvent('status', { status: change.rowPatch.status, last_error: row.last_error });
        this.publishEvent('refresh', {});
        break;
      }
      case 'row.patched':
        if ('status' in change.patch && change.patch.status !== prevStatus)
          this.publishEvent('status', { status: change.patch.status, last_error: row.last_error });
        break;
      case 'run.failed':
        this.publishEvent('error', { message: change.error });
        if (prevStatus !== 'error')
          this.publishEvent('status', { status: 'error', last_error: change.error });
        break;
      case 'run.completed':
        if (change.status !== prevStatus)
          this.publishEvent('status', { status: change.status, last_error: row.last_error });
        this.publishEvent('done', { total_tokens: change.total_tokens });
        break;
      case 'session.destroyed':
        this.publishEvent('status', { status: 'stopped', last_error: row.last_error });
        this.emitter.emit('end');
        break;
    }
  }
}
