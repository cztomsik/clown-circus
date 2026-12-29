import { buildSystemPrompt } from './prompt.ts';
import { Loop } from './loop.ts';
import { HttpError } from './errors.ts';
import type { Dispatcher } from './dispatcher.ts';
import type { Change } from './changes.ts';

// trim() replaces tool results longer than this with a marker.
const TOOL_RESULT_KEEP_BYTES = 1024;

const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content))
    return content.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('');
  return '';
};

// Exclusive boundary of the first N turns: the (N+1)-th assistant message, or
// messages.length when there are fewer — cutting on a turn seam never orphans a trimmed turn's tool results.
const turnBoundary = (messages, n) => {
  let seen = 0;
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role === 'assistant' && ++seen > n) return i;
  }
  return messages.length;
};

// Number of turns = number of assistant messages.
const countTurns = (messages) =>
  messages.reduce((a, m) => a + (m.role === 'assistant' ? 1 : 0), 0);

const TITLE_MAX = 80;
const makeTitle = (content) => {
  const t = textOf(content).replace(/\s+/g, ' ').trim();
  if (!t) return '';
  return t.length > TITLE_MAX ? t.slice(0, TITLE_MAX - 1).trimEnd() + '…' : t;
};

// A session: persisted `row`, the transcript (system prompt in memory at [0] +
// stored messages), the in-flight `Loop` on `loop` (owns the running guard +
// abort), and the Dispatcher — the only path state changes take to the DB
// and to SSE. This class computes changes; it never touches either directly.
export class Session {
  row: any; // persisted state, in `sessions` row shape (see db.ts)
  messages: any[];
  compacting: boolean;
  destroyed: boolean;
  loop: Loop | null;
  dispatcher: Dispatcher;

  constructor({ row, transcript = [], dispatcher }) {
    // Callers pass a fresh row (create/_load/fork); the session owns + mutates it.
    this.row = row;
    this.messages = [
      { role: 'system', content: buildSystemPrompt(this.row.cwd) },
      ...transcript.map((r) => {
        // Rowid is authoritative: re-embed on load (legacy/fork rows may carry a stale id).
        const m = JSON.parse(r.data);
        m.id = r.id;
        return m;
      }),
    ];

    this.compacting = false;
    this.destroyed = false;
    this.loop = null;
    this.dispatcher = dispatcher;
  }

  // Single-flight run flag: the in-flight Loop's `running` (no loop → idle).
  get running() {
    return this.loop?.running ?? false;
  }

  // --- Views ---------------------------------------------------------------

  meta() {
    return { ...this.row, message_count: this.messages.length };
  }

  // The session's SSE source (the dispatcher's hub) — the stream endpoint
  // attaches here; reading it is the one permitted direct touch.
  get hub() {
    return this.dispatcher.hub;
  }

  detail() {
    // Single-threaded, so state + seq is an atomic snapshot; `event_seq` is the
    // position from which the client's live SSE stream begins (it also rides
    // along in create/fork responses, where the client ignores it).
    return { ...this.meta(), messages: this.messages, event_seq: this.hub.seq };
  }

  // --- Dispatch ------------------------------------------------------------

  dispatch(change: Change) {
    this.dispatcher.dispatch(this, change);
  }

  // Insert this session's row (create only). `initialize` because the
  // Session object already exists in memory; this makes it durable.
  initialize() {
    this.dispatch({ kind: 'session.created', quiet: true });
  }

  // Patch the row — the one way row fields change. Emits `status` only when
  // the status actually moves; `touch: false` keeps the stored last_activity.
  patchRow(patch, opts: { touch?: boolean; quiet?: boolean } = {}) {
    this.dispatch({ kind: 'row.patched', patch, ...opts });
  }

  // Append a message: durable + visible before the caller advances.
  append(msg, rowPatch?: any) {
    this.dispatch({ kind: 'message.appended', message: msg, rowPatch });
  }

  // Remove messages[start..end) — the single removal path; `start` is clamped
  // at 1 so the system prompt (index 0) survives. Returns the removed rowids.
  removeRange(start, end, opts: { touch?: boolean; quiet?: boolean } = {}) {
    start = Math.max(start, 1);
    end = Math.min(end, this.messages.length);
    const ids = this.messages.slice(start, end).map((m) => m.id);
    if (ids.length) this.dispatch({ kind: 'messages.removed', start, end, ids, ...opts });
    return ids;
  }

