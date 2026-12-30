import { useRef, useState, useLayoutEffect } from 'preact/hooks';
import { ChevronRight } from 'lucide-preact';
import { normalizeArgs, parseArgs, reasoningText, firstLine, contentText } from './util';
import { ToolCall, toolCallTitle } from './ToolCall';
import { Markdown } from './Markdown';
import { StatusStrip } from './StatusStrip';

const PRE = 'm-0 py-2 px-2.5 whitespace-pre-wrap break-words';
const Pre = ({ text, class: cls = PRE }) => <pre class={cls}>{text ?? ''}</pre>;
// The dim transcript pre (tool results).
const DIM_PRE = 'm-0 text-dim text-xs font-mono whitespace-pre-wrap break-words';

// Whether a tool-result text looks like a failure (an `Error: …` exception or
// a `Command failed` run_command result). Display-only — the transcript is untouched.
const isToolError = (c) =>
  typeof c === 'string' && (/^Error\b/.test(c) || c.startsWith('Command failed with exit code'));

// A tool result: plain dim <pre> — except a failed result, whose first line
// takes the error tint; a content-part array renders its text parts + images.
const ToolResult = ({ content }) => {
  if (content == null) return null;
  if (Array.isArray(content)) {
    const images = content.filter((p) => p.type === 'image_url');
    const text = contentText(content);
    return (
      <div class="space-y-1">
        {text ? <Pre text={text} class={DIM_PRE} /> : null}
        {images.map((p, i) => (
          <img key={i} src={p.image_url?.url} alt="tool result image" class="max-h-64 max-w-full rounded border border-line" />
        ))}
      </div>
    );
  }
  const text = String(content);
  if (!isToolError(text)) return <Pre text={text} class={DIM_PRE} />;
  const nl = text.indexOf('\n');
  return (
    <pre class="m-0 text-xs font-mono whitespace-pre-wrap break-words">
      <span class="text-err">{nl === -1 ? text : text.slice(0, nl)}</span>
      <span class="text-dim">{nl === -1 ? '' : text.slice(nl)}</span>
    </pre>
  );
};

// Pair an assistant turn's tool_calls with the tool results that immediately
// follow (matched by tool_call_id); `consumed` is how many were absorbed.
const pairCalls = (m, messages, i) => {
  const results = new Map();
  for (let j = i + 1; j < messages.length; j++) {
    const r = messages[j];
    if (r.role !== 'tool') break;
    results.set(r.tool_call_id, r);
  }
  return { m, consumed: results.size, pairs: m.tool_calls.map((tc) => ({ tc, result: results.get(tc.id) })) };
};

const buildBlocks = (messages) => {
  const blocks = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === 'assistant' && m.tool_calls?.length) {
      const b = pairCalls(m, messages, i);
      blocks.push(b);
      i += b.consumed;
    } else blocks.push({ m });
  }
  return blocks;
};

// The small bullet leading a quiet tool/reasoning line; `class` can retint it.
const Dot = ({ class: cls = 'bg-text3' }) => (
  <span class={`w-1 h-1 rounded-full ${cls} flex-none self-center opacity-85`}></span>
);

// The faint left-guided body that expands under a quiet line's summary; `class` adds per-caller spacing.
const Guide = ({ class: cls = '', children }) => (
  <div class={`mb-1.5 ml-[7px] py-1 pl-3.5 border-l border-line/70 ${cls}`}>{children}</div>
);

