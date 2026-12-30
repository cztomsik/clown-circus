# Clown-Circus Project Context

## Available System Tools

- **node** — v26.14.0 (`/Users/cztomsik/.nvm/versions/node/v26.14.0/bin/node`). Use `node -e 'console.log(2+2)'` for quick computations/evaluations.
- **python3** — `/usr/bin/python3` (3.9.6). Use `python3 -c 'print(2+2)'`.
- **uv** — `/Users/cztomsik/.local/bin/uv` (Python package manager).
- **rg** (ripgrep) — `/opt/homebrew/bin/rg` (v15.2.0). For quick code navigation, e.g. `rg -no '(export\s+)?(const|let|class|function)\s+\w+' server webui` to find declarations (narrow to one directory or swap the pattern as needed).
- **jq** — `/opt/homebrew/bin/jq` (JSON processing).
- **curl** — `/usr/bin/curl` (HTTP requests). `wget` is **not** installed.

## Project Overview

**Clown-Circus** is a **headless, multi-session** agent server — an
**Express** HTTP app whose sole public interface is a **web UI** served at
`/`. It runs any number of independent agent **sessions** (each with its own
working directory, conversation state, and agent loop), all driven through
the web UI, a pure client of the internal REST + SSE API. Everything
persists in a local SQLite file, so state survives restarts.

- **Stack**: Node.js 26.x, TypeScript throughout. The **server** (`.ts`,
  ESM) runs directly via Node's built-in type stripping — no build step. The
  **web UI** (Preact JSX `.tsx`) is bundled by the one-shot `npm run build`
  (esbuild + `@tailwindcss/cli` → `webui/vendor/`). Run: `npm run build`,
  then `node server/main.ts` (or `npm start`). `tsc` is check-only
  (`npm run typecheck`), never emitted.
- **Deps**: `express` (v5) + the UI's browser libs (`preact`, `marked`,
  `dompurify`, `lucide-preact`) inlined into `webui/vendor/bundle.js` at
  build time — the UI works offline (no CDN, no `node_modules` static
  mounts). Everything else (SQLite, crypto, child_process) is built into
  Node.
- **Storage**: builtin `node:sqlite` — one file `clown.db` in the clown home
  (default `~/.clown`, `--home`/`CLOWN_HOME`; a legacy `~/.clowndb` is
  auto-migrated on the first run with the default home). One row per
  session, one row per message, plus a `providers` table.
- **LLM**: any number of OpenAI-compatible **providers** (llama.cpp, vLLM,
  OpenRouter, …) in the DB's `providers` table, managed from the web UI. A
  fresh install seeds `default` at `http://127.0.0.1:8080`. Sessions pin a
  model ref `<provider>:<model>`; API keys are write-only.
- **Docs**: [`SPEC.md`](SPEC.md) records the decisions/invariants;
  [`WEB_UI.md`](WEB_UI.md) describes the UI. For concrete shapes, the code
  is the reference.

## Source Structure

Flat: one file per concern, no per-feature subdirectories. The exceptions are
`webui/preact-utils/` — a self-contained, framework-glue library rather than a
feature directory — and `webui/components/`, where each component gets its own
file, re-exported through `index.ts`.

