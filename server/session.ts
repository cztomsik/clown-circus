import { EventEmitter } from 'node:events';
import { buildSystemPrompt } from './prompt.ts';
import { Loop } from './loop.ts';
import { HttpError } from './errors.ts';
import { db } from './db.ts';

const MAX_EVENTS = 500; // bounded per-session replay ring for SSE `?since`
// trim() replaces tool results longer than this with a marker.
const TOOL_RESULT_KEEP_BYTES = 1024;

const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content))
    return content.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('');
  return '';
};

// Index of the (N+1)-th assistant message — the exclusive boundary of the first
// N turns (an assistant message + the tool results it triggers), or
// messages.length when there are fewer. Keying on assistant keeps the cut on a
// turn seam so a trimmed turn's tool results are never orphaned.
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
// stored messages, one `messages` row each, rowid as `id`), the in-flight
// `Loop` on `loop` (owns the running guard + abort), and the SSE emitter.
export class Session {
  row: any; // persisted state, in `sessions` row shape (see db.ts)
  messages: any[];
  compacting: boolean;
  destroyed: boolean;
  loop: Loop | null;
  emitter: EventEmitter;
  seq: number;
  events: any[];

  constructor({ row, transcript = [] }) {
    // Callers pass a fresh row (create/_load/fork); the session owns it and
    // mutates it in place.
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
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(0);
    this.seq = 0;
    this.events = [];
  }

  // Single-flight run flag: the in-flight Loop's `running` (no loop → idle).
  get running() {
    return this.loop?.running ?? false;
  }

  // --- Views / persistence --------------------------------------------------

  meta() {
    return { ...this.row, message_count: this.messages.length };
  }

  detail() {
    return { ...this.meta(), messages: this.messages };
  }

  // Upsert the row, bumping last_activity — a persist IS activity. Pass
  // `touch: false` for writes that aren't (e.g. the startup status reload).
  persist(touch = true) {
    if (this.destroyed) return; // a deleted session must not resurrect its row
    if (touch) this.row.last_activity = new Date().toISOString();
    db.upsertSession(this.row);
  }

  // --- Transcript edits (memory + DB + SSE in one place) --------------------

  // Append a message: push, DB row, `message` SSE event, persist. The system
  // prompt is never appended — it is derived and lives only in memory.
  append(msg) {
    if (this.destroyed) return; // a deleted session's wind-down must not (re)insert rows
    const id = db.insertMessage(this.row.id, JSON.stringify(msg));
    msg.id = id; // the rowid is the message's identity (`remove` filters on it)
    this.messages.push(msg);
    this.emit('message', { message: msg });
    this.persist();
  }

  // Strip the trailing assistant/tool run (a run's tail, down to the last
  // user message); the system prompt is never touched.
  popTrailing() {
    let start = this.messages.length;
    while (start > 1 && (this.messages[start - 1].role === 'assistant'
       || this.messages[start - 1].role === 'tool')) start--;
    return this.removeRange(start, this.messages.length);
  }

  truncateTo(i) {
    return this.removeRange(i, this.messages.length);
  }

  // Remove messages[start..end) — memory + DB. `start` is clamped so the system
  // prompt (index 0) is never removed. The single removal path: popTrailing,
  // truncateTo, and clear all delegate here.
  removeRange(start, end) {
    start = Math.max(start, 1);
    const gone = this.messages.splice(start, end - start).map((m) => m.id);
    if (gone.length) db.deleteMessages(gone);
    return gone;
  }

  // Append a deep copy of `msgs` (memory + DB, no events) — a forked transcript
  // must be fully independent of the source's message objects.
  importTranscript(msgs) {
    for (const m of msgs) {
      const copy = JSON.parse(JSON.stringify(m)); // round-trip = deep copy
      delete copy.id;
      copy.id = db.insertMessage(this.row.id, JSON.stringify(copy));
      this.messages.push(copy);
    }
  }

  emitHistory() {
    this.emit('history', { messages: this.messages });
  }

