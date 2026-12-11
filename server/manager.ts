import { randomUUID } from 'node:crypto';
import { Session } from './session.ts';
import { HttpError } from './errors.ts';
import { db } from './db.ts';

// SessionManager: the multi-session registry. Loads every session from the DB
// into memory at startup (resetting any in-flight status to idle), and owns
// create/list/get/delete + persist-on-change. The in-memory map is the hot
// state; the DB mirrors it as the system of record.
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
      // An in-flight loop can't survive a restart: running/stopped -> idle,
      // and a crash mid-tool-batch leaves a dangling tool_call tail the LLM
      // 400s on — settle() strips it (the same case fork() handles).
      const status = row.status === 'running' || row.status === 'stopped' ? 'idle' : row.status;
      // The session owns (mutates) its row object, so hand it a fresh copy;
      // !! normalizes SQLite's 0/1 to the boolean the API emits.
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

  // Fork a session: a new session with the source's row fields (cwd, model,
  // reasoning_effort, archived, title — a fork continues the same
  // conversation), fresh id/timestamps, idle status, last_error cleared,
  // total_tokens reset, and a deep copy of the transcript (the JSON
  // round-trip in importTranscript makes the copy fully independent of the
  // source's message objects). Allowed while the source is running: if the
  // copy ends mid-turn (an assistant tool_calls whose tool results have not
  // all arrived yet — an invalid LLM transcript), settle() strips that
  // message and its partial results; completed transcripts are copied
  // verbatim.
  fork(id) {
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

  get(id) {
    return this.sessions.get(id) ?? null;
  }

  require(id) {
    const s = this.get(id);
    if (!s) throw new HttpError(404, 'not_found', 'session not found');
    return s;
  }

  delete(id) {
    const s = this.get(id);
    if (!s) return false;
    s.destroy();
    this.sessions.delete(id);
    db.deleteSession(id);
    return true;
  }
}