| File | Purpose |
|------|---------|
| `server/main.ts` | Bootstrap: wire singletons → seed built-in skills → SessionManager → Express app → listen + SIGINT/SIGTERM shutdown |
| `server/config.ts` | CLI flags → env fallbacks → defaults (`port`, `host`, `dbFile`, `timeoutMs`) |
| `server/app.ts` | Express app: all REST routes, the SSE endpoint, 404 fallback, error-mapping middleware |
| `server/db.ts` | `node:sqlite` wrapper: DDL + `user_version` migrations; the session/message/provider row helpers |
| `server/manager.ts` | `SessionManager` registry: startup load (running/stopped → idle, `settle()` a dangling tool-batch tail), create/list/get/delete, in-memory hot state; gives each `Session` a fresh `Dispatcher` |
| `server/session.ts` | `Session`: transcript (derived system prompt at `[0]`), the in-flight `Loop` (null when idle), all operations (`send/retry/…/stop/destroy`) — computes domain changes only, never touches DB or SSE directly |
| `server/loop.ts` | `Loop` — the per-run agent loop: one LLM call → execute tool calls → repeat; owns the run's `running` + `AbortController`; converts every outcome to a terminal status via the session's run verbs, never throws |
| `server/changes.ts` | The domain-change union (`message.appended`, `row.patched`, `run.completed`, …) + `rowPatchOf` (change → row fields, shared by store + apply) — the only vocabulary state changes use |
| `server/dispatcher.ts` | `Dispatcher`: one synchronous dispatch — persist (one DB transaction) → apply in memory → publish; a destroyed session swallows further dispatches |
| `server/store.ts` | `PersistenceStore` — the only code writing session state to SQLite; commits each change in one `db.transaction`, returns rowids + `last_activity` |
| `server/hub.ts` | `SseHub` — per-session SSE source: seq + bounded 500-ring + fan-out, and the sole translator from domain changes to wire events |
| `server/llm.ts` | OpenAI-compatible chat client: `createCompletion()` (resolves the model ref into a provider row per request) + `listModels()`; `LlmError.kind` distinguishes stop-abort / timeout (504) / unreachable (502) |
| `server/providers.ts` | Providers CRUD + `resolveRef()`; the `id` **is** the immutable name; keys masked to `has_key` in every response |
| `server/prompt.ts` | `buildSystemPrompt(cwd)`: inlined base prompt (incl. the discovered skill list) + cwd's `AGENTS.md` + date + realpath |
| `server/tools.ts` | Tools + `tools`/`toolSchemas` singletons. Paths resolve against session cwd (no sandbox); `run_command`: 60 s → backgrounded, own process group, group-killed on stop/shutdown |
| `server/errors.ts` | `HttpError` + `mapError()` (→ the SPEC §5.4 table); small module that keeps the import graph cycle-free |
| `server/skills.ts` | Skill discovery + frontmatter parsing; the built-in `init`/`make_skill` content, seeded into `<home>/skills/` on first run |
| `server/util.ts` | `log`/`logWarn`/`logErr` — the only console access in the server |
| `webui/index.html` | Thin shell served at `/`: one `<link>` (tailwind.css), `#root`, one `<script>` (bundle.js) — no static UI markup |
| `webui/styles.css` | All UI styles: Tailwind v4 `@theme` tokens (dark + light) + the plain CSS utilities don't cover; compiled to `webui/vendor/tailwind.css` |
| `webui/app.tsx` | Root component (bundle entry): model-ref state, per-session composer drafts, and the cross-cutting orchestration (select/send/actions) |
| `webui/hooks.ts` | App-specific hooks: `useSessionView` (the detail snapshot + its SSE subscription), `useAttachments` (composer images) — a provider's model list needs no hook, it is one `useQuery(api.providers.models, [id])` |
| `webui/preact-utils/` | The shared UI-state layer, imported as `@cztomsik/preact-utils` through a tsconfig `paths` alias (not `node_modules`) until it moves to its own repo: `useQuery` (cached fetch, shared per query key), `useFlash`, `useTheme`, `useLocalStorage`, `useMediaQuery` |
| `webui/components/` | Mini UI kit — UI components, one per file, re-exported through `index.ts`: `Modal` (portaled, controlled card over a dimmed backdrop), `Button` (`IconBtn`, `PrimaryBtn`), `StatusDot`, `Spinner`, `Kbd`, `Menu` |
| `webui/icons.tsx` | Lucide-backed icon adapters (fixed size/stroke, inherit `currentColor`) + the bespoke `AppIcon` brand mark and `IcCollapseAll` |
| `webui/Header.tsx` | Unified top bar: sidebar toggle, status + token readout, model picker (incl. provider management), theme toggle, `×` close, `⋮` actions menu |
| `webui/Sidebar.tsx` | Project-grouped session list (subscribes to the shared `/sessions` query) + Sessions/Projects header with the `+` that opens the new-session modal + "show archived" toggle |
| `webui/NewSession.tsx` | New-session modal: cwd input + Create (the create flow itself lives in `app.tsx`'s `onNew`) |
| `webui/Main.tsx` | Right-hand pane: error banner, transcript, composer |
| `webui/Message.tsx` | Transcript rendering: user/assistant/tool blocks, collapsible tool-call pairs, ends with the status strip |
| `webui/StatusStrip.tsx` | Joined status strip (last item of the transcript, scrolls with content): working spinner + elapsed clock while running, collapsible todo panel |
| `webui/ToolCall.tsx` | Per-tool argument views (collapsible tool-call bodies) + the collapsed-summary title |
| `webui/InputBar.tsx` | Composer: send/stop, slash-command palette, image attachments (paste + drag) |
| `webui/ModelSelect.tsx` | Two-pane model + provider picker modal: provider rows (⋮ menu, inline delete confirm), add/edit-provider form, model list, reasoning-effort toggle |
| `webui/api.ts` | REST + SSE client helpers (no Preact/DOM); provider responses are normalised here (`ModelList`), so no component parses raw provider JSON |
| `webui/util.ts` | Pure helpers (no DOM/Preact): titles, tokens, model refs, slash commands, todos parsing, … |
| `webui/image.ts` | Client-side image helpers (FileReader read, canvas downscale) |
| `webui/Markdown.tsx` | Markdown → marked + DOMPurify → `dangerouslySetInnerHTML` (the UI's sole one) |

## Architecture Invariants

The non-obvious rules (full detail in [SPEC.md](SPEC.md)):

- **Single-flight**: one run per session; run-starting calls `409` while
  running. `stop` is cooperative — a shared `AbortController` aborts the
  in-flight LLM `fetch` and the `run_command` process group, checked between
  turns and tool calls.
- **The DB is the system of record**: each message is INSERTed the moment it
  exists — and emitted as a granular SSE `message` *before* any tool side
  effect runs; the session row is upserted on every other transition. All
  state changes go through the `Dispatcher` (persist → apply → publish);
  `Session`/`Loop` compute changes, `store.ts` writes, `hub.ts` emits.
- **Restart**: persisted `running`/`stopped` reset to `idle`; a dangling
  tool-batch tail (crash mid-run) is `settle()`d on load — the LLM 400s on
  an unanswered `tool_calls` message.
- **Transcript**: each stored message carries its rowid as `id` (the key
  `remove` events filter on; stripped again at the LLM boundary). The system
  prompt is derived from `cwd`, never stored. Todos are derived
  client-side from the last `write_todos` call.
- **No path sandbox**: file/shell tools resolve relative paths against the
  session `cwd` and can reach anywhere the server process can; tool errors
  return to the model as text (loop continues).
- **SSE**: one stream per session; every event carries a monotonic `id:`
  (seq, seeded from `Date.now()` per process). Full state has one source:
  the `GET /sessions/:id` snapshot + its `event_seq`, the stream's resume
  position — `?since` replays only while the bounded ring (500) still
  covers it, an older gap is `410 replay_gap` (the client refetches);
  bodyless `refresh` on clear/trim/compact triggers the same refetch; 15 s
  `: keep-alive` heartbeat.
- **Providers**: the model ref `<provider>:<model>` is resolved per request
  (provider edits apply on the next request; no per-session column). The
  provider `id` is immutable — it is inside every ref; deleting a provider
  dangles sessions' refs (`404` until re-picked).
- **Errors**: LLM timeout → `504 llm_timeout`; unreachable/HTTP →
  `502 llm_unavailable`; unknown id/provider → `404`; busy → `409`;
  malformed/missing → `400`; unhandled → `500`.

## Working conventions

- **Type-check**: `npm run typecheck` (`tsc --noEmit`). The whole tree
  (`server/` + `webui/`) is checked; keep it clean.
- **No test framework.** Verify by running the server and exercising the
  API: `node server/main.ts --port 8899 --home /tmp/x`, then `curl`. Use a
  throwaway `--home` during dev — keep `~/.clown` clean.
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