  // Tell the client which messages were deleted (by rowid); a no-op edit emits
  // nothing (the client is already in sync).
  emitRemove(ids) {
    if (ids.length) this.emit('remove', { ids });
  }

  // --- Events (SSE source) --------------------------------------------------

  emit(event, data) {
    this.seq += 1;
    const rec = { seq: this.seq, event, data };
    this.events.push(rec);
    if (this.events.length > MAX_EVENTS) this.events.shift();
    this.emitter.emit('event', rec);
  }

  eventsSince(seq) {
    return this.events.filter((e) => e.seq > seq);
  }

  // --- Lifecycle ------------------------------------------------------------

  assertIdle() {
    if (this.running || this.compacting) throw new HttpError(409, 'session_busy', 'session is busy; stop it first');
  }

  setStatus(status) {
    const changed = this.row.status !== status;
    this.row.status = status;
    // last_error rides along so the client's banner updates on the transition
    // itself, not on a later re-fetch.
    if (changed) this.emit('status', { status, last_error: this.row.last_error });
    this.persist();
  }

  // Clear last_error (it described the removed tail) and settle the status back
  // to idle — unless a stop is in flight, where the loop's wind-down is
  // authoritative.
  settleIdle() {
    this.row.last_error = null;
    if (!this.running) this.setStatus('idle');
  }

  stop() {
    if (!this.running) return;
    this.setStatus('stopped'); // immediate + truthful for the caller
    this.loop.controller.abort('stop');
  }

  destroy() {
    this.destroyed = true; // set before stop(): the wind-down loop must not (re)write
    this.stop();
    if (this.loop) this.loop.running = false; // a running session reads as settled at once
    this.emit('status', { status: 'stopped', last_error: this.row.last_error });
    this.emitter.emit('end');
  }

  // --- Operations -----------------------------------------------------------

  appendUser(text) {
    this.append({ role: 'user', content: text });
  }

  // Append a user message and start the loop (fire-and-forget; 202). Pins
  // model + reasoningEffort for the whole run, persisted as the "last used"
  // pair the UI pre-fills and retry/init/compact reuse. Callers always supply
  // both (HTTP routes 400 otherwise).
  send(text, model, reasoningEffort) {
    this.assertIdle();
    this.row.model = model;
    this.row.reasoning_effort = reasoningEffort;
    this.persist();
    // The first user message titles the session — set here (not appendUser) so
    // compact's prompts can't claim it; image-only sends yield no title.
    if (!this.row.title) this.row.title = makeTitle(text) || null;
    this.appendUser(text);
    void this.run();
  }

  // Drive the loop for the current transcript; the live Loop is held on `loop`
  // for the run's duration (null when idle).
  async run() {
    this.loop = new Loop(this);
    await this.loop.run();
    this.loop = null;
  }

  retry() {
    this.assertIdle();
    this.emitRemove(this.popTrailing());
    this.persist();
    void this.run();
  }

  // Truncate to just before the LAST assistant message, then re-run. Unlike
  // retry() (back to the last user message), this also strips a poisoned
  // mid-turn assistant followed by tool results + a user nudge that
  // popTrailing() can't reach.
  retryTurn() {
    this.assertIdle();
    const i = this.messages.findLastIndex((m) => m.role === 'assistant');
    if (i === -1) throw new HttpError(400, 'bad_request', 'no assistant message to retry');
    this.emitRemove(this.truncateTo(i));
    this.persist();
    void this.run();
  }

  // Roll a mid-turn transcript back to a valid boundary: if the trailing
  // assistant tool_calls aren't all answered (a copy taken while running), strip
  // that message and its partial results — invalid to send to the LLM.
  // Completed transcripts are untouched.
  settle() {
    let i = this.messages.length - 1;
    while (i >= 0 && this.messages[i].role === 'tool') i--;
    const a = this.messages[i];
    if (!a || a.role !== 'assistant' || !a.tool_calls?.length) return [];
    const answered = new Set(this.messages.slice(i + 1).map((m) => m.tool_call_id));
    const partial = a.tool_calls.some((tc) => !answered.has(tc.id));
    return partial ? this.truncateTo(i) : [];
  }

