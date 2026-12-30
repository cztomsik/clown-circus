export const baseName = (cwd: string) => cwd.split('/').filter(Boolean).at(-1) || cwd;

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

export const parseCommand = (text: string) => {
  const t = text.trim();
  if (!t.startsWith('/')) return null;
  const parts = t.slice(1).trim().split(/\s+/);
  return { name: (parts.shift() ?? '').toLowerCase(), arg: parts.join(' ') };
};

export const fmtTokens = (n: number) => {
  if (!n) return '';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}m`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
};

export const parseModelRef = (ref: string) => {
  const parts = ref.split(':');
  if (parts.length !== 2) return null;
  return { provider: parts[0], model: parts[1] };
};

export const reasoningText = (m) => m?.reasoning_content ?? m?.reasoning ?? null;

export const timeAgo = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

export const timeAgoShort = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};

export const vscodeUri = (abs: string) => (abs ? `vscode://file/${encodeURI(abs)}` : null);

export const parseArgs = (a: string) => { try { const o = JSON.parse(a); return o && typeof o === 'object' ? o : null; } catch { return null; } };

export const normalizeArgs = (a: string) => {
  const o = parseArgs(a);
  return o ? JSON.stringify(o) : (a ?? '');
};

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

export const todoSummary = (md: string) => {
  const entries = parseTodos(md);
  const tasks = entries.filter((t) => t.done !== undefined);
  return { entries, tasks, done: tasks.filter((t) => t.done).length };
};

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