// A quiet "thing that happened" line: bullet + dim label + optional muted
// status, expanding to a faint, indented detail under a left guide (no box).
// The native <details> triangle is hidden (styles.css) in favour of the bullet.
const Activity = ({ label, status = null, mono = false, children }) => (
  <details class="q-activity group">
    <summary class="grid grid-cols-[6px_minmax(0,1fr)_auto] items-center gap-x-2 py-1 pl-1
                    text-xs cursor-pointer select-none list-none">
      <span class="w-1 h-1 rounded-full bg-dim/50 flex-none group-hover:bg-dim"></span>
      <span class={`truncate text-dim group-hover:text-ink/70 ${mono ? 'font-mono' : 'italic'}`}>{label}</span>
      {status ? <span class="hidden sm:block justify-self-end truncate max-w-[48%] text-dim/55 whitespace-nowrap">{status}</span> : null}
    </summary>
    {children ? <div class="mb-1.5 ml-[6px] py-1 pl-3 border-l border-line/70">{children}</div> : null}
  </details>
);

// The 4-column summary grid shared by the quiet expandable lines: dot · label · preview · status.
const QUIET_ROW = 'grid grid-cols-[6px_minmax(0,auto)_minmax(0,1fr)_auto] items-baseline gap-x-2 py-1 pl-1 text-xs cursor-pointer select-none list-none';

// One quiet call+result line: a 4-column summary grid (dot · name · arg ·
// state); expanded, a faint guide holds the call (ToolCall) above the result.
const ToolPair = ({ tc, result, cwd }) => {
  const name = tc.function.name;
  const args = parseArgs(tc.function.arguments);
  const raw = normalizeArgs(tc.function.arguments);
  const title = toolCallTitle(name, args);
  const arg = title ? title.slice(name.length).trim() : (raw ? firstLine(raw, 60) : '');
  const failed = isToolError(result?.content);
  return (
    <details class="q-activity group">
      <summary class={QUIET_ROW}>
        <Dot />
        <span class="text-dim font-medium whitespace-nowrap group-hover:text-ink/70">{name}</span>
        {arg ? <span class="text-text3 whitespace-nowrap overflow-hidden text-ellipsis font-mono group-hover:text-dim">{arg}</span> : null}
        {result ? <span class={`${failed ? 'text-err' : 'text-text3'} text-[.72rem] justify-self-end whitespace-nowrap opacity-90 font-mono`}>{firstLine(contentText(result.content), 40)}</span> : null}
      </summary>
      <Guide class="space-y-1.5">
        <ToolCall name={name} args={args} raw={raw} cwd={cwd} />
        {result ? <ToolResult content={result.content} /> : null}
      </Guide>
    </details>
  );
};

// The model's chain-of-thought (see reasoningText for the provider fields),
// rendered as the same quiet line as a tool call — just another step in the run.
const Reasoning = ({ text }) => (
  <details class="q-activity group">
    <summary class={QUIET_ROW}>
      <Dot />
      <span class="text-dim font-medium whitespace-nowrap group-hover:text-ink/70">reasoning</span>
      <span class="text-text3 whitespace-nowrap overflow-hidden text-ellipsis group-hover:text-dim">{firstLine(text, 60)}</span>
    </summary>
    <Guide>
      <Pre text={text} class="m-0 text-dim text-xs whitespace-pre-wrap break-words" />
    </Guide>
  </details>
);

// Flatten a run's assistant turns into one transcript-ordered list of rows
// (reasoning, prose, tool-call) — uniform spacing, no per-turn wrapper.
const runRows = (blocks, cwd) => {
  const rows = [];
  let k = 0;
  for (const b of blocks) {
    const m = b.m;
    const r = reasoningText(m);
    if (r) rows.push(<Reasoning key={k++} text={r} />);
    if (m.content) rows.push(<Markdown key={k++} text={m.content} class="py-3" />);
    if (b.pairs) for (const p of b.pairs) rows.push(<ToolPair key={k++} tc={p.tc} result={p.result} cwd={cwd} />);
  }
  return rows;
};