  init() {
    this.send('Could you /init this project?', this.row.model, this.row.reasoning_effort);
  }

  undo() {
    this.stop();
    const ids = this.popTrailing();
    let undone = '';
    const last = this.messages.at(-1);
    if (this.messages.length > 1 && last.role === 'user') {
      undone = textOf(last.content);
      ids.push(...this.removeRange(this.messages.length - 1, this.messages.length));
    }
    this.settleIdle();
    this.emitRemove(ids);
    this.persist();
    return undone;
  }

  // Strip the last tool-calling turn (its assistant tool_calls + the results
  // answering it) WITHOUT re-running — the editing sibling of retryTurn().
  // Repeated calls walk backwards one turn at a time. Same stop/settle rules
  // as undo().
  undoTurn() {
    this.stop();
    const i = this.messages.findLastIndex((m) => m.role === 'assistant' && m.tool_calls?.length);
    if (i === -1) throw new HttpError(400, 'bad_request', 'no tool-calling turn to undo');
    let j = i + 1;
    while (j < this.messages.length && this.messages[j].role === 'tool') j++;
    const ids = this.removeRange(i, j);
    this.settleIdle();
    this.emitRemove(ids);
    this.persist();
  }

  clear() {
    this.stop();
    // Truncate in place (keep array identity) so an in-flight `next()` can't
    // strand a stale append. Re-derives the system prompt, drops the title,
    // and settles (settleIdle).
    this.row.title = null;
    this.removeRange(1, this.messages.length);
    this.messages[0] = { role: 'system', content: buildSystemPrompt(this.row.cwd) };
    this.settleIdle();
    this.emitHistory();
    this.persist();
  }

  // Trim in place, keeping the last `k` turns: in every earlier turn, truncate
  // bulky tool results to a marker and strip the chain-of-thought. Only tool
  // results and CoT go — user text, assistant text, and tool-call invocations
  // are preserved. `k` > the turn count is a no-op, `k` = 0 trims all.
  // Idempotent; like clear/undo, stops a running loop first and settles.
  trim(k) {
    this.stop();
    const n = Math.max(0, countTurns(this.messages) - k); // turns to trim
    const boundary = turnBoundary(this.messages, n);
    let truncatedResults = 0;
    let reasoningRemoved = 0;
    const changed = [];
    for (let i = 0; i < boundary; i++) {
      const m = this.messages[i];
      if (m.role === 'tool') {
        // Image tool results count at serialized size, so a base64 blob gets truncated too.
        const bytes = Buffer.byteLength(
          typeof m.content === 'string' ? m.content : JSON.stringify(m.content), 'utf8');
        if (bytes > TOOL_RESULT_KEEP_BYTES) {
          m.content = `[tool result truncated — was ${bytes} bytes]`;
          truncatedResults += 1;
          changed.push(i);
        }
      } else if (m.role === 'assistant'
                 && ('reasoning_content' in m || 'reasoning' in m)) {
        delete m.reasoning_content;
        delete m.reasoning;
        reasoningRemoved += 1;
        changed.push(i);
      }
    }
    for (const i of changed) db.updateMessage(this.messages[i].id, JSON.stringify(this.messages[i]));
    this.settleIdle();
    this.emitHistory();
    this.persist();
    return { keep: k, trimmed: n, truncatedResults, reasoningRemoved };
  }

  // Flag archived (metadata-only, allowed while running). Archived sessions
  // persist but are hidden from the default `GET /sessions` list.
  setArchived(archived) {
    this.row.archived = !!archived;
    this.persist();
  }

  // Summarize-then-replace compaction. Synchronous so assertIdle() (409)
  // propagates to the HTTP layer.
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
      this.row.title = keep;
      this.appendUser(fmt);
      await this.run();
    } catch (err) {
      this.row.status = 'error';
      this.row.last_error = err?.message ?? String(err);
      this.emit('error', { message: this.row.last_error });
      try { this.persist(); } catch { /* a DB failure at finalize must not reject the run */ }
    } finally {
      this.compacting = false;
    }
  }
}
