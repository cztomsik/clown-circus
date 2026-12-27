import { randomUUID } from 'node:crypto';
import { Session } from './session.ts';
import { HttpError } from './errors.ts';
import { db } from './db.ts';
import { Dispatcher } from './dispatcher.ts';

// SessionManager: the multi-session registry. Loads every session from the DB
// at startup (in-flight status -> idle), owns create/list/get/delete; the
// in-memory map is the hot state, the DB the record. Every Session gets a
// fresh Dispatcher (its own SSE hub); sessions are read back from the DB
// here, all writes go through the dispatcher.
export class SessionManager {
  sessions: Map<string, Session>;
  constructor() {
    this.sessions = new Map();
    this._load();
  }

  _load() {
    const bySession = new Map();
    for (const r of db.allMessages()) {
      if (!bySession.has(r.session_id)) bySession.set(r.session_id, []);
      bySession.get(r.session_id).push(r);
    }
    for (const row of db.allSessions()) {
      const s = new Session({ row: { ...row, archived: !!row.archived }, transcript: bySession.get(row.id) ?? [], dispatcher: new Dispatcher() });
      // An in-flight loop can't survive a restart: running/stopped -> idle.
      // The rewrite is not activity, and no client is listening yet.
      if (row.status === 'running' || row.status === 'stopped')
        s.patchRow({ status: 'idle' }, { touch: false, quiet: true });
      // A crash mid-tool-batch leaves a dangling tool_call tail — settle() strips it.
      s.settle({ touch: false, quiet: true });
      this.sessions.set(s.row.id, s);
    }
  }

  create({ cwd, model, reasoningEffort }) {
    const now = new Date().toISOString();
    const row = {
      id: randomUUID(),
      cwd,
      model,
      reasoning_effort: reasoningEffort,
      status: 'idle',
      created_at: now,
      last_activity: now,
      last_error: null,
      total_tokens: 0,
      archived: false,
      title: null,
    };
    const s = new Session({ row, dispatcher: new Dispatcher() });
    s.initialize(); // the row must be durable before the session is listed
    this.sessions.set(s.row.id, s);
    return s;
  }

  // Fork: a new session with the source's row fields (cwd, model, … — a fork
  // continues the same conversation), fresh id/timestamps, idle, and a deep
  // copy of the transcript. Allowed while the source is running — settle()
  // fixes a mid-turn copy.
  fork(id: string) {
    const src = this.require(id);

    const now = new Date().toISOString();
    const row = {
      ...src.row,
      id: randomUUID(),
      status: 'idle',
      created_at: now,
      last_activity: now,
      last_error: null,
      total_tokens: 0,
    };
    const s = new Session({ row, dispatcher: new Dispatcher() });
    s.importTranscript(src.messages.slice(1)); // system prompt is re-derived; row + messages land in one transaction
    s.settle({ touch: false, quiet: true }); // a running source may end with pending tool_calls
    this.sessions.set(s.row.id, s);
    return s;
  }

  list({ includeArchived = false } = {}) {
    return [...this.sessions.values()]
      .filter((s) => includeArchived || !s.row.archived)
      .sort((a, b) => (a.row.created_at < b.row.created_at ? -1 : a.row.created_at > b.row.created_at ? 1 : 0))
      .map((s) => s.meta());
  }

  get(id: string) {
    return this.sessions.get(id) ?? null;
  }

  require(id: string) {
    const s = this.get(id);
    if (!s) throw new HttpError(404, 'not_found', 'session not found');
    return s;
  }

  delete(id: string) {
    const s = this.get(id);
    if (!s) return false;
    s.destroy(); // aborts, deletes the row (messages cascade), ends the stream
    this.sessions.delete(id);
    return true;
  }
}
