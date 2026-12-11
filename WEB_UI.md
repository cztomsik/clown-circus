# Clown-Circus — Web UI

The web UI is a **first-class part of Clown-Circus**. It is minimal today (a
thin shell page plus a small set of Preact **JSX** (`.tsx`) modules, bundled
by a one-shot `npm run build`) and is
expected to grow;
this file is the authoritative
description of what the UI is, what it uses, and the constraints it must keep
satisfying. The REST + SSE API ([SPEC.md](SPEC.md) §7) remains the complete,
primary interface — the UI is just one client of it.

## What it is

- **`webui/index.html`** — a thin page shell, served at `GET /` via
  `express.static` in `server/app.ts`. The `<head>` holds one
  `<link rel="stylesheet" href="/vendor/tailwind.css">` (see **Tailwind CSS
  build**); the `<body>` contains only a single `<div id="root">` mount point
  plus `<script type="module" src="/vendor/bundle.js">` — no static UI markup
  (the whole UI is rendered by Preact at runtime).
- **`webui/styles.css`** — the **single source of all web-UI styles**,
  compiled by `npm run build` into `/vendor/tailwind.css` (see **Tailwind CSS
  build**):
  `@import "tailwindcss"`, the colour palette as `--color-*` tokens in an
  `@theme` block (the default **dark** theme, plus tokens used only from plain
  CSS — `--color-code`, `--color-material`, `--color-accent2`), the **light**
  palette (overriding the same tokens under `:root[data-theme="light"]`), and
  the plain CSS the utilities don't cover (`.material`, `.menu-card`,
  `.grad-accent`, `.sw` toggle, `.spinner`, scrollbars, keyframes, the user
  bubble). Markdown `.md` typography is a runtime-injected `<style>` in
  `webui/Markdown.tsx` (shared by every `<Markdown>` instance).
- **esbuild bundle** — `npm run build` runs a one-shot esbuild build
  (`esbuild` is a dev `dependency`, never part of the server runtime): entry
  `webui/app.tsx`, `bundle: true`, `format: esm`, `target: es2022`,
  `jsx: automatic` + `jsxImportSource: preact` (JSX compiles to
  `preact/jsx-runtime`), outfile `webui/vendor/bundle.js`. The modules
  keep bare imports (`import { render } from "preact"`, `import { useState }
  from "preact/hooks"`, `import { marked } from "marked"`,
  `import DOMPurify from "dompurify"`); esbuild resolves and inlines them from
  `node_modules` at build time — **no network, fully offline**. The packages
  are real `dependencies` in `package.json`: esbuild bundles them, and
  `tsc --noEmit` resolves the bare imports for the check-only type
  declarations. `webui/vendor/` is generated output (git-ignored, excluded
  from the tsconfig). The server never builds or watches anything — it just
  serves the pre-built assets (and warns on startup if they are missing).
- **Tailwind CSS build** — `npm run build` also compiles **Tailwind CSS v4**,
  via `@tailwindcss/cli` (a dev `dependency`): input `webui/styles.css` →
  output `webui/vendor/tailwind.css` (served at `/vendor/tailwind.css`).
  Because the CLI
  scans **source files** for class candidates (the old `@tailwindcss/browser`
  JIT scanned the *live DOM*), utilities used only by conditionally rendered
  elements are always emitted — no DOM-dependent styling. Everything is
  built locally from `node_modules` — **no network, fully offline**.