// Roles by colour/weight/alignment, not boxed cards: user = a blue bubble,
// system = a disc disclosure, tool = the quiet Activity line (an unpaired
// fallback, e.g. after an inconsistent edit). Assistant turns go through runRows.
const Message = ({ m }) => {
  if (m.role === 'system') {
    return (
      <details class="q-activity disc">
        <summary class="flex items-center gap-2 py-1.5 cursor-pointer select-none list-none">
          <span class="w-4 h-4 rounded-full bg-field grid place-items-center flex-none">
            <ChevronRight class="disc-chevron text-text3" size={8} strokeWidth={3} />
          </span>
          <span class="text-xs text-text3">system prompt</span>
        </summary>
        <pre class="mt-2.5 text-dim text-xs font-mono whitespace-pre-wrap break-words rounded-[10px] border border-hairline p-3 max-h-[220px] overflow-y-auto">{m.content}</pre>
      </details>
    );
  }
  if (m.role === 'tool') {
    return (
      <Activity label="tool result" mono status={firstLine(contentText(m.content), 60)}>
        <ToolResult content={m.content} />
      </Activity>
    );
  }
  const content = m.content;

  // User message: a right-aligned blue bubble; .user-bubble adds the pop entrance animation + shadow.
  if (m.role === 'user') {
    const parts = Array.isArray(content) ? content : content ? [{ type: 'text', text: content }] : [];
    const images = parts.filter((p) => p.type === 'image_url');
    const text = contentText(parts);
    return (
      <div class="flex flex-col items-end gap-1.5">
        {images.map((p, i) => (
          <img key={i} src={p.image_url?.url} alt="attachment" class="max-h-64 max-w-full rounded border border-line" />
        ))}
        {text ? (
          <div class="user-bubble bg-accent text-white rounded-2xl rounded-br-md max-w-[85%] px-3.5 py-2">
            <Markdown text={text} />
          </div>
        ) : null}
      </div>
    );
  }

};

// Consecutive assistant turns (one run) render as a single visual unit with a
// tight gap — a continuous flow, not a staircase of fragments.
const isAssistantTurn = (b) => b.pairs || b.m.role === 'assistant';
const groupRuns = (blocks) => {
  const groups = [];
  for (const b of blocks) {
    const last = groups[groups.length - 1];
    if (last?.blocks && isAssistantTurn(b)) last.blocks.push(b);
    else groups.push(isAssistantTurn(b) ? { blocks: [b] } : b);
  }
  return groups;
};

const NEAR_BOTTOM = 80;

// List of messages, auto-scrolled to the newest turn — but only while the
// reader is "pinned" near the bottom; scrolled up, a floating "↓ latest" pill
// smooth-scrolls back and re-pins. `pinned` mirrors `pinnedRef` (the ref is
// what the layout effect reads). The transcript ends with the StatusStrip.
export const Messages = ({ messages, running = false, cwd = '', todos = '' }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const pinnedRef = useRef(true);

  const isPinned = (el: HTMLDivElement) => el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    pinnedRef.current = isPinned(el);
    setPinned(pinnedRef.current); // same value → Preact bails out, no re-render
  };

  const jumpToLatest = () => {
    const el = ref.current;
    if (!el) return;
    pinnedRef.current = true;
    setPinned(true);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, running]);

  const groups = groupRuns(buildBlocks(messages));
  return (
    <div class="relative flex-1 flex flex-col min-h-0">
      <div ref={ref} class="flex-1 overflow-y-auto" onScroll={onScroll}>
        <div class="max-w-3xl mx-auto w-full px-3 flex flex-col gap-3">
          {groups.map((g, i) => g.blocks
            ? <div key={i} class="flex flex-col">{runRows(g.blocks, cwd)}</div>
            : <Message key={i} m={g.m} />)}
          <StatusStrip running={running} todos={todos} />
        </div>
      </div>
      {!pinned ? (
        <button class="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 text-xs text-ink bg-panel border border-line rounded-full shadow-lg cursor-pointer hover:border-accent"
                title="scroll to the latest message"
                onClick={jumpToLatest}>↓ latest</button>
      ) : null}
    </div>
  );
};
