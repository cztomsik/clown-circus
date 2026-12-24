import { randomUUID } from 'node:crypto';
import { Session } from './session.ts';
import { HttpError } from './errors.ts';
import { db } from './db.ts';

// SessionManager: the multi-session registry. Loads every session from the DB
// at startup (in-flight status -> idle), owns create/list/get/delete +
// persist-on-change; the in-memory map is the hot state, the DB the record.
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
      // An in-flight loop can't survive a restart: running/stopped -> idle; a
      // crash mid-tool-batch leaves a dangling tool_call tail — settle() strips it.
      const status = row.status === 'running' || row.status === 'stopped' ? 'idle' : row.status;
      // Fresh row copy (the session owns + mutates it); !! normalizes SQLite's 0/1.
      const s = new Session({ row: { ...row, status, archived: !!row.archived }, transcript: bySession.get(row.id) ?? [] });
      s.settle();
      this.sessions.set(s.row.id, s);
      s.persist(false); // status rewrite is not activity: keep the stored timestamp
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
    const s = new Session({ row });
    s.persist();
    this.sessions.set(s.row.id, s);
    return s;
  }

  // Fork: a new session with the source's row fields (cwd, model, … — a fork
  // continues the same conversation), fresh id/timestamps, idle, and a deep
  // copy of the transcript (importTranscript's JSON round-trip). Allowed while
  // the source is running — settle() fixes a mid-turn copy.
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
    const s = new Session({ row });
    s.persist(); // the session row must exist before its message rows (FK)
    s.importTranscript(src.messages.slice(1)); // system prompt is re-derived
    s.settle(); // a running source may end with pending tool_calls
    this.sessions.set(s.row.id, s);
    return s;
  }

  list({ includeArchived = false } = {}) {
    return [...this.sessions.values()]
      .filter((s) => includeArchived || !s.row.archived)
      .sort((a, b) => (a.row.last_activity < b.row.last_activity ? 1 : -1))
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
    s.destroy();
    this.sessions.delete(id);
    db.deleteSession(id);
    return true;
  }
}
