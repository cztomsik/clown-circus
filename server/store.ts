import { db } from './db.ts';
import { rowPatchOf, exhaustive } from './changes.ts';
import type { Change, CommitResult } from './changes.ts';
import type { Session } from './session.ts';

class PersistenceStore {
  prospective(session: Session, patch: any, touch = true) {
    return {
      ...session.row,
      ...patch,
      last_activity: touch === false ? session.row.last_activity : new Date().toISOString(),
    };
  }

  upsert(row: any) {
    db.upsertSession(row);
    return row.last_activity;
  }

  commit(session: Session, change: Change): CommitResult {
    const upsertRow = () => this.upsert(this.prospective(session, rowPatchOf(change), change.touch));
    switch (change.kind) {
      case 'message.appended': {
        let id: number;
        const last_activity = db.transaction(() => {
          id = db.insertMessage(session.row.id, JSON.stringify(change.message));
          return upsertRow();
        });
        return { id, last_activity };
      }
      case 'messages.removed':
      case 'transcript.replaced': // both delete a set of message rows, then upsert
        return db.transaction(() => {
          db.deleteMessages(change.ids);
          return { last_activity: upsertRow() };
        });
      case 'transcript.rewritten':
        return db.transaction(() => {
          for (const u of change.updates)
            db.updateMessage(u.id, JSON.stringify(u.message));
          return { last_activity: upsertRow() };
        });
      case 'row.patched':
      case 'session.created':
      case 'run.completed':
      case 'run.failed': // row-only kinds: the patch is rowPatchOf's
        return db.transaction(() => ({ last_activity: upsertRow() }));
      case 'transcript.imported': {
        const ids: number[] = [];
        const last_activity = db.transaction(() => {
          const act = upsertRow();
          for (const m of change.messages) ids.push(db.insertMessage(session.row.id, JSON.stringify(m)));
          return act;
        });
        return { ids, last_activity };
      }
      case 'session.destroyed':
        db.deleteSession(session.row.id);
        return {};
      default:
        return exhaustive(change);
    }
  }
}

export const store = new PersistenceStore();