  // Index of the first message of the trailing run (assistant/tool messages
  // back to the last user message); the system prompt (index 0) survives.
  trailingRunStart() {
    let start = this.messages.length;
    while (start > 1 && (this.messages[start - 1].role === 'assistant'
       || this.messages[start - 1].role === 'tool')) start--;
    return start;
  }

  // Strip the trailing run (assistant/tool messages back to the last user message).
  popTrailing() {
    return this.removeRange(this.trailingRunStart(), this.messages.length);
  }

  truncateTo(i) {
    return this.removeRange(i, this.messages.length);
  }

  // Import deep copies of `msgs` (a forked transcript is independent of the
  // source's objects); the row + messages land in one transaction.
  importTranscript(msgs) {
    const copies = msgs.map((m) => {
      const copy = JSON.parse(JSON.stringify(m)); // round-trip = deep copy
      delete copy.id;
      return copy;
    });
    this.dispatch({ kind: 'transcript.imported', messages: copies, quiet: true });
  }

  // --- Lifecycle ------------------------------------------------------------

  assertIdle() {
    if (this.running || this.compacting) throw new HttpError(409, 'session_busy', 'session is busy; stop it first');
  }

  // Clear last_error (it described the removed tail) and settle to idle —
  // unless a stop is in flight, where the loop's wind-down is authoritative.
  settleIdle() {
    this.patchRow({ last_error: null, ...(this.running ? {} : { status: 'idle' }) });
  }

  stop() {
    if (!this.running) return;
    this.patchRow({ status: 'stopped' }); // immediate + truthful for the caller
    this.loop.controller.abort('stop');
  }

  destroy() {
    if (this.loop) this.loop.controller.abort('stop');
    // One change: row deleted (messages cascade), `status: stopped` + `end`
    // published, and the session marked destroyed — a wind-down loop's
    // later dispatches are swallowed by the dispatcher.
    this.dispatch({ kind: 'session.destroyed' });
  }

  // --- Run outcomes (Loop's verbs) ------------------------------------------

  begin() {
    this.patchRow({ last_error: null, status: 'running' });
  }

  finish(status) {
    this.dispatch({ kind: 'run.completed', status, total_tokens: this.row.total_tokens });
  }

  fail(error) {
    this.dispatch({ kind: 'run.failed', error });
  }

  // --- Operations -----------------------------------------------------------

  appendUser(text, rowPatch?: any) {
    this.append({ role: 'user', content: text }, rowPatch);
  }

  // Append a user message and start the loop (fire-and-forget; 202). One
  // dispatch carries the message + the row fields it implies — the title is
  // set here (not appendUser) so compact's prompts can't claim it.
  send(text, model, reasoningEffort) {
    this.assertIdle();
    this.appendUser(text, {
      model,
      reasoning_effort: reasoningEffort,
      ...(this.row.title ? {} : { title: makeTitle(text) || null }),
    });
    void this.run();
  }

  // Drive the loop; the live Loop is held on `loop` for the run's duration (null when idle).
  async run() {
    this.loop = new Loop(this);
    await this.loop.run();
    this.loop = null;
  }

  retry() {
    this.assertIdle();
    this.popTrailing();
    void this.run();
  }

  // Truncate to just before the LAST assistant message, then re-run — unlike
  // retry() (back to the last user message), this also strips a poisoned mid-turn assistant.
  retryTurn() {
    this.assertIdle();
    const i = this.messages.findLastIndex((m) => m.role === 'assistant');
    if (i === -1) throw new HttpError(400, 'bad_request', 'no assistant message to retry');
    this.truncateTo(i);
    void this.run();
  }

  // Roll a mid-turn transcript back to a valid boundary: a trailing assistant
  // message with unanswered tool_calls is stripped with its partial results (a
  // dangling tool_call 400s the LLM). The fix for mid-batch stops, crash restarts, and fork copies. Completed transcripts are untouched.
  settle(opts: { touch?: boolean; quiet?: boolean } = {}) {
    let i = this.messages.length - 1;
    while (i >= 0 && this.messages[i].role === 'tool') i--;
    const a = this.messages[i];
    if (!a || a.role !== 'assistant' || !a.tool_calls?.length) return [];
    const answered = new Set(this.messages.slice(i + 1).map((m) => m.tool_call_id));
    const partial = a.tool_calls.some((tc) => !answered.has(tc.id));
    return partial ? this.removeRange(i, this.messages.length, opts) : [];
  }

  init() {
    this.send('Could you /init this project?', this.row.model, this.row.reasoning_effort);
  }