- **`webui/app.tsx`** — the entry module (bundled to
  `webui/vendor/bundle.js`, served at `/vendor/bundle.js`). Holds **only**
  the stateful `App`
  root component and its mount: all state and side effects live here as
  `useState`/`useEffect`/`useRef` (`preact/hooks`) — the config/providers boot,
  the model-ref state (the `<provider>:<model>` the next send runs on,
  pre-filled from the open session's pin), the providers-modal state, the
  10s session poll, theme, the SSE subscription (via `openSessionEvents`), the
  client-side hash routing (see **Deep links**), and the send/stop/undo/delete
  handlers plus the composer `/cmd` dispatch (`runCommand`) — then it composes
  the presentational
  modules below and mounts into `#root` via Preact's `render`. Markup is
  plain **Preact JSX** (`.tsx`, automatic runtime → `preact/jsx-runtime`;
  esbuild does the transform — no `h`/`htm` prelude anywhere).
- **`webui/primitives.tsx`** — the **mini UI kit**: the small shared
  building blocks, one component per idiom, headless of data (no API calls,
  no session state): `IconBtn` (the square ghost icon button), `PrimaryBtn`
  (the gradient CTA), `StatusDot` (the session status dot; the colour map —
  incl. the running pulse — lives here so header and sidebar can't drift),
  `Spinner` (the CSS spinner), `Switch` (the iOS-style toggle), `Modal`
  (a centered card over a dimmed backdrop — the parent controls `open` so it
  can close on a selection; Escape and a backdrop tap close it too), and
  `Menu`
  (icon-triggered dropdown: owns its open state — backdrop click / Escape /
  item select close it; items may be `danger` and/or carry a `rule`
  separator). A class token lives with the component that uses it.
- **`webui/api.ts`** — all client → server traffic, kept apart from the
  components (no DOM, no Preact, no JSX): the JSON REST helpers (config,
  sessions + controls, the providers CRUD + per-provider model list) and
  `openSessionEvents(id, handlers)`, which opens the per-session SSE
  `EventSource`, fans its events out to a `{message, remove, history, status,
  done, error}` handler map (each `data` JSON-parsed), swallows connection failures,
  and returns a `close()` used as the effect cleanup.
- **`webui/Header.tsx`** — the **unified top bar**: sidebar toggle, brand, the
  session status badge + live summary (or the live home-dir summary when no
  session is open), a **providers button** (a plug icon — opens the LLM
  providers management modal, `webui/Providers.tsx`), a **model picker button**
  (`ModelSelect`: a two-line select-styled button that opens a modal with a
  provider switcher, a model filter, the model list, and a reasoning-effort
  toggle; client-side, picks the provider + model for the next send — see
  **Header**), a `⋮`
  dropdown holding
  the session-level actions (see **Header** under Features), a `×`
  close-session button, and the theme toggle. All of this shares one row, so it
  stays compact on mobile.
- **`webui/Sidebar.tsx`** — `Sidebar` + `SessionList`/`SessionItem`: the
  project-grouped session list (each project group is individually
  collapsible — see **Sidebar** under Features) and the new-session form (a
  `cwd` input + a "new session" button; the provider + model is picked in the
  header's model picker).
- **`webui/Message.tsx`** — `Messages` + `Message` (and the `Pre` leaf): the flat
  transcript, roles distinguished by colour/weight/tint, plus the `Working`
  indicator (three staggered-bouncing dim dots, optionally labelling the
  in-flight tool, and a live elapsed-time clock) shown after the last message
  while a run is in flight.
  The list **auto-scrolls to the newest turn only while the reader is
  "pinned"** near the bottom (within 80px); once scrolled up, incoming
  messages leave the view alone and a floating bottom-centre `↓ latest` pill
  smooth-scrolls back down and re-pins. `Messages` is keyed by session id
  (in `Main.tsx`), so a session switch remounts it and lands at the bottom of
  the new transcript.
  User and assistant **text** renders through the `Markdown` component
  (`webui/Markdown.tsx`); reasoning, system and tool content stay plain `<pre>`.
- **`webui/Markdown.tsx`** — `Markdown({ text, cls })`: the single component that
  turns message text into HTML. `marked` (GFM, `breaks: true` so single
  newlines break — chat feel) parses the text, **DOMPurify** sanitises the
  result (agent output is untrusted; a hook forces `target="_blank"
  rel="noopener"` on links and strips `javascript:` URLs), and the output is
  injected into one `<div class="md …">` via `dangerouslySetInnerHTML` — the
  **only** `dangerouslySetInnerHTML` in the UI. One parse per text change
  (re-parsing on each SSE message is cheap at transcript scale). Typography
  lives in the `.md` rules in `index.html`, which reference the `--color-*`
  tokens so theming is free.
- **`webui/ToolCall.tsx`** — bespoke rendering of a tool **call** (the
  arguments only; the tool **result** is rendered by `Message.tsx`, whose
  failed results get an error-tinted first line). One view per registered
  tool: `read_file`/`write_file`/`edit_file` show the path (`edit_file` as a
  stacked red-gutter old over green-gutter new diff), `run_command` as a
  `$`-prompt line (+ cwd), `write_todos` as a count + the parsed checkbox
  list. Every shown path (and
  `run_command`'s cwd) is a **clickable `vscode://file/` link** — resolved
  against the session cwd (threaded down as the `cwd` prop) and opened in
  the local VS Code via the browser's external-app prompt, the same
  mechanism as the header's `open in vscode`. Exports
  `ToolCall({ name, args, raw, cwd })` (the body; unknown tools or an
  unparseable `arguments` string fall back to the generic pretty-JSON
  `<pre>`) and `toolCallTitle(name, args)` (the short collapsed-summary
  title, or `null` when the tool has none).
- **`webui/Todos.tsx`** — the live todo panel: a **collapsible, floating**
  overlay anchored top-right inside the main pane (`<main>` is `relative`;
  the panel is `absolute`, semi-transparent `bg-panel/95` + backdrop blur,
  `z-20`). It renders only while a `write_todos` tool call is found in the
  session's messages (the markdown is derived client-side via
  `extractTodos`); its header row (a `Todos` label + rotating chevron)
  toggles the block, which scrolls internally when long (`max-h-64`). The
  string is parsed **best-effort** by `parseTodos` (in `webui/util.ts`):
  checkbox lines
  (`- [x]`, `- [ ] … (in progress)`, `- [ ]`) render as a styled list — dim
  strikethrough = done, accent bold = in progress — with a `done/total` count
  in the header,
  while any non-checkbox lines are shown as-is (dim). When there are no
  checkbox lines at all the raw string is shown preformatted.
- **`webui/InputBar.tsx`** — the composer; owns its `useRef`/`useLayoutEffect`
  autofocus and its `SEND_BTN` class string. Handles the image attachment
  affordance (file picker, paste, drag-drop, thumbnail strip) gated on the
  current model's vision capability, and the slash-command palette (a popup
  the app renders above the field while a command name is being typed —
  Chrome never shows a native `<datalist>` on a `<textarea>`, so a
  browser-filtered one would be dead there; the app's own list can also
  carry each command's hint, which a datalist popup can't). The command
  table is `SLASH_COMMANDS` in `webui/util.ts`.
- **`webui/Main.tsx`** — the right-hand pane: composes `ErrorBox`, `Todos`,
  `Messages`, and `InputBar` (or a "select a session" placeholder when none is
  selected). The session status/actions no longer live here — they moved into
  the unified `Header`.
- **`webui/Providers.tsx`** — the **LLM providers modal** (opened by the
  header's plug button; see **Providers** under Features): a card per
  provider (its `id` — which *is* its name and immutable, `base_url` in mono,
  `api key set` / `no api key`) with **test** (fetches the endpoint's model
  list — bolt icon), **edit** (inline form; the name field is disabled), and
  **delete** (a `confirm()` counting the sessions whose pinned model ref
  names the provider) actions, plus an **add provider** slot (a `ProviderForm`
  whose name is validated against the same letters/digits/underscore rule as
  `server/providers.ts`, and whose `api_key` password field is sent only when
  a new key is typed — write-only). Every mutation refetches the list.
- **`webui/util.ts`** — a small module of pure, dependency-free helpers
  (`baseName`, `sessionTitle`, `contentText`, `firstLine`, `SLASH_COMMANDS`,
  `fmtTokens`, `parseCommand`, `modelId`, `parseModelRef`, `isVisionModel`,
  `reasoningText`, `timeAgo`, `vscodeUri`, `normalizeArgs`, `parseArgs`,
  `parseTodos`, `todoSummary`, `extractTodos`), exported
  by name and pulled in with `import { … } from './util'`. `SLASH_COMMANDS` is
  the composer's command table (`{ name, hint }` — the palette rows + the
  action-bar hints); `fmtTokens(n)` compacts the session's token count for the
  header (`1234` → `1.2k`, `2048000` → `2m`). `parseCommand(text)`
  parses a composer `/cmd [arg]` line (returns `null` for a plain message),
  `modelId(m)` normalises a model-list entry to a plain id,
  `parseModelRef(ref)` splits a session's model ref `"<provider>:<model>"`
  into its parts (`null` when it is not exactly two `:`-separated parts),
  and `isVisionModel(m)`
  decides whether an entry accepts image input — honours
  `architecture.input_modalities` when the provider exposes it (llama.cpp),
  otherwise assumes vision-capable. `reasoningText(m)`
  reads the assistant chain-of-thought from whichever field the provider used
  (`reasoning_content` or `reasoning`). `extractTodos(messages)`
  derives the todo markdown from the last `write_todos` tool call in the
  messages array; `parseTodos(md)` parses it into structured entries, and
  `todoSummary(md)` adds the checkbox/task/done-count breakdown the `Todos`
  panel and `write_todos` call view share. `sessionTitle(s)` is a session's
  display title (its `title`, else the cwd's base name); `vscodeUri(abs)`
  builds the `vscode://file/` URI for an absolute path (the header's
  open-in-vscode action + the tool-call path links); `normalizeArgs(a)`
  re-serialises a tool call's `arguments` JSON compactly for display (raw
  string when it doesn't parse).
- **`webui/image.ts`** — client-side image helpers for the composer's
  attachment feature: `fileToDataURL(file)` (FileReader → base64 data-URL),
  `prepareImageDataURL(dataUrl)` (decode to validate the bytes, downscale via
  canvas if the image exceeds a 4 MP cap, and re-encode to a sendable format —
  JPEG/PNG/WebP/GIF — if the source isn't one, e.g. an iOS HEIC/HEIF camera
  capture → PNG; passthrough if already small *and* sendable), and
  `isImageFile(file)` (the accept predicate: any `image/*` except SVG, plus an
  empty/unknown type — iOS Safari reports no MIME for a pasted image, so the
  real validation is the decode in `prepareImageDataURL`). Pure DOM, no
  Preact — kept separate from the no-DOM `util.ts`.
- Bundled by a one-shot `npm run build` (consistent with SPEC §7.7). The
  modules are plain static files in `webui/`; esbuild bundles
  `webui/app.tsx` + its deps (**Preact (+ `jsx-runtime`) + marked +
  DOMPurify**) into `webui/vendor/bundle.js` from `node_modules` (see
  **esbuild bundle** above), and `@tailwindcss/cli` compiles
  `webui/styles.css` into `webui/vendor/tailwind.css` (see **Tailwind CSS
  build** above). Nothing is fetched from a network CDN, so the UI works
  offline.
- The UI is a **pure client**: every action goes through the existing REST +
  SSE endpoints (the lone exception is `open in vscode`, a local `vscode://`
  URI). It adds no server-side logic, routes, or dependencies.

## Features

- **Sidebar** — sessions from `GET /sessions`, **grouped by project** (cwd):
  each group has a sticky-style header showing the project basename and
  session count, followed by its sessions (status dot colored by
  `idle`/`running`/`error`/`stopped`, pulsing while running; the title line
  shows the session's **auto-title** — the first user-sent message,
  server-set and exposed as `title` in `SessionMeta` (SPEC §5.2) — falling
  back to the cwd basename when the session has no title yet; the meta line
  shows cwd basename, status, last-activity, and message count, with a
  full-path tooltip). Refreshed on SSE `status` events and
  every 10s. **Collapsible groups** — with grouping on, each project header
  is a click target with a chevron (pointing down when expanded, rotated
  right when folded, animated): clicking it folds/unfolds just that group,
  and a folded group shows its session count in parentheses so you still
  see how much is hidden. The fold state is per-project, persisted in
  `localStorage` (`clown-circus-collapsed` — an array of cwds), so the
  sidebar stays folded the way you left it across reloads; and selecting a
  session auto-unfolds its group, so the open session is always visible.
  New-session form (a `cwd` input + a "new session" button — the
  provider + model is chosen in the header's model picker, see **Header**) →
  `POST /sessions`; when the `cwd` does not exist the server answers `404`
  and the UI asks "folder … does not exist — create it?" — a yes retries
  the create with `create: true` (the server creates the directory
  recursively), a no aborts (the field keeps its text). The `cwd` field is
  **pre-set to the selected session's cwd** whenever a session is chosen
  (state lifted into `App`, written in `select()`), so spinning up another
  session for the same project is one click; the field is cleared after a
  successful create and remains editable.

  **Archived sessions** — the list is fetched as `GET /sessions?archived=1`
  and split client-side, so the "show archived" toggle (a checkbox under the
  new-session form, off by default) is instant and the 10s poll stays
  toggle-agnostic. When off, archived sessions simply don't render. When on,
  they appear in a flat, dimmed **"archived"** section at the bottom of the
  list (server sort order kept), each item dimmed. Archived sessions are
  fully selectable — opening one works exactly
  like any other session.
- **Header (unified top bar)** — one row that merges what used to be a
  separate global header and a per-session toolbar. Left to right: a `☰`
  sidebar-toggle button, the `clown-circus` brand (hidden below `sm` to save
  room), then either the **session** status badge + title (the session's
  auto-title — `title`, cwd basename fallback — with a full-path tooltip, when
  a session is open) + a compact **token readout** (`126 tok`, `18.4k tok` —
  the session's `total_tokens`, hidden at 0, live-updated by the SSE `done`
  event) + a **`×` close-session button** (deselects the session — back to the
  welcome state; see **Deep links**) or the **home-dir** summary
  (`home: <dir>`, when none is), then the **providers** button (a plug icon —
  opens the LLM providers modal, see **Providers**), the **model picker**
  (`ModelSelect`), then the theme toggle. When a session is open, a `⋮` button
  (between the model picker and the theme toggle) opens a dropdown of the
  **session-level** actions only — `open in vscode`, `archive` (which flips to
  `unarchive` when the open session is archived), and `delete` last,
  separated by a rule. Conversation manipulation (`retry`, `retry-turn`,
  `init`, `compact`, `undo`, `clear`, `fork`, `trim`) is not in the menu —
  it lives in the composer as slash commands (see **Commands**). `open in
  vscode` is the only non-REST item: it hands the session `cwd` to the local
  `vscode://file/` URI handler via `window.open` (the browser shows its
  external-app prompt; VS Code must be the `vscode://` protocol handler).
- **`webui/ModelSelect.tsx`** — the header's **model picker**: a
  two-line select-styled button (line 1: the model part of the pinned ref —
  or `pick a model` when empty; line 2, dim: the provider id, only when more
  than one provider exists, and the reasoning effort, joined by `·`) that
  opens a `Modal` with — when more than one provider exists — a row of
  **provider tabs**, a **model filter** input, the model list of the browsed
  provider (radio-style rows, `✓` on the current ref — a pick applies the
  full `<provider>:<model>` ref and closes; an **eye badge** marks the rows
  that accept image input, driven by the same per-provider vision set that
  gates the composer's attachment affordance), and a 4-way
  **reasoning-effort** segmented
  toggle (Low / Medium / High / XHigh — applied in place so both can be set
  in one open). Pure client state, like the ref: both values ride in the
  body of every `POST …/messages` / `POST /sessions` and are pre-filled from
  the open session's last-used values (see **Header**).
  Archiving hides the session from the default sidebar list (see **Sidebar**);
  the toggle is reflected in the open session's state immediately. The summary is `flex-1 min-w-0 truncate`,
  so on narrow viewports it truncates to one line instead of pushing the
  buttons off-screen. The menu closes on outside-tap (a full-viewport backdrop),
  on Escape, or when the selected session changes.

  The **model picker** (`ModelSelect`) is pure client state — it picks the
  *model ref* (provider + model) *and* the **reasoning effort** for the
  *next* send. The trigger looks
  like a `<select>` (current model + a dim provider · effort suffix +
  chevron) but opens
  a **modal** (a centered card over a dimmed backdrop, closing on Escape or
  a backdrop tap) instead of a native dropdown. The modal has three parts:
  **provider tabs** (only when more than one provider exists — switching a
  tab loads that provider's model list), a **filter** box, and the
  **model list** (populated from `GET /providers/:id/models` for the browsed
  provider; there is no "default" option — the server has no default model of
  its own; a row click selects that model as the full `<provider>:<model>`
  ref and closes the modal; a failed fetch shows the error inline with a
  **retry** link) and a **reasoning-effort** segmented
  toggle with the four levels the backend accepts — `low` / `medium` /
  `high` / `xhigh` (the `reasoning_effort` field both vLLM and llama.cpp take
  alongside the model in the chat-completions body; a toggle applies in
  place without closing, so both values can be set in one open).
  On `select()` the ref is pre-filled from the open session's
  **pinned ref** (and last-used effort, defaulting to `medium`) — the values
  the server persisted from the previous send — and an *empty* ref takes the
  first provider's first model once a list loads. A set ref — even a stale
  one (a deleted provider, or a model no longer listed) — is the truth for
  what the session runs and is never rewritten: the server rejects the next
  send on it (`404`) until the user re-picks a model.
  Only when no models can load at all (no providers, or the endpoint
  unreachable) can the picker be valueless
  — creating a session and sending then flash "no models available".
- **Providers (LLM endpoints)** — the header's **plug button** opens the
  **LLM providers modal** (`webui/Providers.tsx`), the management surface for
  the server's `providers` table (SPEC §7.1). A card per provider shows its
  `id` — which *is* its name, and immutable — its `base_url` (mono, truncated
  with a tooltip), and `api key set` / `no api key`; three icon actions:
  **test** (fetches the endpoint's model list and shows its count — or the
  error), **edit** (an inline form; the name field is disabled — renaming
  would rewrite every session's model ref — and the `api_key` password field
  shows `•••••••• (keep current)` and is sent only when a new key is typed),
  and **delete** (a `confirm()` that counts the sessions whose pinned ref
  names the provider and warns their pinned model stops resolving until
  re-picked). An **add provider** slot at the bottom takes a name (validated
  client-side against the server's letters/digits/underscore rule), a base
  URL, and an optional key. Every mutation refetches the list. API keys are
  **write-only** — they are never displayed, only the `has_key` flag (SPEC
  §7.1).
- **Sidebar toggle (responsive)** — the `☰` button shows/hides the sidebar.
  The initial state follows the viewport: **open** at ≥ 768px, **collapsed**
  below it (auto-collapsed on mobile). At ≥ 768px the sidebar is an in-flow
  flex column (hiding it widens the main pane); below 768px it renders as a
  fixed full-height overlay drawer (`w-[280px]`, `max-w-[85vw]`, opaque
  `bg-bg` + shadow) over a dimmed backdrop that also closes it on tap.
  Preact renders the single `Sidebar` inside a wrapper
  `div.fixed.inset-0.z-40.flex.md\:contents` — the `md:contents`
  (`display: contents`) makes the wrapper disappear at the desktop
  breakpoint, so the `<aside>` joins the parent flex row. A `matchMedia`
  listener auto-closes the drawer when the viewport shrinks below 768px
  (resize / rotation), and selecting a session on a narrow viewport closes
  the drawer, so one tap on a session lands you in the chat.
- **Session view** — full detail from `GET /sessions/:id`. Messages rendered
  as a flat transcript (the derived system prompt is the first, collapsed
  entry) — no boxed cards or role headers;
  consecutive assistant turns (one agent run's worth of LLM calls, ending
  in the tool-less final turn) are grouped into a single tight-spacing
  unit (`gap-1` inside, `gap-3` between runs) so a run reads as one
  continuous flow;
  roles are distinguished by colour / weight / background: **user** = accent
  colour, medium weight, faint accent wash with a thin accent left rule;
  **assistant** = plain ink. Both **user** and **assistant** text is rendered
  as **Markdown** (GFM: headings, lists, tables, blockquotes, links, inline
  and fenced code — see `webui/Markdown.tsx`; typography in the `.md` rules in
  `index.html`), with the prose in the sans font and code in mono;
  reasoning/system/tool content stays plain `<pre>`. Assistant turns
  additionally show `tool_calls` as collapsible dim
  lines (native `<details>`) whose **call** is rendered per tool (a short
  `tool  path`-style summary title plus a bespoke argument view — see
  `webui/ToolCall.tsx` — e.g. a stacked red/green diff for `edit_file`, a
  `$`-prompt for `run_command`, the parsed list for `write_todos`; unknown
  tools fall back to pretty-JSON) and whose **result** is a plain dim
  `<pre>` — except a failed one (`Error…` / `Command failed with exit
  code…` — a display-only heuristic over the result text), whose first line
  renders in the error tint (and whose collapsed preview is tinted to
  match); a turn that carries the provider's chain-of-thought
  (llama.cpp's `reasoning_content` or vLLM's `reasoning`, read via
  `reasoningText`) shows it as a collapsed dim italic `reasoning` details
  above the visible response;
  **system** = collapsed dim italic details (the prompt);
  **tool** results = collapsed dim details on a faint panel wash, first line
  as the summary. While the session is running, a **working indicator** —
  three small dim dots bouncing on a staggered `dot-bounce` cycle (keyframes
  in `index.html`) — renders after the last message; when the latest
  assistant turn ends with a tool call whose result hasn't arrived yet, the
  tool's `name()` is shown next to the dots as a quiet hint of what's
  executing. Next to that, a **live elapsed-time clock** (`45s`,
  `2m 05s`, tabular nums) ticks once a second, measured client-side from
  when the indicator mounted (≈ when the UI observed the run start) and
  recomputed from `Date.now()` each tick, so a backgrounded tab's throttled
  interval can't drift it. The indicator's *visibility* is purely derived
  from the existing SSE-driven `status` (no new polling), so it disappears
  immediately on `done`/`error`/`stop`. Todos rendered from the last `write_todos` tool call found
  in the session's messages (derived client-side via `extractTodos`; best-effort
  checkbox parsing) in a collapsible floating panel overlaying the
  transcript (top-right of the main pane; see `webui/Todos.tsx`).
- **Live updates** — browser `EventSource` on `GET /sessions/:id/events`:
  - `message` → append to the transcript (todos derived from it)
  - `remove` → filter out the deleted messages by rowid (undo/undo-turn/retry/retry-turn, and a mid-batch stop's settle)
  - `history` → replace the transcript (clear/trim, and the server's gap recovery after a long disconnect)
  - `status` → update badge, swap send↔stop, refresh the sidebar, show/clear the error banner (`last_error` rides along — a run start clears it, a failed run sets it)
  - `error` → transient error banner
  - `done` → update token count
  - `EventSource` auto-reconnects and sends `Last-Event-ID`, so the server's
    replay ring (SPEC §7.5) covers brief disconnects.
- **Composer** — textarea, Enter to send, Shift+Enter for newline; it also
  accepts `/cmd` slash-commands (see **Commands**). The placeholder hints at
  this: `message (Enter to send, / for commands)`. While the text starts with
  `/` the app shows a **command palette** above the field — a popup the UI
  renders itself (Chrome never shows a native `<datalist>` on a
  `<textarea>`, so a browser-filtered one would be dead there). It lists
  every command whose name extends the typed prefix (case-insensitive),
  each row with its one-line hint; it only shows while the whole text is
  that single `/token`, so it never fires on ordinary typing. Hover
  highlights a row; ↑/↓ move the highlight (wrapping), and Tab or Enter —
  or a click — picks it (filling `/name ` with a trailing space for an
  arg); Esc dismisses until the text changes. As soon as an argument is
  typed — or the full name is complete — the list hides and the
  command's **one-line description** takes the action bar's slack space
  instead (so `/trim` hints its optional `[turns]` there). While the
  session is running the box **looks disabled** (faded, `opacity-50`) but stays
  **enabled and editable**, so you keep focus and can type ahead; Enter is a
  no-op until the session is idle (single-flight, so it never fires a second
  message — matching the server's `409 session_busy`). The send button remains
  genuinely `disabled` while running. It is **autofocused** whenever it mounts,
  whenever the active session changes, and whenever its value is set
  programmatically (e.g. undo restoring a message) (a ref + `useLayoutEffect`
  in `InputBar`), so you can type the moment a session opens. It **auto-grows** to fit its text via
  `field-sizing: content` (no JS auto-resize), starting at `min-h-[44px]` and
  capped at `max-h-[33dvh]` (~1/3 of the viewport) — past that it scrolls
  internally (`overflow-y-auto`).
- **Image attachments (vision input)** — the composer accepts images via three
  input methods: a **📎 file-picker button** (hidden `<input type="file"
  accept="image/*" multiple>`), **paste** (Ctrl/Cmd+V pulls image files from
  `clipboardData`), and **drag-drop** (drop image files onto the composer).
  Each image is read client-side via `FileReader` → base64 data-URL, then
  downscaled (canvas) if it exceeds the 4 MP cap before being sent. A
  **thumbnail strip** above the textarea shows attached images with a per-image
  remove (×) button — always visible below `md` (touch never fires `:hover`),
  hover-revealed on desktop. On send, images are sent as OpenAI `ContentPart[]`
  (`{type:"image_url", image_url:{url:"data:…"}}`) alongside the text part.
  **Vision gating**: the UI builds a per-provider vision set from
  `GET /providers/:id/models` for the pinned ref's provider, via
  `isVisionModel()` (`webui/util.ts`). Only an entry that
  **explicitly declares modalities** (llama.cpp's `architecture.input_modalities`)
  can be marked non-vision; providers with no such field (e.g. vLLM) — and
  models not present in the provider's model list at all — are assumed
  vision-capable.
  The entire image affordance (picker, paste handler, drop zone, thumbnail strip)
  is hidden when the current session's model is known to be non-vision. The
  transcript renders `image_url` parts as inline `<img>` thumbnails in user
  messages and in tool results that carry them (e.g. `read_file` on an image
  returns a `text` + `image_url` content-part array).
- **Commands** — typing a `/cmd` line in the composer dispatches a control
  instead of sending a message. On
  Enter, `send()` runs `parseCommand()` first: if the trimmed text starts with
  `/`, the command (lowercased, first whitespace-delimited token) is dispatched
  by `runCommand()`; otherwise it is a normal message. The commands map to
  the §7.4 control endpoints and reuse the existing handlers (no new endpoint):
  `/stop`, `/retry`, `/retry-turn`, `/init`, `/compact`, `/clear`,
  `/trim [turns]`, `/undo`, `/undo-turn`, `/fork` →
  the matching `POST /sessions/:id/…` (`/undo` restores the popped message into
  the composer; `/fork` opens the new fork; `/trim` takes an optional
  `<turns>` arg (how many trailing turns — assistant LLM calls, each with its
  tool results — to leave untouched) that the ⋮
  menu's entries can't carry, so it lives in the composer: with no arg it keeps
  the last 5,
  and a non-numeric/negative arg flashes `usage: /trim [turns]` and keeps the
  text in the box). `/help` is client-side only — it prints the command list
  in the error banner and keeps the text in the box. A command is parsed
  **before** the running no-op
  guard, so
  `/stop` and the implicit-stop commands (`/undo`, `/undo-turn`, `/clear`,
  `/trim`)
  work while a run is in flight; plain messages still no-op while running
  (type-ahead preserved). The command text is cleared on a recognized command
  (and re-filled for `/undo`); an unknown `/…` keeps the text in the box so it
  can be edited and is reported in the error banner. The commands are
  **discoverable** without knowing them: the composer's palette (see
  **Composer**) filters `SLASH_COMMANDS` as you type, and each entry's
  one-line hint doubles as its documentation; `/help` prints the command
  list on demand.
- **Deep links** — the URL hash routes: selecting a session writes
  `#/session/<id>` (the hash is the routing source; `select()` writes it, the
  header's `×` clears it via `history.pushState`, so browser **back re-opens
  the session**). On load, once the session list arrives, the linked session
  is restored (a reload lands back on the open session, not the welcome
  state); a stale link (session deleted) is dropped from the URL instead of
  selected. A `hashchange` listener covers back/forward and pasted links;
  the app's own hash writes are skipped (tracked in a ref) so navigation
  never double-selects.
- **Controls** — split by surface:
  - **Session-level** — the `⋮` dropdown in the unified header (see
    **Header**): `open in vscode` (client-side only — a
    `vscode://file/<cwd>` URI, no REST call), `archive`/`unarchive`, and
    `delete` (with `confirm()`). Deliberately short: everything that edits
    the conversation is a composer slash command, so the menu is only what
    the composer can't reach.
  - **Conversation** — the composer (see **Commands**): `/retry`,
    `/retry-turn`, `/init` (fire-and-forget, 202, start the loop),
    `/compact` (starts the loop), `/undo` (synchronous; restores the popped
    user message into the composer from the response's `undone` field and
    returns focus, so you can edit and re-send), `/undo-turn` (synchronous;
    strips the most recent assistant `tool_calls` message and the tool
    results answering it, **without** re-running — unlike `/undo` it does not
    pop a user message; the rest of the transcript, e.g. a later final
    reply, is kept),
    `/clear`, `/trim [turns]`,
    and `/fork` (`POST …/fork` forks the session — same `cwd` +
    history, copied verbatim unless the running source ends with pending
    `tool_calls`, in which case the dangling tail is stripped; 201 — and
    immediately **selects the copy**, so the diverging conversation can
    start right away; the source stays open in the sidebar), and `/help`
    (client-side only — prints the command list).
  - **Send/stop** — the composer's send button (`POST …/messages`, with the
    model picker's ref (`<provider>:<model>`) as the `model` body field and
    the picked reasoning
    effort as the `reasoning_effort` field — both required — see
    **Header**) and the running state's `stop`. All control endpoints are
    from SPEC §7.4.
- **Theme toggle** — a compact icon button in the `Header` (top-right)
  switches the `--color-*` palette between the default dark and the light
  theme by setting `data-theme` on `<html>` and updating
  `<meta name="theme-color">` (the mobile browser status-bar colour) to the
  active palette's `--color-bg`; the icon shows the theme it
  switches **to** (☀ in dark mode, 🌙 in light mode).
  The choice is persisted in `localStorage` under `clown-circus-theme`, and a
  tiny inline `<script>` in `index.html` re-applies it before first paint so
  reloads open in the right theme.

## Constraints / invariants

- **Static modules, pre-built.** All UI source lives in `webui/` and is
  served as-is by `express.static`; the built assets are the esbuild output
  `webui/vendor/bundle.js` and the Tailwind stylesheet
  `webui/vendor/tailwind.css`, produced by a one-shot `npm run build` (see
  **esbuild bundle** / **Tailwind CSS build** above). The runtime
  libraries (Preact, marked, DOMPurify) are all inlined from `node_modules`
  by esbuild — no `node_modules` static mounts remain.
  Nothing is fetched from a network CDN, so the UI works fully
  offline; upgrading a UI library means bumping the version in `package.json`
  + `npm install` (esbuild resolves each package's standard ESM entry).
- **No un-sanitised HTML injection**: LLM output is untrusted. All content is
  rendered as Preact text (JSX expressions become text nodes /
  `textContent`) **except** user/assistant message text, which `webui/Markdown.tsx`
  parses as Markdown and injects via `dangerouslySetInnerHTML` — and only
  *after* DOMPurify sanitisation (with the link / `javascript:`-URL hooks).
  `Markdown.tsx` is the sole `dangerouslySetInnerHTML` in the UI; new HTML injection
  must not be added, and Markdown output must keep flowing through the same
  sanitizer.
- **JSX void elements must self-close.** In `.tsx` a tag is closed only by an
  explicit `/>` or a matching `</tag>` (esbuild's JSX parser), so void
  elements (today `<input>`; and if ever added `<img>`/`<br>`/`<hr>` — `<img>`
  is already used self-closed in `Message.tsx`) must be written
  `<input … />`. A bare `<input …>` is a **compile error** (missing closing
  tag), caught by esbuild at build time — unlike the old htm era, where the
  same slip silently re-parented every following sibling and clobbered the
  subtree's structure (once the Sidebar's `<select>`, button, and `class`).
  `<textarea>` and `<select>` are *not* void; they keep their `</textarea>` /
  `</select>` closers.
- **The API is the ceiling.** Everything the UI does must be reproducible
  with `curl` against §7; the UI may not require server features the API
  lacks.
- **Routing**: `express.static` is registered before the JSON 404 fallback;
  unknown paths must still return the JSON `404 not_found` error shape.
- **Styling**: monospace, terminal-ish — it should feel like a client of a
  headless API, not a SaaS dashboard. Implemented with Tailwind v4 utility
  classes; the colour palette is the `--color-*` tokens
  (`--color-bg`, `--color-panel`, `--color-line`, `--color-ink`, `--color-dim`,
  `--color-accent`, `--color-err`, `--color-ok`), defined once as the default
  dark theme in the `@theme` block with the light theme overriding the same
  tokens under `:root[data-theme="light"]` (see **Theme toggle**). Every
  utility references `var(--color-*)`, so flipping the attribute recolours the
  whole UI, including `/opacity` tints.

## Current gaps (intentional — candidates for expansion)

- No syntax highlighting in fenced code blocks (plain mono `<pre><code>`;
  candidates: `highlight.js` via the esbuild bundle, plus a language label /
  copy
  button on the code header).
- No multi-session side-by-side view; one session at a time.
- Image `undo` restores text only (images dropped from the composer); v1
  limitation.
- EXIF orientation is not applied to uploaded JPEGs (needs in-browser
  header-parsing; stretch goal).
- GIF attachments capture only the first frame (canvas limitation).
