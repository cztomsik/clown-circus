# Clown-Circus — Specification

A **headless, multi-session** agent server built on **Express**, with a
**web UI** as its sole public interface. It runs any number of independent
agent **sessions**, each with its own working directory, conversation state,
and running agent loop, all driven through the web UI (served at `/`), a pure
client of the server's internal REST + Server-Sent Events (SSE) API. All
sessions and their conversations persist in a local **SQLite** file, so state
survives restarts.

- **Runtime**: Node.js 26.x, TypeScript (ESM). The server runs as `.ts` with
  no build step (Node strips the types); the web UI's `.tsx` modules are
  bundled by a one-shot `npm run build` (§5.5).
- **Storage**: the builtin `node:sqlite` module — no external DB server.
- **No TUI, no terminal.** Everything is an HTTP endpoint.

This spec records the decisions and invariants. For concrete request/response
shapes, the code is the reference (`server/` routes, `webui/api.ts` client).

---

## 1. Non-Goals

- No terminal client or any non-HTTP control surface.
- The REST + SSE API (§5) is **internal** — an implementation detail of the
  web UI, not a stable contract; expect it to change.
- No auth, multi-tenancy, rate limiting, or TLS (single-user, local tool;
  binds `127.0.0.1` by default).
- No external database server; SQLite is the sole system of record
  (single-writer process; no file-based session exports).
- No horizontal scaling / multi-process access to the DB.
- No session TTL / garbage collection — sessions persist until deleted.
- Only **manual** `/compact` in v1 — no two-phase auto-compact.
- No change to the LLM contract: OpenAI-compatible `/v1/chat/completions`,
  any number of them as named **providers** (§5.2).

---

## 2. Architecture

```
   Web UI (browser) ──▶ Express app ──▶ SessionManager ──▶ map<id, Session>
   (REST + SSE)                              │                (in-memory hot state)
                                             └──▶ SQLite (clown.db) — system of record
                                                 │ tool calls (run in session cwd)
                                                 ▼
                                   Filesystem + shell → LLM (a DB `provider`)
```

- **Process model**: an in-process `async` agent loop; one active run per
  session.
- **Concurrency**: each `Session` has a single-flight `running` flag —
  run-starting calls (`send`/`retry`/`retry-turn`/`compact`/`init`) reject
  with `409 session_busy` while it is set. `stop` is **cooperative**
  cancellation: a shared `AbortController` aborts the in-flight LLM request
  and the `run_command` process group, and the loop checks it between turns
  and tool calls. Sessions are independent; a slow session never blocks
  others.
- **Components**: one file per concern under `server/` (source map in
  [AGENTS.md](AGENTS.md)). The SQLite store is the sole system of record.

---

## 3. Data Model

### 3.1 Transcript

The per-session conversation is persisted **one message per row** in
`messages`: `data` is the JSON of one OpenAI chat message (`role`; `content`
as a string or an array of content parts — image messages carry base64
data-URLs; `tool_calls` on assistant messages, `tool_call_id` on tool
results). Row order = transcript order (gaps after deletes are fine). It is
an internal format and may evolve freely.

Two things are **not stored**:

- **System prompt** — derived from the session `cwd` at load and on `clear`
  (§7); lives in memory as `messages[0]`; included in `GET /sessions/:id`
  so the web UI can show it.
- **Todos** — the web UI derives them from the last `write_todos` tool call
  in the transcript.

`total_tokens` (the last LLM `usage.total_tokens`) is a column on `sessions`.

### 3.2 SQLite schema

A single file: `<home>/clown.db` (default `~/.clown`; `--home`/`CLOWN_HOME`).

```sql
CREATE TABLE providers (
  id         TEXT PRIMARY KEY,   -- the provider's name (^[A-Za-z0-9_]+$); immutable — it is the provider part of sessions' model refs (§5.2)
  base_url   TEXT NOT NULL,      -- OpenAI-compatible endpoint (trailing slashes stripped)
  api_key    TEXT,               -- nullable; write-only (responses carry has_key, never the key)
  created_at TEXT NOT NULL       -- ISO 8601
);

CREATE TABLE sessions (
  id             TEXT PRIMARY KEY,  -- UUIDv4, server-generated
  cwd            TEXT NOT NULL,     -- absolute working directory
  model          TEXT NOT NULL,     -- model ref "<provider>:<model>" (last used, set on send); the UI pre-fills its picker from it
  reasoning_effort TEXT NOT NULL,   -- last-used effort (set on send); passed verbatim to every LLM call
  status         TEXT NOT NULL DEFAULT 'idle',  -- idle | running | error | stopped
  created_at     TEXT NOT NULL,
  last_activity  TEXT NOT NULL,
  last_error     TEXT,
  total_tokens   INTEGER NOT NULL DEFAULT 0,
  archived       INTEGER NOT NULL DEFAULT 0,    -- UI grouping flag: `GET /sessions` always includes it, the client filters
  title          TEXT                        -- set once from the first user-sent message
);

CREATE TABLE messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,  -- global; per-session order = order of id
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  data       TEXT NOT NULL                      -- JSON message (the system prompt is never stored)
);
-- indexes: sessions(cwd), messages(session_id)
```

