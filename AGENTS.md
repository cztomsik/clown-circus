# Clown-Circus Project Context

## Available System Tools

- **node** — v26.14.0 (`/Users/cztomsik/.nvm/versions/node/v26.14.0/bin/node`). Use `node -e 'console.log(2+2)'` for quick computations/evaluations.
- **python3** — `/usr/bin/python3` (3.9.6). Use `python3 -c 'print(2+2)'`.
- **uv** — `/Users/cztomsik/.local/bin/uv` (Python package manager).
- **rg** (ripgrep) — `/opt/homebrew/bin/rg` (v15.2.0). For quick code navigation, e.g. `rg -no '(export\s+)?(const|let|class|function)\s+\w+' server webui` to find declarations (narrow to one directory or swap the pattern as needed).
- **jq** — `/opt/homebrew/bin/jq` (JSON processing).
- **curl** — `/usr/bin/curl` (HTTP requests). `wget` is **not** installed.

## Project Overview

**Clown-Circus** is a **headless, multi-session** agent server, exposed as an **Express** HTTP app with a **web UI** as its sole public interface. It runs any number of independent agent **sessions** — each with its own working directory, conversation state, and running agent loop — all driven through the web UI (served at `/`), a pure client of the server's internal **REST + Server-Sent Events (SSE)** API. All sessions and their conversations (one `messages` table row per message) persist in a local **SQLite** file, so state survives restarts.

- **Tech stack**: Node.js 26.x. The **server** is TypeScript (`.ts`, ESM, `"type": "module"`) that Node runs directly via its built-in type stripping (no build step); the **web UI** is Preact **JSX (`.tsx`)** modules that esbuild bundles via a one-shot `npm run build` (the only build step — the server never builds or watches). `tsc` is a **dev-only, check-only** dependency (`tsc --noEmit`, see below) — it is never run or emitted.
- **Run command**: `npm run build`, then `node server/main.ts` (or `npm start`). The server serves the pre-built `webui/vendor/` assets and warns on startup if they are missing; type-check via `npm run typecheck`.
- **Dependency**: `express` (v5) for the server, plus the web UI's browser libraries (`preact`, `marked`, `dompurify`) as runtime deps — esbuild inlines them all into `webui/vendor/bundle.js` from `node_modules` so the UI works offline (no CDN, no `node_modules` static mounts). Dev deps: `esbuild` + `@tailwindcss/cli` (the one-shot `npm run build` tools) and `typescript`, `@types/node` (check-only, never emitted). Everything else — SQLite, crypto, http, child_process — is built into Node.
- **Storage**: builtin **`node:sqlite`** (`DatabaseSync`), single file `clown.db` in the clown home dir (default `~/.clown`, `--home`/`CLOWN_HOME`; a legacy `~/.clowndb` is auto-migrated on the first run with the default home). One row per session + one row per message (`messages` table, global autoincrement id) + a `providers` table of LLM endpoints; the system prompt is derived from `cwd` and never stored. Emits a harmless `ExperimentalWarning`.
- **LLM**: any number of OpenAI-compatible `/v1/chat/completions` **providers** (llama.cpp, vLLM, OpenRouter, …) stored in the DB's `providers` table and managed from the web UI (header plug button; `server/providers.ts`). A fresh install seeds a `default` provider at `http://127.0.0.1:8080`. Sessions pin a model ref `<provider>:<model>`; `server/llm.ts` resolves it into a provider row right before each request. API keys are write-only (responses carry `has_key`, never the key).
- **Spec**: the authoritative spec is [`SPEC.md`](SPEC.md) (16 sections); `SPEC.md` and this repo's code are the source of truth.
- **Web UI**: the **sole public interface**, described authoritatively in [`WEB_UI.md`](WEB_UI.md). A thin `webui/index.html` shell (links `/vendor/tailwind.css`) plus `webui/styles.css` (Tailwind v4 `@theme` tokens + plain CSS, compiled by `npm run build` via `@tailwindcss/cli` into `webui/vendor/tailwind.css`) and small **Preact JSX (`.tsx`) and TypeScript (`.ts`) modules, esbuild-bundled by `npm run build` into `webui/vendor/bundle.js` (served at `/vendor/bundle.js`) — `app.tsx` is the root component (wires the composable state/side-effect hooks in `hooks.ts` into the layout), with `Header/Sidebar/Main/Message/InputBar/Todos/ToolCall/ModelSelect/Providers/Markdown.tsx` for the components, `primitives.tsx` for the mini UI kit (shared building blocks), `icons.tsx` for the icon set, and `api/util/image.ts` for the API client, pure helpers, and image helpers (full list in the Source Structure table). Pure client of the internal REST + SSE API: project-grouped session sidebar, providers management modal (header plug) + model picker (a `<provider>:<model>` ref over `GET /providers/:id/models`), session-level header actions (open-in-vscode, archive, delete) + composer slash commands (retry, init, compact, undo, clear, etc.), live chat over SSE, todos panel.

