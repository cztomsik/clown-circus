import { createCompletion, LlmError } from './llm.ts';
import { tools, toolSchemas } from './tools.ts';
import { config } from './config.ts';
import { logErr } from './util.ts';

// The agent loop. Never throws: it converts all outcomes
// into a terminal status + events. Runs to completion for a single `run()`.
// Each appended message (next/accept) is persisted + emitted as a granular
// `message` event the moment it exists, so the DB and the stream are current
// before the loop advances to the next turn.
export class Loop {
  session;
  running; // single-flight flag: true from construction (Session.run drives a
           // new Loop immediately, begin() is run()'s first statement) until
           // end() clears it
  controller; // the run's AbortController — stop() aborts it, llm/tools read its signal

  constructor(session) {
    this.session = session;
    this.running = true;
    this.controller = new AbortController();
  }

  get signal() {
    return this.controller.signal;
  }

  begin() {
    this.session.row.last_error = null;
    this.session.setStatus('running');
  }

  async run() {
    const session = this.session;
    let status = 'idle';
    let error = null;

    try {
      this.begin();
      for (;;) {
        this.assertNotStopped();
        const toolCalls = await this.next(); // one LLM turn; appends the assistant msg
        if (!toolCalls) break; // final turn: no tool batch
        this.assertNotStopped();
        for (const tc of toolCalls) {
          this.assertNotStopped();
          await this.accept(tc); // execute tool, append tool-result msg
        }
      }
    } catch (err) {
      if (err instanceof LlmError && err.kind === 'aborted') {
        status = 'stopped'; // a stop anywhere in the run is a clean stop
      } else {
        status = 'error';
        error = err?.message ?? String(err);
        session.emit('error', { message: error });
      }
    }

    // A stop can land mid-tool-batch: the in-flight tool's result was appended
    // but the rest of the batch is unanswered, leaving a dangling tool_call that
    // is invalid to send back. Roll the tail to a valid boundary and resync the
    // client with a `remove` for the rolled-back tail (a granular `message`
    // event already went out for the partial result).
    // Finalizing (settle/end -> persist, emit) can hit a DB error; the run is
    // fire-and-forget, so a throw here would be an unhandled rejection that
    // crashes the process. end() set running=false before persist, so the
    // session stays reusable even if the final write fails.
    try {
      if (status === 'stopped') session.emitRemove(session.settle());
      this.end(status, error);
      if (status !== 'error') session.emit('done', { total_tokens: session.row.total_tokens });
    } catch (err) {
      logErr(`[loop] session=${session.row.id} failed to finalize run:`, err);
    }
  }

  end(status, error) {
    this.running = false;
    if (error !== undefined) this.session.row.last_error = error;
    this.session.setStatus(status);
  }

  // Assert the run hasn't been stopped; if it has, hand off to the
  // LlmError('aborted') funnel in run() — the same path next() uses when a
  // stop lands mid-fetch — instead of special-casing the status.
  assertNotStopped() {
    if (this.signal.aborted) throw new LlmError('aborted');
  }

  async next() {
    const session = this.session;
    const messages = session.messages;
    let attempts = 2; // initial attempt + 1 auto-retry
    while (attempts-- > 0) {
      const { message, usage } = await createCompletion({
        model: session.row.model,
        messages,
        tools: toolSchemas,
        maxCompletionTokens: 32 * 1024,
        timeoutMs: config.timeoutMs,
        signal: this.signal,
        reasoningEffort: session.row.reasoning_effort,
      });
      // A stop issued while this LLM call was in flight aborts the shared
      // signal only after the response has already been received. Drop the
      // late turn instead of appending it: it would leave dangling tool_calls
      // and (worse) race a concurrent clear/undo that already rewrote the
      // transcript. Treated as a clean stop, exactly like an aborted fetch.
      // Checked before the token update so a dropped turn doesn't also clobber
      // total_tokens.
      this.assertNotStopped();
      if (usage.total_tokens) session.row.total_tokens = usage.total_tokens;
      const empty = (message.content == null || message.content === '') && !message.tool_calls?.length;
      // A truncated completion can yield tool_calls whose `arguments` is not
      // valid JSON (the string cut off mid-value). Persisting that message
      // would poison the transcript: the provider 400s on it in every
      // subsequent request. Treat it like an empty choice — retry, and if it
      // persists fall through to the "no usable completion" error below.
      const corrupt = (message.tool_calls ?? []).some((tc) => {
        const args = tc.function?.arguments;
        if (!args) return false; // absent/empty = no params, fine
        try { JSON.parse(args); return false; } catch { return true; }
      });
      if (empty || corrupt) continue;
      session.append(message);
      return message.tool_calls ?? null;
    }
    throw new Error('LLM returned no usable completion');
  }

  async accept(tc) {
    const session = this.session;
    const t = tools.get(tc.function.name);
    let content;
    if (!t) {
      content = `Unknown tool: ${tc.function.name}`;
    } else {
      try {
        const args = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
        const result = await t.run(this.toolContext(), args);
        // A tool may return plain content (string, or a structured value we
        // serialize to JSON) or an OpenAI content-part array (e.g. read_file
        // on an image returns a text + image_url part the model can see).
        content = Array.isArray(result) ? result
          : typeof result === 'string' ? result
          : JSON.stringify(result, null, 2);
      } catch (err) {
        content = `Error: ${err?.message ?? err}`;
      }
    }
    // A stop can land mid-tool; appending now would orphan this result (a
    // `tool` msg whose tool_call_id references no assistant msg → LLM 400s).
    // Skip it — the unanswered tool_call is a partial batch settle() rolls back.
    if (this.signal.aborted || session.destroyed) return;
    session.append({ role: 'tool', content, tool_call_id: tc.id });
  }

  toolContext() {
    const session = this.session;
    return {
      cwd: session.row.cwd,
      signal: this.signal,
      timeoutMs: config.timeoutMs,
      emit: (e, d) => session.emit(e, d),
    };
  }
}