Migrations are idempotent DDL plus `user_version`-gated steps, all in
`server/db.ts` — the version history is git history, not spec.

### 3.3 Runtime model

An in-memory `Session` = the DB row + the loaded transcript (system prompt
prepended) + the in-flight `Loop` (owns `running` + `AbortController`; null
when idle) + a `Dispatcher` — the only path state changes take to the DB
and SSE (persist in one transaction → apply in memory → publish). `Session`
computes domain changes (`server/changes.ts`); `store.ts` writes, `hub.ts`
emits. **`SessionMeta`** — what listings expose — is the row plus
`message_count`; the raw messages are not included in list responses.

- `title` is set **once**, from the first user-*sent* message (whitespace
  collapsed, 80-char cap), so internal prompts (compact) can't claim it;
  `clear` resets it, `compact` keeps it, `fork` copies it. The UI falls back
  to the `cwd` basename when it is null.
- `model` / `reasoning_effort` are last-used values persisted on send;
  `retry`/`init`/`compact` reuse them, `fork` copies them.

---

## 4. Session Lifecycle

1. **Created** via `POST /sessions` → row inserted, loaded into memory,
   `idle`.
2. **Running** while an agent loop is active. Every state change is
   upserted to SQLite.
3. **Idle** again when the loop finishes.
4. **Error** if the loop throws — `last_error` is set and persisted; the
   session remains reusable (a new message starts a fresh run).
5. **Destroyed** via `DELETE /sessions/:id` (aborts any running loop,
   removes the row — messages cascade — drops from memory).

**Archived** is an orthogonal flag, not a status: `archive`/`unarchive` set and
clear it, and `GET /sessions` lists the session either way — hiding archived
ones is the UI's grouping choice, filtered client-side. It is metadata-only
(allowed while running, never touches the conversation) and the session
stays fully addressable by id.

**Persistence is continuous**: the DB is the system of record, so state is
written on every transition (create, message, status change, error, delete)
— not an optional auto-save. Every transition is one synchronous dispatch:
the store commits it in a single SQLite transaction, then the in-memory
state is applied, then the SSE event publishes — a failed write leaves
neither memory nor the stream changed.

**Restart semantics**: at startup all sessions load into memory. A session
persisted as `running`/`stopped` (killed mid-run) resets to `idle`, and its
transcript is **settled**: a crash mid tool-batch can leave a dangling
assistant `tool_calls` message whose results never arrived — an invalid
transcript the LLM 400s on — so that tail is stripped on load.

---

## 5. HTTP API (internal)

> **Internal API.** The web UI is the sole public interface; this API is its
> backend, not a stable contract. Shapes live in `server/app.ts` (routes) and
> `webui/api.ts` (the client mirror).

Base path `/`. All bodies/responses JSON except the SSE endpoint. Errors:
`4xx`/`5xx` with `{ "error": { "code", "message" } }`.

### 5.1 Endpoints