## Source Structure

The tree is deliberately flat: one file per concern, no per-feature subdirectories.

| File | Purpose |
|------|---------|
| `server/main.ts` | Bootstrap: wire the import-time config/db/providers/tools singletons → seed the built-in skills → create SessionManager → build Express app → listen + SIGINT/SIGTERM shutdown (logs the provider ids on start). |
| `server/config.ts` | Resolve config from CLI flags with env fallbacks, then defaults (`port`, `host`, `dbFile`, `timeoutMs`). |
| `server/app.ts` | Express app factory: all REST routes (providers CRUD + per-provider model list, sessions, controls), the SSE endpoint, 404 fallback, and the error-mapping middleware. |
| `server/db.ts` | Thin `node:sqlite` wrapper: opens/migrates the DB (idempotent DDL + `user_version`) and exposes the helpers the manager/session use — `upsertSession`, `allSessions` + `allMessages` (startup load), `insertMessage`, `deleteMessages`, `updateMessage`, `deleteSession` (session rows cascade to their messages), the provider-row helpers (`providerAll`, `providerReplace`, `providerDelete`), `close`. Listing is done in memory by the manager, not in SQL. |
| `server/manager.ts` | `SessionManager` registry: loads all sessions from the DB at startup (resetting `running`/`stopped` → `idle`, and `settle()`-ing a dangling tool-batch tail a mid-run crash left behind), owns create/list/get/delete and the in-memory hot state. |
| `server/session.ts` | `Session`. Owns the transcript (derived system prompt in memory at `[0]` + stored messages, each carrying its rowid as `id`), tokens, the in-flight `Loop` on `loop` (owns the single-flight `running` guard + `AbortController`; null when idle), an `EventEmitter` (SSE source) with a bounded seq ring buffer, and all operations (`send/retry/retryTurn/undo/clear/trim/compact/init/stop/destroy`) + persistence. |
| `server/loop.ts` | `Loop` — the per-run agent loop (owned by the session on `loop` while running): `next()` → execute tool calls → repeat; owns the run's `running` guard + `AbortController`; each appended message is persisted + emitted as a granular `message` event in place (`append`); converts every outcome to a terminal status and never throws. |
| `server/llm.ts` | Stateless OpenAI-compatible chat client over a provider row: `createCompletion()` (resolves the session's model ref `<provider>:<model>` into a provider + model id right before each request) + `listModels(provider)`. Distinguishes stop-abort from timeout (504) / network-HTTP (502) via `LlmError.kind`. |
| `server/providers.ts` | LLM providers (named OpenAI-compatible endpoints) in the `providers` table: CRUD + `resolveRef()` (a model ref is `400` when malformed, `404` when the provider is unknown). The `id` **is** the provider's name (`^[A-Za-z0-9_]+$`, immutable — it is the provider part of every session's model ref). API keys are write-only: `mask` strips `api_key` from every response (clients see `has_key`). |
| `server/prompt.ts` | `buildSystemPrompt(cwd)`: inlined base prompt (with the discovered skill list in its "When Using Skills" section) + `AGENTS.md` (from cwd, if present) + date + realpath. |
| `server/tools.ts` | All tools + `tools`/`toolSchemas` singletons. Relative paths resolve against the session cwd (no path sandbox). `run_command`: commands still running after 60s are backgrounded (output → temp files, tool resolves with PID + paths); each runs in its own process group (`detached`), all live trees are tracked (`killAllChildren`) and group-killed on stop/shutdown. |
| `server/errors.ts` | `HttpError` + `mapError()` (thrown errors → the §7.6 status/code table). Small module added to keep the import graph cycle-free. |
| `server/skills.ts` | Skill discovery (`.agents/skills` roots, precedence, frontmatter parsing) + the built-in `init`/`make_skill` content, seeded into `<home>/skills/<name>/SKILL.md` on first run. |
| `server/util.ts` | Shared logging helpers: `log` / `logWarn` / `logErr` — timestamped `console.log`/`warn`/`error`, the only console access in the server. |
| `webui/index.html` | Web UI shell served at `/`. Thin page: one `<link>` to `/vendor/tailwind.css`, a `#root` mount, and `<script type="module" src="/vendor/bundle.js">` — no static UI markup. |
| `webui/styles.css` | Single source of all web-UI styles: `@import "tailwindcss"`, the `@theme` colour tokens (dark + light), and the plain CSS utilities don't cover (`.material`, `.menu-card`, `.sw`, `.spinner`, …). Compiled by `npm run build` via `@tailwindcss/cli` into `webui/vendor/tailwind.css`. |
| `webui/app.tsx` | Root Preact component (bundle entry): wires the composable hooks (`hooks.ts`) into the layout, owns the model-ref state (the `<provider>:<model>` the next send runs on) + the providers-modal state + the per-session composer drafts (a `useLocalStorage` slot keyed by session id), and keeps only the cross-cutting orchestration (select/send/actions) that needs several of them at once. |
| `webui/hooks.ts` | Shared Preact hooks: the app's state + side effects (config/providers fetch, per-provider model list, 10s poll, SSE, `useLocalStorage` for persistent state, `#/session/<id>` hash routing) as small composable hooks, each owning its own state and effects. |
| `webui/primitives.tsx` | Mini UI kit: the small shared building blocks — `IconBtn`, `PrimaryBtn`, `StatusDot`, `Spinner`, `Switch`, `Menu` (dropdown). Class tokens live with the component that uses them. |
| `webui/icons.tsx` | Every SVG icon in the UI, one named component each (stroke-based, inherit `currentColor`). |
| `webui/Header.tsx` | Unified top bar: sidebar toggle, session status + token readout, the providers (plug) button, the model picker, the × close-session button, theme toggle, and the ⋮ actions menu (open-in-vscode/archive/delete; open-in-vscode is a client-side `vscode://` URI, not a REST call). |
| `webui/Sidebar.tsx` | Project-grouped session list + new-session form + the "show archived" toggle. |
| `webui/Main.tsx` | Right-hand pane composition (error banner, todos, transcript, composer). |
| `webui/Message.tsx` | Transcript rendering: user/assistant/tool blocks, collapsible tool-call pairs, reasoning. |
| `webui/ToolCall.tsx` | Per-tool argument views (collapsible tool-call bodies) + the collapsed-summary title. |
| `webui/InputBar.tsx` | Composer: textarea, send/stop, slash commands (app-rendered palette above the field — Chrome shows no native `<datalist>` on a `<textarea>` — + one-line hint), image attachments (paste + drag). |
| `webui/Todos.tsx` | Floating collapsible todo panel. |
| `webui/ModelSelect.tsx` | Model picker (header modal): provider tabs, a model filter, the browsed provider's model list, and a reasoning-effort toggle; picks a `<provider>:<model>` ref; pure client state. |
| `webui/Providers.tsx` | LLM providers modal (header plug button): provider cards (id, base_url, key status) with test/edit/delete + an add-provider form; API keys are write-only (sent only when re-typed). |
| `webui/api.ts` | REST + SSE client helpers (no Preact/DOM). |
| `webui/util.ts` | Pure helpers (no DOM/Preact): baseName, sessionTitle, contentText, SLASH_COMMANDS, fmtTokens, firstLine, parseCommand, modelId, parseModelRef, isVisionModel, reasoningText, timeAgo, vscodeUri, normalizeArgs, parseArgs, parseTodos, todoSummary, extractTodos. |
| `webui/image.ts` | Client-side image helpers (FileReader read, canvas downscale). |
| `webui/Markdown.tsx` | Markdown component (marked + DOMPurify → `dangerouslySetInnerHTML`); the sole `dangerouslySetInnerHTML` in the UI. |
| `WEB_UI.md` | Authoritative description of the web UI: features, constraints/invariants, and current gaps (it is a scoped feature, expected to grow). |

