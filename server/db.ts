import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.ts';

const SCHEMA_VERSION = 8;

// Providers table (LLM endpoints); id + key semantics in providers.ts.
const PROVIDERS_DDL = `
    CREATE TABLE IF NOT EXISTS providers (
      id         TEXT PRIMARY KEY,
      base_url   TEXT NOT NULL,
      api_key    TEXT,
      created_at TEXT NOT NULL
    );
`;

const openDb = (dbFile: string) => {
  mkdirSync(dirname(dbFile), { recursive: true });
  const db = new DatabaseSync(dbFile);

  db.exec('PRAGMA journal_mode = DELETE;'); // keep a single self-contained file
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    ${PROVIDERS_DDL}
    CREATE TABLE IF NOT EXISTS sessions (
      id            TEXT PRIMARY KEY,
      cwd           TEXT NOT NULL,
      model         TEXT NOT NULL,
      reasoning_effort TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'idle',
      created_at    TEXT NOT NULL,
      last_activity TEXT NOT NULL,
      last_error    TEXT,
      total_tokens  INTEGER NOT NULL DEFAULT 0,
      archived      INTEGER NOT NULL DEFAULT 0,
      title         TEXT
    );
    CREATE TABLE IF NOT EXISTS messages (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      data       TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_cwd ON sessions (cwd);
    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages (session_id);
  `);
  // Versioned migrations: user_version tracks the schema. A DB at version v has
  // migrations 1..v applied; apply the pending ones (v+1 .. SCHEMA_VERSION) in
  // order. A fresh DB is v0 and the DDL above already carries every column, so
  // it only needs the bump below.
  const v = Number(db.prepare('PRAGMA user_version').get()!.user_version);
  if (v >= 1) {
    if (v < 2) db.exec('ALTER TABLE sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
    if (v < 3) {
      db.exec('BEGIN');
      try {
        db.exec('ALTER TABLE sessions ADD COLUMN total_tokens INTEGER NOT NULL DEFAULT 0');
        const upTok = db.prepare('UPDATE sessions SET total_tokens = ? WHERE id = ?');
        const insMsg = db.prepare('INSERT INTO messages (session_id, data) VALUES (?, ?)');
        for (const r of db.prepare('SELECT id, snapshot FROM sessions').all()) {
          const snap = r.snapshot ? JSON.parse(String(r.snapshot)) : {};
          const tokens = snap.total_tokens ?? 0;
          if (tokens) upTok.run(tokens, r.id);
          for (const m of snap.messages ?? []) {
            if (m.role === 'system') continue; // derived at load time, not stored
            insMsg.run(r.id, JSON.stringify(m));
          }
        }
        db.exec('ALTER TABLE sessions DROP COLUMN snapshot');
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
    if (v < 4) db.exec('ALTER TABLE sessions ADD COLUMN title TEXT');
    if (v < 5) db.exec('ALTER TABLE sessions ADD COLUMN reasoning_effort TEXT');
    if (v < 7) {
      // v7: `model`/`reasoning_effort` become NOT NULL. SET NOT NULL needs
      // SQLite 3.53+ (`ALTER TABLE … ALTER COLUMN … SET NOT NULL`); on an
      // already-NOT-NULL column it just replaces the constraint, so it is
      // harmless. NULLs are backfilled first so the constraint can be added.
      const sq = String(db.prepare('SELECT sqlite_version() AS v').get()!.v);
      const [maj, min] = sq.split('.').map(Number);
      if (maj < 3 || (maj === 3 && min < 53))
        throw new Error(`schema v7 requires SQLite 3.53+; found ${sq}`);
      db.exec('BEGIN');
      try {
        db.exec(`UPDATE sessions SET model = COALESCE(model, 'default') WHERE model IS NULL`);
        db.exec(`UPDATE sessions SET reasoning_effort = COALESCE(reasoning_effort, 'medium') WHERE reasoning_effort IS NULL`);
        db.exec('ALTER TABLE sessions ALTER COLUMN model SET NOT NULL');
        db.exec('ALTER TABLE sessions ALTER COLUMN reasoning_effort SET NOT NULL');
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
  }
  // v8: `model` now stores "<provider>:<model>". Seeds the `default` provider only
  // if the table is empty (one-time; a later wipe stays wiped) and re-points bare
  // model names to `default:<model>` — re-pointing `default` in the UI moves all those sessions with it.
  if (v < 8) {
    const seeded = db.prepare('SELECT 1 FROM providers LIMIT 1').get();
    if (!seeded)
      db.prepare('INSERT INTO providers (id, base_url, api_key, created_at) VALUES (?, ?, ?, ?)')
        .run('default', 'http://127.0.0.1:8080', null, new Date().toISOString());
    db.exec(`UPDATE sessions SET model = 'default:' || model WHERE model NOT LIKE '%:%'`);
  }
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);

  // Provider rows — includes `api_key` (providers.ts masks it out of responses).
  const providerAll = () => db.prepare('SELECT * FROM providers').all();

  // Upsert by id (create + partial update share one write).
  const providerReplace = (p) =>
    db.prepare(`INSERT INTO providers (id, base_url, api_key, created_at) VALUES (?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET base_url = excluded.base_url, api_key = excluded.api_key`)
      .run(p.id, p.base_url, p.api_key, p.created_at);

  const providerDelete = (id: string) => db.prepare('DELETE FROM providers WHERE id = ?').run(id);

  const upsertSession = (r) =>
    db
      .prepare(
        `INSERT INTO sessions (id, cwd, model, reasoning_effort, status, created_at, last_activity, last_error, total_tokens, archived, title)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           cwd = excluded.cwd,
           model = excluded.model,
           reasoning_effort = excluded.reasoning_effort,
           status = excluded.status,
           last_activity = excluded.last_activity,
           last_error = excluded.last_error,
           total_tokens = excluded.total_tokens,
           archived = excluded.archived,
           title = excluded.title`,
      )
      .run(r.id, r.cwd, r.model, r.reasoning_effort, r.status, r.created_at, r.last_activity, r.last_error, r.total_tokens, r.archived ? 1 : 0, r.title);

  const insertMessage = (sessionId: string, data: string) =>
    Number(db.prepare('INSERT INTO messages (session_id, data) VALUES (?, ?)').run(sessionId, data).lastInsertRowid);

  const allMessages = () => db.prepare('SELECT session_id, id, data FROM messages ORDER BY id').all();

  const deleteMessages = (ids: number[]) => {
    const del = db.prepare('DELETE FROM messages WHERE id = ?');
    for (const id of ids) del.run(id);
  };

  const updateMessage = (id: number, data: string) => db.prepare('UPDATE messages SET data = ? WHERE id = ?').run(data, id);

  // Single-level transaction for multi-write changes (dispatcher commits):
  // all writes land or none do; a throw rolls back and propagates.
  const transaction = (fn) => {
    db.exec('BEGIN');
    try {
      const r = fn();
      db.exec('COMMIT');
      return r;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };

  const allSessions = () => db.prepare('SELECT * FROM sessions').all();

  // Message rows go with the session (ON DELETE CASCADE, foreign_keys ON).
  const deleteSession = (id: string) => db.prepare('DELETE FROM sessions WHERE id = ?').run(id);

  return { close: () => db.close(), transaction, upsertSession, allSessions, allMessages, insertMessage, deleteMessages, updateMessage, deleteSession,
           providerAll, providerReplace, providerDelete };
};

export const db = openDb(config.dbFile);
