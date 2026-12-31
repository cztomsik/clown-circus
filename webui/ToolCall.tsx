import { firstLine, todoSummary, vscodeUri } from './util';

const PRE = 'm-0 px-2 py-1.5 text-dim text-xs whitespace-pre-wrap break-words rounded bg-line/50';
const HEAD = 'px-2 py-1.5 rounded bg-line/50 text-xs font-mono break-all';
const SCROLL = 'max-h-[300px] overflow-y-auto';
const LINK = 'hover:text-accent hover:underline break-all';

const vscodeLink = (cwd, p) => {
  if (!p) return null;
  const abs = /^\//.test(p) ? p : `${String(cwd ?? '').replace(/\/+$/, '')}/${p}`;
  return vscodeUri(abs);
};

const Path = ({ cwd, p, class: className }) => {
  const href = vscodeLink(cwd, p);
  return href
    ? <a class={className} href={href} title="open in VS Code">{p}</a>
    : <span class={className}>{p ?? ''}</span>;
};

const ReadFile = ({ a, cwd }) => (
  <div class={HEAD}>
    <span class="text-dim">read </span><Path cwd={cwd} p={a.path} class={`text-ink ${LINK}`} />
    {a.raw ? <span class="text-dim/70"> · raw</span> : null}
  </div>
);

const WriteFile = ({ a, cwd }) => {
  const c = a.content ?? '';
  const lines = c.length ? c.split('\n').length : 0;
  return (
    <div class="space-y-1">
      <div class={HEAD}>
        <span class="text-dim">write </span><Path cwd={cwd} p={a.path} class={`text-ink ${LINK}`} />
        {lines ? <span class="text-dim/70"> · {lines} line{lines === 1 ? '' : 's'}</span> : null}
      </div>
      {c ? <pre class={`${PRE} ${SCROLL}`}>{c}</pre> : null}
    </div>
  );
};

const EditFile = ({ a, cwd }) => {
  const old = a.old_content ?? '';
  const neu = a.new_content ?? '';
  const diff = 'px-2 py-1.5 text-xs font-mono whitespace-pre-wrap break-words border-l-2 ' + SCROLL;
  return (
    <div class="space-y-1">
      <div class={HEAD}>
        <span class="text-dim">edit </span><Path cwd={cwd} p={a.path} class={`text-ink ${LINK}`} />
        {a.replace_all ? <span class="text-dim/70"> · all</span> : null}
      </div>
      <div class={`${diff} border-err bg-err/10`}><span class="text-err">− </span>{old}</div>
      <div class={`${diff} border-ok bg-ok/10`}><span class="text-ok">+ </span>{neu}</div>
    </div>
  );
};

const RunCommand = ({ a, cwd }) => (
  <div class="space-y-1">
    <pre class={PRE}><span class="text-accent">$ </span><span class="text-ink">{a.command ?? ''}</span></pre>
    {a.cwd ? <div class="px-2 text-xs font-mono break-all"><span class="text-dim/70">cwd </span><Path cwd={cwd} p={a.cwd} class={`text-dim ${LINK}`} /></div> : null}
  </div>
);

const WriteTodos = ({ a }) => {
  const { entries, tasks, done } = todoSummary(a.content ?? '');
  return (
    <div class="space-y-1">
      <div class={HEAD}>
        <span class="text-dim">todos </span><span class="text-ink">{tasks.length} item{tasks.length === 1 ? '' : 's'}</span>
        {done ? <span class="text-dim/70"> · {done} done</span> : null}
      </div>
      {tasks.length ? (
        <ul class={`m-0 px-2 py-1.5 text-xs list-none space-y-0.5 rounded bg-line/50 ${SCROLL}`}>
          {entries.map((t, i) => t.done !== undefined
            ? <li key={i} class={`break-words ${t.done ? 'text-dim/60 line-through' : t.inProgress ? 'text-accent font-medium' : 'text-dim'}`}>{t.done ? '✓' : '•'} {t.text}</li>
            : <li key={i} class="text-dim/70 break-words">{t.text}</li>)}
        </ul>
      ) : null}
    </div>
  );
};

const Generic = ({ raw }) => <pre class={PRE}>{raw ?? ''}</pre>;

const RENDERERS = {
  read_file: ReadFile,
  write_file: WriteFile,
  edit_file: EditFile,
  run_command: RunCommand,
  write_todos: WriteTodos,
};

export const toolCallTitle = (name, args) => {
  if (!args || typeof args !== 'object') return null;
  switch (name) {
    case 'read_file': return `read_file ${args.path ?? ''}`.trim();
    case 'write_file': return `write_file ${args.path ?? ''}`.trim();
    case 'edit_file': return `edit_file ${args.path ?? ''}`.trim();
    case 'run_command': return `run_command ${firstLine(args.command)}`.trim();
    case 'write_todos': {
      const n = todoSummary(args.content ?? '').tasks.length;
      return n ? `write_todos (${n} items)` : 'write_todos';
    }
    default: return null;
  }
};

export const ToolCall = ({ name, args, raw, cwd }) => {
  const R = RENDERERS[name];
  return R && args ? <R a={args} cwd={cwd} /> : <Generic raw={raw} />;
};