| Method | Path | Notes |
|--------|------|-------|
| `GET` | `/health` | Liveness probe |
| `GET` | `/providers` | List (masked rows: `id`, `base_url`, `has_key`, `created_at`) |
| `POST` | `/providers` | Create: `{ name, base_url, api_key? }` → `201`. `name` **is** the `id` (immutable; letters/digits/underscore) |
| `GET` | `/providers/:id/models` | Proxies the endpoint's `GET /v1/models` — the model picker's source |
| `PUT` | `/providers/:id` | Partial update (`base_url` and/or `api_key` — a string sets, `null`/`""` clears); `id` immutable |
| `DELETE` | `/providers/:id` | Plain delete → `204`. Sessions' refs naming it stop resolving (`404` until re-picked) |
| `GET` | `/config` | Read-only effective config (home, timeout_ms, host, port) |
| `GET` | `/sessions` | List `SessionMeta[]` in `created_at` order (oldest first — stable; rows never jump on activity); archived included — the UI filters |
| `POST` | `/sessions` | Create: `cwd` (absolute; optional `create: true` creates a missing dir recursively), `model` ref, `reasoning_effort` — all required → `201` |
| `GET` | `/sessions/:id` | Full session: meta + `messages` (incl. the derived system prompt) + `event_seq` — the resume position for the live SSE stream (§5.3) |
| `DELETE` | `/sessions/:id` | Stop + delete (memory + DB) |
| `POST` | `/sessions/:id/messages` | Send: `message` (non-empty string, or non-empty content-part array with base64 data-URL images; JSON body limit 25 MB) + `model` + `reasoning_effort` → `202` (async run) |
| `POST` | `/sessions/:id/stop` | Cooperatively abort the run → `200` (no-op if idle) |
| `POST` | `/sessions/:id/undo` | Pop the last message (returned as `undone`) |
| `POST` | `/sessions/:id/undo-turn` | Strip the last **tool-calling turn** (assistant `tool_calls` + its results) without re-running; `400` if none |
| `POST` | `/sessions/:id/retry` | Roll back to the last user message and re-run → `202` |
| `POST` | `/sessions/:id/retry-turn` | Like `retry` but rolls back to before the last **assistant** message (reaches a poisoned mid-turn response) → `202` |
| `POST` | `/sessions/:id/clear` | Clear history, keep the system message (re-derives the prompt) → `200` |
| `POST` | `/sessions/:id/trim` | Body `{ keep: n }` (non-negative int): in every turn older than the last n assistant turns, truncate bulky `role=tool` results and delete reasoning; user/assistant text and tool-call invocations untouched; idempotent |
| `POST` | `/sessions/:id/compact` | Two-phase summarize-then-replace compaction → `202` (starts a run) |
| `POST` | `/sessions/:id/init` | Convenience: send the prompt that triggers the built-in `init` skill → `202` |
| `POST` | `/sessions/:id/fork` | Deep-copy the transcript into a new session (same `cwd`/`model`/archived; a running source's dangling tail is settled) → `201` |
| `POST` | `/sessions/:id/archive` · `/unarchive` | Flag only → `200` |
| `GET` | `/sessions/:id/events` | SSE stream (§5.3) |

Rules: run-starting calls reject `409` while running; only `stop` and
`archive`/`unarchive` (plus `fork`, which never touches the source) are
allowed mid-run. `undo`/`undo-turn`/`clear`/`trim` are synchronous state
edits — they implicitly `stop` a running session first, clear `last_error`,
and settle a transient status (`error`/`stopped`) back to `idle`.

### 5.2 Model refs & API keys

A session pins its model as one string — the ref `"<provider>:<model>"`
(split on the **first** `:`, so the model part may contain one). It is
resolved into the provider row **right before each request** — no
per-session provider column to sync, so provider edits apply on the next
request. Malformed ref → `400`; unknown provider → `404` (checked before the
session is created / the busy check).

**API keys are write-only**: they flow in only (`POST`/`PUT` bodies); every
response masks them to a `has_key` boolean. A key never leaves the server and
is never logged.

### 5.3 SSE

`GET /sessions/:id/events` — one `text/event-stream` per session. Every
event carries a monotonic `id:` (per-session seq, seeded from `Date.now()`
per process so a stale cross-process `since` can never replay another
process's ring).

| Event | Data (JSON) | Emitted when |
|-------|-------------|--------------|
| `message` | `{ message: Message & { id } }` | Every appended message; `id` is its rowid (the derived system prompt is row-less and never appears) |
| `remove` | `{ ids: [n, …] }` | Stored messages deleted by a contiguous edit (undo/undo-turn/retry/retry-turn, a mid-batch stop's settle) — the client filters them out of its transcript |
| `refresh` | `{}` (bodyless) | A wholesale transcript rewrite (clear/trim/compact) — the client refetches `GET /sessions/:id` |
| `status` | `{ status, last_error }` | State transitions (`last_error` rides along so the error banner updates on the transition) |
| `error` | `{ message }` | Loop error |
| `done` | `{ total_tokens }` | Run completed |
| `pong` | `{}` | Client `ping` (keepalive) |

Full state has exactly one source: `GET /sessions/:id` — a consistent
snapshot that carries `event_seq`, the position from which the client's
live stream begins. The stream carries granular events only; `since` always
comes from a fresh snapshot, never a remembered `Last-Event-ID`, so a
snapshot always matches the process serving the stream.

- **Resume** (`?since=<seq>` / `Last-Event-ID`) is decided **before** the
  stream opens: `since` at/past the current seq streams live-only; if the
  bounded ring (500 events) still covers `since + 1`, the missed events
  replay; anything older is a gap the stream can't heal — `410
  replay_gap`, and the client refetches the detail and reconnects at the
  new `event_seq`. There is no in-band recovery frame — a live client can't
  desync, so rejection only ever happens on resume.
- A **fresh** connection (no `since`/`Last-Event-ID`) streams live-only;
  the client loads its state from `GET /sessions/:id` and resumes at its
  `event_seq`.
- Heartbeat: an SSE comment (`: keep-alive`) every 15 s.

### 5.4 Errors

| HTTP | `code` | Meaning |
|------|--------|---------|
| `400` | `bad_request` | Malformed body / missing `cwd`, `model`, or `reasoning_effort` / malformed model ref / non-`keep` trim body |
| `404` | `not_found` | Unknown session / `cwd` missing on create (without `create: true`) / unknown provider |
| `409` | `session_busy` | Run-starting call while `running` |
| `410` | `replay_gap` | SSE `since` older than the replay ring covers (refetch the session, resume at its `event_seq`) |
| `500` | `internal` | Unhandled server error (incl. DB) |
| `502` | `llm_unavailable` | LLM endpoint unreachable / HTTP error |
| `504` | `llm_timeout` | LLM request exceeded the configured timeout |

### 5.5 Web UI

Served at `GET /` from `webui/`: a thin shell page plus pre-built assets —
`npm run build` bundles the `.tsx` modules (esbuild → `vendor/bundle.js`) and
compiles `styles.css` (`@tailwindcss/cli` → `vendor/tailwind.css`), both
inlined from `node_modules`, so the UI works fully offline (no CDN). A
**pure client** of this API — it adds no server logic, routes, or
dependencies. The authoritative description is [WEB_UI.md](WEB_UI.md).

---

## 6. Agent Loop

Once a send starts, the loop is:

```
begin()                              # dispatch: status=running
loop:
    turn = next()                     # one LLM call; the assistant msg is dispatched (persist + emit `message`)
    if !turn.tool_calls: break
    for tc in turn.tool_calls:        # the abort signal is checked between calls
        tools[tc.name](tc.args)       # a role=tool result is dispatched (persist + emit `message`)
finish(status)                       # dispatch: status=idle|stopped, done
```

- `next()` is one chat completion: the model ref resolved to endpoint + model
  (§5.2), the session's `reasoning_effort` passed verbatim (the backend is
  the final arbiter of the value), `messages` + tool schemas,
  `max_completion_tokens: 32768`. An empty or corrupt choice is retried once.
- **Each appended message is persisted and emitted the moment it exists** —
  the assistant turn is durable and visible to the client *before* any
  (possibly long or destructive) tool side effect, and the DB stays
  recoverable if the process dies mid-run (the dangling tail is settled on
  load, §4).
- The loop ends when a turn has **no** tool calls; `total_tokens` is the
  last response's `usage.total_tokens`.
- **Cancellation** (`stop`): abort the in-flight LLM request; `SIGKILL` the
  `run_command` process group; check the signal at each turn and between
  tool calls. A tool that ignores the signal is the only thing that can
  delay a stop.

---

## 7. System Prompt

Composed **per session from its `cwd`** — at load and on `clear`-style
resets — and **never persisted**: it is re-derived from the on-disk
`AGENTS.md` at every restart, so an out-of-band edit is picked up on the
next start.

```
Current date: <local YYYY-MM-DD>
Current working directory: <realpath of cwd>

<base prompt, inlined in server/prompt.ts — its "When Using Skills" section
 lists every discovered skill (§10.1)>

<AGENTS.md from cwd, if present — no fallback: a missing file appends nothing>
```

The system message is `messages[0]` and the only message `clear` retains.

---

## 8. Storage (SQLite)

- **Location**: `<home>/clown.db` (default `~/.clown`, overridable); the home
  also holds the built-in skills. A legacy `~/.clowndb` is moved in on the
  first run with the **default** home (never overwriting an existing
  `clown.db`); an explicit `--home` disables the migration.
- **Journal mode**: default rollback (`DELETE`) — deliberately **not** WAL,
  which would create `-wal`/`-shm` sidecars; the database stays a single
  self-contained file, the point of a single-file home.
- **Single writer** by assumption; writes are synchronous (one INSERT per
  appended message, one upsert per session transition).
- **Migrations**: idempotent DDL for the current schema + `user_version`
  gated steps, all in `server/db.ts` (§3.2).

---

## 9. Configuration

CLI flag > env var > default; resolved at startup into a `Config` exposed
read-only at `GET /config`.

| Flag / Env | Default | Meaning |
|------------|---------|---------|
| `--port` / `PORT` | `8790` | HTTP listen port |
| `--host` / `HOST` | `127.0.0.1` | Bind address (localhost by default) |
| `--home` / `CLOWN_HOME` | `~/.clown` | Clown home dir: `clown.db` + `skills/` (created if missing) |
| `--timeout` / `CLOWN_TIMEOUT_MS` | `900000` (15 min) | Per-LLM-request timeout (ms) |

There is **no LLM endpoint in the config**: endpoints + keys live in the
`providers` table (§5.2). A fresh install seeds a `default` provider at
`http://127.0.0.1:8080` (re-point it in the UI if your LLM runs elsewhere —
sessions' refs name only `default`, so they follow).

---

## 10. Tools

A leading `~/` (or bare `~`) expands to the user home; relative paths resolve
against the session `cwd` (the directory `run_command` runs in). There is
**no path sandbox** — the agent may read, write, and execute anywhere the
server process can reach. Tool errors are returned to the model as text (the
loop continues). A tool returns text (or JSON-serialized values), or an
OpenAI content-part array — `read_file` on an image returns a `text` caption
+ `image_url` data-URL part.

| Tool | Args | Notes |
|------|------|-------|
| `read_file` | `path`, `raw?` | `N:content` line prefixes unless `raw`; 2 MB cap; images (PNG/JPEG/WebP/GIF by magic bytes) → `image_url` part for vision models |
| `write_file` | `path`, `content` | Creates parent dirs |
| `edit_file` | `path`, `old_content`, `new_content`, `replace_all?` | Exact-match replace; errors on 0 or >1 matches unless `replace_all` (no line-range/sed edits) |
| `run_command` | `command`, `cwd?` | `sh -c`; stdout+stderr 2 MB caps; abortable on stop. Still running after 60 s → **left alive in the background**: output redirected to temp files, the tool resolves with PID + paths, and monitoring/killing it is the agent's job |
| `write_todos` | `content` (markdown) | No-op — the call's presence in the transcript **is** the todo list (the web UI derives it); returns `Todos updated` |

Each `run_command` runs as the leader of its own process group (`detached`);
every tree — in-flight or backgrounded — is tracked and group-killed on stop
and on server shutdown (`SIGINT`/`SIGTERM`), so no command outlives the
server.

Each tool receives a `ToolContext`: `{ cwd, signal, emit }`.

### 10.1 Skills

Specialized instructions the model loads **with `read_file`** — there is no
dedicated skill tool. Layout: `<root>/<name>/SKILL.md` with YAML frontmatter
(`description` required; `name` optional, defaults to the directory name).
Discovery roots, highest precedence first (a same-named skill in a closer
root wins):

1. `<cwd>/.agents/skills/` — project
2. `~/.agents/skills/` — user
3. `<home>/skills/` — clown home (built-ins)

Built-ins (`init` — explore the project and write an `AGENTS.md`;
`make_skill` — how to author a skill) are seeded into `<home>/skills/` on
first run; the user may edit or delete them. Discovered skills are listed in
the system prompt (§7) — one bullet each: **name**, description, `SKILL.md`
path (shortened: `./` under cwd, `~` under home, else absolute); the
description is the routing signal.

---

## 11. Security & Safety

- Binds `127.0.0.1` by default; no auth by design (single-user, local tool).
- **No path sandbox** — the trust boundary is the local user plus the
  localhost bind.
- `run_command` runs with the session `cwd`, as its own process group, no
  privilege escalation; every live tree is group-killed on stop/shutdown.
- The DB file is user-scoped (`~/.clown/clown.db` by default); `0600` on it
  is recommended.
- LLM API keys are write-only, masked to `has_key`, never logged; request
  bodies are not logged.