  undo() {
    this.stop();
    // One removal for the trailing run + the last user message that fed it,
    // so the client gets a single `remove` for the whole undo.
    let start = this.trailingRunStart();
    let undone = '';
    if (start > 1 && this.messages[start - 1].role === 'user') {
      undone = textOf(this.messages[start - 1].content);
      start--;
    }
    this.removeRange(start, this.messages.length);
    this.settleIdle();
    return undone;
  }

  // Strip the last tool-calling turn (assistant tool_calls + its results) WITHOUT
  // re-running — the editing sibling of retryTurn(); repeated calls walk back one turn at a time.
  undoTurn() {
    this.stop();
    const i = this.messages.findLastIndex((m) => m.role === 'assistant' && m.tool_calls?.length);
    if (i === -1) throw new HttpError(400, 'bad_request', 'no tool-calling turn to undo');
    let j = i + 1;
    while (j < this.messages.length && this.messages[j].role === 'tool') j++;
    this.removeRange(i, j);
    this.settleIdle();
  }

  clear() {
    this.stop();
    // Wholesale rewrite in one change: stored messages deleted, system prompt
    // re-derived, title dropped, settled — the client gets `refresh`, not `remove`.
    this.dispatch({
      kind: 'transcript.replaced',
      system: { role: 'system', content: buildSystemPrompt(this.row.cwd) },
      ids: this.messages.slice(1).map((m) => m.id),
      rowPatch: { title: null, last_error: null, ...(this.running ? {} : { status: 'idle' }) },
    });
  }

  // Trim in place, keeping the last `k` turns: earlier turns lose bulky tool
  // results (→ marker) and chain-of-thought; everything else is preserved.
  // `k` > the turn count is a no-op, `k` = 0 trims all. Idempotent; stops + settles like clear/undo.
  trim(k) {
    this.stop();
    const n = Math.max(0, countTurns(this.messages) - k); // turns to trim
    const boundary = turnBoundary(this.messages, n);
    const updates = [];
    let truncatedResults = 0;
    let reasoningRemoved = 0;
    for (let i = 0; i < boundary; i++) {
      const m = this.messages[i];
      if (m.role === 'tool') {
        // Image tool results count at serialized size, so a base64 blob gets truncated too.
        const bytes = Buffer.byteLength(
          typeof m.content === 'string' ? m.content : JSON.stringify(m.content), 'utf8');
        if (bytes > TOOL_RESULT_KEEP_BYTES) {
          updates.push({ id: m.id, message: { ...m, content: `[tool result truncated — was ${bytes} bytes]` } });
          truncatedResults += 1;
        }
      } else if (m.role === 'assistant'
                 && ('reasoning_content' in m || 'reasoning' in m)) {
        const copy = { ...m };
        delete copy.reasoning_content;
        delete copy.reasoning;
        updates.push({ id: m.id, message: copy });
        reasoningRemoved += 1;
      }
    }
    this.dispatch({
      kind: 'transcript.rewritten',
      updates,
      rowPatch: { last_error: null, ...(this.running ? {} : { status: 'idle' }) },
    });
    return { keep: k, trimmed: n, truncatedResults, reasoningRemoved };
  }

  // Flag archived (metadata-only, allowed while running) — `GET /sessions` keeps
  // returning it; hiding it is the UI's grouping decision, filtered client-side.
  setArchived(archived) {
    this.patchRow({ archived: !!archived });
  }

  // Summarize-then-replace compaction; synchronous so assertIdle() (409) propagates to HTTP.
  compact() {
    this.assertIdle();
    this.compacting = true;
    void this.doCompact();
  }

  async doCompact() {
    try {
      this.appendUser(
        'Please provide a concise summary of the conversation so far.\n' +
          'Include:\n' +
          '- Current state of any ongoing tasks\n' +
          '- Key decisions and their rationale\n' +
          '- Important file paths and code snippets\n' +
          '- Anything that is absolutely necessary in order to continue the work\n' +
          'Keep it under 2000 characters. After providing the summary, stop.',
      );
      await this.run();
      const last = this.messages[this.messages.length - 1];
      if (!last || last.role !== 'assistant') return;
      const fmt =
        'The conversation history has been compacted to save context space. Acknowledge this and ask user what they want to do next.\n\n' +
        `<compacted summary>\n${last.content ?? ''}\n</compacted summary>`;
      const keep = this.row.title; // compacting continues the conversation,
      this.clear();                // but clear() drops the title — restore it
      if (keep) this.patchRow({ title: keep });
      this.appendUser(fmt);
      await this.run();
    } catch (err) {
      try { this.fail(err?.message ?? String(err)); } catch { /* a DB failure at finalize must not reject the run */ }
    } finally {
      this.compacting = false;
    }
  }
}
