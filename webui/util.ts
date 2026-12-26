// Pure, dependency-free helpers: no DOM, no state, no Preact — kept out of
// app.tsx so that file holds only components, hooks, and wiring.

export const baseName = (cwd: string) => cwd.split('/').filter(Boolean).at(-1) || cwd;

// A session's display title: its explicit title, else the cwd's base name.
export const sessionTitle = (s) => s.title ?? baseName(s.cwd ?? '');

export const contentText = (c) =>
  typeof c === 'string' ? c
  : Array.isArray(c) ? c.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('\n')
  : '';

export const firstLine = (s: string, n = 80) => {
  const l = (s ?? '').split('\n')[0];
  return l.length > n ? l.slice(0, n) + '…' : l;
};

export const SLASH_COMMANDS = [
  { name: 'retry', hint: 're-run the loop from the last user message' },
  { name: 'retry-turn', hint: 're-run from before the last assistant reply' },
  { name: 'undo', hint: 'undo the last user message — it returns to the composer' },
  { name: 'undo-turn', hint: 'strip the last tool-calling turn, no re-run' },
  { name: 'trim', hint: 'trim bulky tool results + CoT from old turns · optional: turns to keep' },
  { name: 'compact', hint: 'summarize the conversation to free context' },
  { name: 'clear', hint: 'clear the transcript (keeps the session)' },
  { name: 'init', hint: 'explore the project and write an AGENTS.md' },
  { name: 'fork', hint: 'branch this transcript into a new session' },
  { name: 'help', hint: 'list the available slash commands' },
];

// Parse a `/cmd [arg]` line from the composer: null for a plain message,
// otherwise { name (lowercased), arg (everything after the first whitespace) }.
export const parseCommand = (text: string) => {
  const t = text.trim();
  if (!t.startsWith('/')) return null;
  const parts = t.slice(1).trim().split(/\s+/);
  return { name: (parts.shift() ?? '').toLowerCase(), arg: parts.join(' ') };
};

// Compact the session's token count for the header (1234 → 1.2k, 2048000 → 2m).
export const fmtTokens = (n: number) => {
  if (!n) return '';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}m`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
};

// Normalise a /models entry ({id} | {name} | "id") to a plain id string.
export const modelId = (m) => m?.id ?? m?.name ?? m;

// A model ref "<provider>:<model>" → { provider, model }, or null when not exactly two ':'-separated parts.
export const parseModelRef = (ref: string) => {
  const parts = ref.split(':');
  if (parts.length !== 2) return null;
  return { provider: parts[0], model: parts[1] };
};

// Whether a /models entry accepts image input: honour llama.cpp's modalities;
// providers without the field (vLLM, …) are assumed vision-capable.
export const isVisionModel = (m) => {
  const modalities = m?.architecture?.input_modalities;
  return !Array.isArray(modalities) || modalities.includes('image');
};

// The assistant chain-of-thought, whichever field the provider used (llama.cpp:
// `reasoning_content`, vLLM: `reasoning`) — the wire/DB keep the raw field, so
// only the display normalises here. Null when absent.
export const reasoningText = (m) => m?.reasoning_content ?? m?.reasoning ?? null;

export const timeAgo = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

// Compact "time ago" for the sidebar rows: now / 42m / 5h / 3d.
export const timeAgoShort = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};

// The vscode://file/ URI that opens an absolute path in VS Code (encodeURI keeps the slashes); null for ''.
export const vscodeUri = (abs: string) => (abs ? `vscode://file/${encodeURI(abs)}` : null);

// Parse a tool call's `arguments` JSON into an object, or null when absent / not valid JSON (render raw instead).
export const parseArgs = (a: string) => { try { const o = JSON.parse(a); return o && typeof o === 'object' ? o : null; } catch { return null; } };

// Normalise `arguments` for display: compact re-serialised JSON when it parses, else the raw string verbatim.
export const normalizeArgs = (a: string) => {
  const o = parseArgs(a);
  return o ? JSON.stringify(o) : (a ?? '');
};

// Best-effort parse of the todos markdown (checkbox convention: server/prompt.ts):
//   task line → { done, inProgress, text }, other line → { text }.
const CHECKBOX = /^\s*[-*+]\s+\[( |x|X)\]\s*(.*)$/;
const IN_PROGRESS = /\s*\(in progress\)\s*$/i;
export const parseTodos = (md: string) =>
  (md || '').split('\n').map((line): { text: string; done?: boolean; inProgress?: boolean } | null => {
    const m = line.match(CHECKBOX);
    if (!m) return line.trim() ? { text: line.trim() } : null;
    const done = m[1].toLowerCase() === 'x';
    const text = m[2].trim().replace(IN_PROGRESS, '').trim();
    return { done, inProgress: !done && IN_PROGRESS.test(m[2]), text };
  }).filter((t) => t !== null);

// The checkbox entries of a todos markdown string (see parseTodos) + its done count: { entries, tasks, done }.
export const todoSummary = (md: string) => {
  const entries = parseTodos(md);
  const tasks = entries.filter((t) => t.done !== undefined);
  return { entries, tasks, done: tasks.filter((t) => t.done).length };
};

// Derive the todo list from the messages: the last write_todos call's `content`
// argument (the tool is a no-op — the call in the transcript IS the list).
export const extractTodos = (messages) => {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'assistant' || !m.tool_calls) continue;
    for (const tc of m.tool_calls) {
      if (tc.function?.name !== 'write_todos') continue;
      try { return JSON.parse(tc.function.arguments ?? '{}').content ?? ''; }
      catch { return ''; }
    }
  }
  return '';
};
