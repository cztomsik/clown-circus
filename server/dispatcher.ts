import { rowPatchOf, exhaustive } from './changes.ts';
import type { Change, CommitResult } from './changes.ts';
import type { Session } from './session.ts';
import { store } from './store.ts';
import { SseHub } from './hub.ts';

// One dispatch: persist → apply → publish. A persist throw applies/publishes nothing.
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

  apply(session: Session, change: Change, result: CommitResult): Change {
    if (result.last_activity !== undefined) session.row.last_activity = result.last_activity;
    Object.assign(session.row, rowPatchOf(change)); // the store's mapping, mirrored
    switch (change.kind) {
      case 'message.appended': {
        const message = { ...change.message, id: result.id };
        session.messages.push(message);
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
        break;
      case 'transcript.replaced':
        session.messages[0] = change.system;
        session.messages.length = 1;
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
      case 'row.patched':
      case 'run.completed':
      case 'run.failed':
      case 'session.created':
        break;
      default:
        exhaustive(change);
    }
    return change;
  }
}
