import { db } from './db.ts';
import type { Change, CommitResult } from './changes.ts';
import type { Session } from './session.ts';

// The persistence subscriber: the only code that writes session state to the
// DB. Every commit runs in one transaction and returns the assigned rowids
// + the last_activity it persisted, so the Dispatcher can apply exactly
// what was written. It never mutates the session's in-memory state.
class PersistenceStore {
  // The row as it should be stored: patch applied, last_activity bumped
  // unless touch === false (a persist IS activity; startup reloads are not).
  prospective(session: Session, patch: any = {}, touch = true) {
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
    switch (change.kind) {
      case 'message.appended': {
        let id: number;
        const last_activity = db.transaction(() => {
          id = db.insertMessage(session.row.id, JSON.stringify(change.message));
          return this.upsert(this.prospective(session, change.rowPatch ?? {}));
        });
        return { id, last_activity };
      }
      case 'messages.removed':
        return db.transaction(() => {
          db.deleteMessages(change.ids);
          return { last_activity: this.upsert(this.prospective(session, {}, change.touch)) };
        });
      case 'transcript.rewritten':
        return db.transaction(() => {
          for (const u of change.updates)
            db.updateMessage(u.id, JSON.stringify(u.message));
          return { last_activity: this.upsert(this.prospective(session, change.rowPatch, change.touch)) };
        });
      case 'transcript.replaced':
        return db.transaction(() => {
          db.deleteMessages(change.ids);
          return { last_activity: this.upsert(this.prospective(session, change.rowPatch)) };
        });
      case 'row.patched':
        return db.transaction(() => ({ last_activity: this.upsert(this.prospective(session, change.patch, change.touch)) }));
      case 'run.completed':
        return db.transaction(() => ({
          last_activity: this.upsert(this.prospective(session, { status: change.status, last_error: null })),
        }));
      case 'run.failed':
        return db.transaction(() => ({
          last_activity: this.upsert(this.prospective(session, { status: 'error', last_error: change.error })),
        }));
      case 'session.created':
        return db.transaction(() => ({ last_activity: this.upsert(this.prospective(session)) }));
      case 'transcript.imported': {
        // The session row must exist before its message rows (FK), so both
        // land in one transaction — a failed import leaves no half-session.
        const ids: number[] = [];
        const last_activity = db.transaction(() => {
          const act = this.upsert(this.prospective(session));
          for (const m of change.messages) ids.push(db.insertMessage(session.row.id, JSON.stringify(m)));
          return act;
        });
        return { ids, last_activity };
      }
      case 'session.destroyed':
        // Messages cascade with the session row (ON DELETE CASCADE).
        db.deleteSession(session.row.id);
        return {};
    }
  }
}

// Stateless — one shared instance; every session's Dispatcher commits through it.
export const store = new PersistenceStore();
