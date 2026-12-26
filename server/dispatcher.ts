import type { Change, CommitResult } from './changes.ts';
import type { Session } from './session.ts';
import { store } from './store.ts';
import { SseHub } from './hub.ts';

// The mediator between Session state and its side effects. One synchronous
// dispatch, in a fixed order:
//
//   1. persist  — the store commits the change in one DB transaction and
//                 returns the rowids / last_activity it wrote;
//   2. apply    — the in-memory state is updated to match what was written
//                 (pure, infallible: push / splice / assign);
//   3. publish  — the hub derives the wire events from the committed change.
//
// If step 1 throws, nothing was applied and nothing was published. Because
// dispatch is synchronous, a caller that appends a message sees it durable
// and visible before it advances (the Loop's emit-before-tool invariant).
// A destroyed session swallows every further dispatch.
export class Dispatcher {
  hub: SseHub;

  constructor() {
    this.hub = new SseHub();
  }

  dispatch(session: Session, change: Change) {
    if (session.destroyed) return;
    const prevStatus = session.row.status;
    const result = store.commit(session, change);
    const applied = this.apply(session, change, result); // carries assigned rowids
    if (!change.quiet) this.hub.publish(applied, { prevStatus, row: session.row });
  }

  // Mirror the committed change into memory. `result` carries what the store
  // actually wrote (rowids, last_activity) — never invent it here. Rowids land
  // on copies of the messages, never on the change itself; the returned change
  // is what publish sees, so memory and the wire carry the same objects.
  apply(session: Session, change: Change, result: CommitResult): Change {
    if (result.last_activity !== undefined) session.row.last_activity = result.last_activity;
    switch (change.kind) {
      case 'message.appended': {
        const message = { ...change.message, id: result.id };
        session.messages.push(message);
        if (change.rowPatch) Object.assign(session.row, change.rowPatch);
        return { ...change, message };
      }
      case 'messages.removed':
        session.messages.splice(change.start, change.end - change.start);
        break;
      case 'transcript.rewritten':
        for (const u of change.updates) {
          const i = session.messages.findIndex((m) => m.id === u.id);
          if (i !== -1) session.messages[i] = u.message;
        }
        Object.assign(session.row, change.rowPatch);
        break;
      case 'transcript.replaced':
        // Keep array identity: an in-flight next() holds the array reference.
        session.messages[0] = change.system;
        session.messages.length = 1;
        Object.assign(session.row, change.rowPatch);
        break;
      case 'row.patched':
        Object.assign(session.row, change.patch);
        break;
      case 'run.completed':
        Object.assign(session.row, { status: change.status, last_error: null });
        break;
      case 'run.failed':
        Object.assign(session.row, { status: 'error', last_error: change.error });
        break;
      case 'transcript.imported': {
        const messages = change.messages.map((m, i) => ({ ...m, id: result.ids?.[i] }));
        session.messages.push(...messages);
        return { ...change, messages };
      }
      case 'session.destroyed':
        session.destroyed = true;
        if (session.loop) session.loop.running = false; // reads as settled at once
        break;
      // session.created: the row was already built by the caller.
    }
    return change;
  }
}
