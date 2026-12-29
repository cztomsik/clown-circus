# Clown-Circus — Web UI

The web UI is the **sole public interface** of Clown-Circus: a thin shell
page plus small Preact **JSX (`.tsx`)** modules, bundled by a one-shot
`npm run build` (esbuild → `webui/vendor/bundle.js`, `@tailwindcss/cli` →
`webui/vendor/tailwind.css`) — runtime libraries inlined from
`node_modules`, fully offline, no CDN. It is a **pure client** of the REST +
SSE API ([SPEC.md](SPEC.md) §5): every action is reproducible with `curl`.
It is a scoped feature expected to grow; this file describes what the UI is
and the constraints it must keep satisfying. Per-file source map:
[AGENTS.md](AGENTS.md).

## Features

- **Sidebar** — sessions **grouped by project** (cwd); each group is
  collapsible (open state is a single in-memory set — the one source of
  truth; selecting a session opens its group, folding any group sticks).
  Order is stable: groups alphabetical by project name (cwd breaks ties),
  sessions in the server's creation order — rows never jump on activity.
  Items show a status dot (pulsing while running), the session's
  **auto-title** (server-set from the
  first user-sent message; cwd basename fallback), and a meta line (cwd,
  status, last activity, message count). A header row — labeled
  **Sessions**/**Projects** per the grouping toggle — carries the `+` that
  opens the **new-session modal** (`NewSession.tsx`): a `cwd` input + Create
  button (provider/model is picked in the header) posting to
  `POST /sessions`; a missing `cwd` answers `404` and the UI offers to
  create the directory (retries with `create: true`). The input is
  pre-set to the selected session's cwd; the modal closes only on success.
  A "show archived" toggle (off by
  default) reveals a flat, dimmed archived section; archived sessions are
  fully selectable.
- **Header (unified top bar)** — one row: `☰` sidebar toggle, session
  status + title + compact **token readout** (live from SSE `done`), the
  **model picker** (which also manages providers), theme toggle, a `⋮`
  menu of **session-level** actions — `open in vscode` (client-side
  `vscode://` URI, the only non-REST item), `archive`/`unarchive`,
  `delete` — and a `×` close-session button. Conversation manipulation
  (`retry`, `compact`, `undo`, …) is **not** in the menu; it lives in the
  composer as slash commands.
- **Model & provider picker** (`ModelSelect.tsx`) — a select-styled button
  opening a **two-pane** modal. Left: **providers** as compact rows (key-status
  dot; clicking browses its models; a `⋮` menu edits / deletes — delete confirms
  inline, counting the sessions whose ref names the provider — no `confirm()`
  dialogs; `+ add provider` pinned at the bottom). Right: a **model filter** and
  the browsed provider's model list (radio rows; an eye badge marks models that
  accept image input — from `architecture.input_modalities` when the provider
  exposes it, else assumed capable; the pane header counts the list it prints,
  `shown/total` while filtering — a provider nobody has fetched shows no count
  anywhere, rather than a stale one). A list blanks only while loading for the
  first time; a refresh keeps the previous list (and its count) on screen.
  Re-opening the picker and switching provider remount the browsed query (a
  remount always refetches), a saved edit invalidates it — so there is no
  refresh button, only a `retry` link where a failed fetch printed its error.
  Pinned at the bottom: the 4-way **reasoning-effort** toggle
  (`low`/`medium`/`high`/`xhigh`). The add/edit-provider form takes over the
  right pane, and opening it *browses* that provider — the form and the model
  query are always scoped to the same one (the name *is* the immutable id; the
  key field is sent only when a new key is typed); saving a new provider selects
  it and lands on its model list. Each pane scrolls on its own. Pure client
  state: the picked `<provider>:<model>` ref + effort ride in the body of
  every send and pre-fill from the open session's last-used values. A set
  ref — even a stale one (deleted provider, vanished model) — is never
  rewritten: the server rejects the next send on it (`404`) until the user
  re-picks. API keys are write-only — `has_key` only; every mutation
  refetches.
- **Session view** — a flat transcript (the derived system prompt is the
  first, collapsed entry). User/assistant text renders as **Markdown**;
  reasoning, system, and tool content stay plain. Assistant `tool_calls`
  render as collapsible rows with a bespoke **per-tool argument view**
  (`edit_file` as a stacked old-over-new diff, `run_command` as a `$`
  prompt, `write_todos` as the parsed list; unknown tools fall back to
  pretty JSON) plus the dim tool result — a failed one gets an
  error-tinted first line. Shown paths are clickable `vscode://file/` links
  (resolved against the session cwd). A provider chain-of-thought
  (`reasoning_content`/`reasoning`) shows as a collapsed dim italic entry.
  `image_url` parts render as inline thumbnails. The transcript ends with a
  **status strip** (`StatusStrip.tsx`), scrolling with the content (not
  pinned above the composer).
- **Status strip** — the working indicator (CSS spinner + live
  elapsed-time clock, only while a run is in flight) and the todos toggle
  joined as one row. The todos are derived client-side from the last
  `write_todos` call (`extractTodos`) and parsed best-effort (checkbox
  lines → styled list; non-checkbox lines shown as-is). Collapsed (the
  default) it is a borderless dim line — `Todos n/m — <in-progress task>`;
  expanded, the row becomes a bordered card with the list (`max-h-64`
  scroll).
- **Live updates** — per-session `EventSource` on `/sessions/:id/events`,
  always opened at the `event_seq` of the `GET /sessions/:id` snapshot the
  view was built from: `message` appends, `remove` filters out by rowid,
  `refresh` (clear/trim/compact) triggers a snapshot refetch, `status`
  updates badge/banner/sidebar, `error` flashes a banner, `done` updates
  the token count. No auto-reconnect: a dropped stream or `410
  replay_gap` closes the stream and takes a new snapshot — the same
  `reload` path as select — so a slow select can never clobber a newer one;
  a `404` on the snapshot deselects, other fetch errors retry with backoff
  (SPEC §5.3).
- **Composer** — Enter sends, Shift+Enter newlines; autofocused on
  mount/session-change; auto-grows, scrolling past ~1/3 of the viewport.
  While running it looks faded but stays editable (type-ahead) — Enter
  no-ops until idle, matching the server's `409`. **Image attachments**:
  file picker, paste, and drag-drop — read to base64 client-side,
  downscaled (canvas) past a 4 MP cap, sent as OpenAI content parts. The
  whole affordance is hidden when the pinned model is known to be
  non-vision.
- **Commands** — a `/cmd` line dispatches a control instead of sending:
  `/retry /retry-turn /init /compact /clear /trim [turns] /undo
  /undo-turn /fork` map to the control endpoints (SPEC §5.1) — `/undo`
  restores the popped text into the composer, `/fork` selects the copy,
  `/trim` keeps the last 5 turns by default; `/help` is client-side (prints
  the list in the error banner). A self-rendered **palette** (Chrome shows
  no native `<datalist>` on a `<textarea>`) filters the commands as you
  type, each row carrying its one-line hint; once a command is complete its
  hint takes the hint line. Commands are parsed **before** the running
  no-op guard, so the implicit-stop commands
  (`/undo`/`/undo-turn`/`/clear`/`/trim`) work mid-run. Stopping a run is
  the composer's dedicated stop button, not a command.
- **Deep links** — the URL hash routes: selecting a session writes
  `#/session/<id>` (browser back re-opens it; `×` clears the hash). On load
  the linked session is restored; a stale link is dropped from the URL.
- **Theme** — dark by default; the toggle flips the `--color-*` tokens via
  `data-theme` on `<html>` (and the `theme-color` meta), persisted in
  `localStorage`.

## Constraints / invariants

- **Static, pre-built.** All UI source lives in `webui/`; the server serves
  the pre-built `webui/vendor/` assets as-is and never builds or watches
  (it warns on startup if they are missing). Upgrading a UI library = bump
  `package.json` + `npm install` + `npm run build`.
- **Shared UI state lives in `webui/preact-utils/`, not in props.** Cross-cutting
  state is not drilled down from `app.tsx`: components read the signal-backed
  shared hooks (`useTheme`, `useFlash`, `useMediaQuery`, `useLocalStorage`) and
  fetch through `useQuery`, which interns one query per fetcher + args. So a
  widely consumed query must keep stable args — `/sessions` is fetched with none
  and filtered client-side. The directory is imported as
  `@cztomsik/preact-utils` via a tsconfig `paths` alias (not an `npm install`
  dependency) until it is extracted into its own repository.
- **No un-sanitised HTML injection.** Agent output is untrusted: all content
  renders as Preact text **except** user/assistant message text, which
  `Markdown.tsx` parses (marked, GFM) and sanitises (DOMPurify, with
  link/`javascript:`-URL hooks) before the UI's **sole**
  `dangerouslySetInnerHTML`. New HTML injection must not be added; Markdown
  output must keep flowing through the same sanitizer.
- **JSX void elements must self-close** (`<input … />`) — a bare void tag is
  a compile error in esbuild's JSX parser.
- **The API is the ceiling.** Everything the UI does must be reproducible
  with `curl` against SPEC §5; the UI may not require server features the
  API lacks.
- **Routing**: `express.static` is registered before the JSON 404 fallback;
  unknown paths still return the JSON `404 not_found` error shape.
- **Styling**: monospace, terminal-ish — a client of a headless API, not a
  SaaS dashboard. Tailwind v4 utilities over the `--color-*` tokens (dark
  default, light under `:root[data-theme="light"]`); every utility
  references the tokens, so theming is a single attribute flip.

## Current gaps (intentional — candidates for expansion)

- No syntax highlighting in fenced code blocks (candidates: `highlight.js`
  via the bundle, plus a language label / copy button).
- One session at a time — no side-by-side view.
- Image `undo` restores text only (images dropped from the composer).
- EXIF orientation is not applied to uploaded JPEGs.
- GIF attachments capture only the first frame.