## Architecture Notes

- **Concurrency**: the agent loop is a plain `async` function on the event loop. A single-flight `running` flag per session rejects overlapping runs with `409 session_busy`. `stop` sets an `AbortController` (checked between turns and to abort the in-flight LLM `fetch` / `run_command` child).
- **Persistence**: the SQLite DB is the **system of record** — each appended message is one `messages` row written the moment it exists, and the `sessions` row is upserted on every other transition (create, status change, error, delete); not an optional autosave. On restart, `running`/`stopped` sessions reset to `idle` (an in-flight loop can't survive).
- **Transcript**: the `messages` table (one JSON row per message, global autoincrement id, FK cascade on session delete) + a `total_tokens` column on the session row. Each stored message carries its rowid as `id` — the key the `remove` SSE event filters on; the rowid column is authoritative and the id is re-embedded at load (the `id` is stripped again at the LLM boundary in `llm.ts`). The system prompt is *not* stored — it is derived from the session `cwd` at load time and on `clear` (re-derived on every restart), and is included in `GET /sessions/:id` and `history` events so the web UI can show it. The todo list is *not* stored either — the web UI derives it from the last `write_todos` tool call in `messages`. The message format may evolve freely as the tool grows.
- **Tools & paths**: every file/shell tool resolves relative paths against the session `cwd` (the `run_command` working dir); there is **no path sandbox**, so the agent can reach any path the server process can. Tool errors are returned to the model as text (loop continues).
- **SSE**: one `text/event-stream` per session. Events: `message` (every appended message, its rowid attached as `id`), `remove` (rowids of the deleted messages, after undo/undo-turn/retry/retry-turn and a mid-batch stop's settle), `history` (full transcript after clear/trim, and as a synthetic gap-recovery on resume), `status`, `error`, `done`, `pong`. Each carries a monotonic `id:` (seq); reconnect with `?since=<seq>` / `Last-Event-ID` to replay (bounded ring buffer — if the ring can't cover the gap, a synthetic `history` self-heals the client). 15s `: keep-alive` heartbeat.
- **Agent-loop detail**: `next()` makes one LLM call with `messages` + tool schemas (`max_completion_tokens: 32768`), retries up to once on an empty choice, appends the assistant message, and returns `tool_calls`; the loop ends when a turn has no tool calls. `total_tokens` is the last response's `usage.total_tokens`.
- **Providers**: LLM endpoints live in the DB's `providers` table (managed over REST + the web UI). A session's `model` column is a model ref `<provider>:<model>` that `llm.ts` resolves into a provider row right before each request — no per-session provider column to sync, so provider edits apply on the next request. The provider `id` is immutable (it is inside every ref); deleting a provider leaves sessions' refs dangling — a create/send on one `404`s until the model is re-picked. API keys are write-only (responses carry `has_key`).
- **Error mapping**: LLM timeout → `504 llm_timeout`; unreachable/HTTP error → `502 llm_unavailable`; unknown id → `404`; busy → `409`; malformed/missing `cwd` or a malformed model ref → `400`; unknown provider (model ref / `/providers/:id`) → `404`; bad `cwd` dir + unhandled → `500`.

## Working conventions

- **Type-check**: `npm run typecheck` (i.e. `tsc --noEmit`, config in `tsconfig.json`: `noEmit`+`allowImportingTsExtensions`, `strict:false`, `types:["node"]`). `server/` is `.ts` and `webui/` is `.ts`/`.tsx` — the whole tree is TypeScript (type-checked directly, no `checkJs`/`allowJs`). Dev deps `typescript`/`@types/node` are check-only — never emitted (the web UI's libraries are runtime deps that esbuild bundles into `webui/vendor/bundle.js`, and which `tsc` resolves for the bare imports in `webui/*.{ts,tsx}`). **Current state: clean** — both `server/` and `webui/` pass with no errors (the SSE `onmessage` handler is cast to `MessageEvent` in `webui/api.ts`).
- **No test framework.** Verify by running the server and exercising the API (e.g. `node server/main.ts --port 8899 --home /tmp/x`, then `curl`). Keep the default home `~/.clown` clean by using a throwaway `--home` during dev.
- **Config precedence**: CLI flag > env var > default.
- **Localhost by default** (`127.0.0.1`), no auth — single-user local tool.

## Code Style

House style for the codebase — modern, idiomatic, **terse** TypeScript
(server `.ts`, web UI `.ts`/`.tsx`). These are conventions, not
lint-enforced. Keep the code clean under `npm run typecheck` (`tsc --noEmit`)
even though it is not lint-gated.

- **Modules**: ESM `import`/`export` only. No `require`/`module.exports`.
- **Exports**: one named export per module, imported by name. No `export default`
  for our own modules (a default import is only for CJS externals like `express`).
- **Async**: `async`/`await` throughout. No manual `.then()` chains.
- **Functions**: arrow functions assigned to `const`, not `function` declarations.
- **DRY**: when a block repeats in 2+ places, lift it into a named helper rather
  than copy-pasting the block.
- **Bindings**: `const` by default, `let` only when reassigned, never `var`.
- **Terse**: minimal ceremony. Prefer early returns, spread, optional chaining,
  and template literals over verbose constructs. No abstractions that add no
  behavior.

Prefer:

```js
const readFile = async (io, ctx, args) => {
  const text = await fs.readFile(resolve(ctx.cwd, args.path), 'utf8');
  return args.raw ? text : text.split('\n').map((l, i) => `${i + 1}:${l}`).join('\n');
};
```

Not:

```js
function readFile(io, ctx, args) {
  return fs.readFile(resolve(ctx.cwd, args.path), 'utf8').then((text) => {
    if (args.raw) return text;
    let out = '';
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) out += i + 1 + ':' + lines[i] + '\n';
    return out;
  });
}
```
