// Thin OpenAI-compatible chat client.
// base_url is joined as `${baseUrl}/v1/...`. Auth via optional Bearer key.
//
// Node's global fetch (undici) bakes in a 300s headers/body timeout that
// cannot be overridden via fetch init options; it would kill slow,
// non-streaming completions with an opaque "fetch failed". We patch the
// built-in global dispatcher instead of driving node:http by hand: only our
// own timeoutMs (-> LlmError 'timeout') or a user stop (-> 'aborted') can end
// a request.

import { providers } from './providers.ts';
import { log, logWarn } from './util.ts';

// Disables undici's 300s headers/body timeouts on the builtin global
// dispatcher, so only our own AbortController (timeout + stop) can end a
// request. The dispatcher is lazily created by the first fetch — `data:`
// URLs materialize it synchronously without touching the network.
let patchedDispatcher = false;
const patchGlobalDispatcher = () => {
  if (patchedDispatcher) return;
  patchedDispatcher = true;
  fetch('data:text/plain,').catch(() => {});
  const d = globalThis[Symbol.for('undici.globalDispatcher.1')];
  const kOptions = d && Object.getOwnPropertySymbols(d).find(
    (s) => d[s] && typeof d[s] === 'object' && 'maxOrigins' in d[s],
  );
  if (!kOptions) {
    logWarn('[llm] could not find the fetch dispatcher options; undici defaults (300s headers/body timeout) remain active');
    return;
  }
  d[kOptions].headersTimeout = 0; // 0 = disabled; applied to clients created afterwards
  d[kOptions].bodyTimeout = 0;
};
patchGlobalDispatcher(); // before the first real fetch

export class LlmError extends Error {
  kind: string; // 'aborted' | 'timeout' | 'unavailable' | 'http'
  constructor(kind: string, message?: string) {
    super(message ?? kind);
    this.kind = kind;
  }
}

const headers = (apiKey) => {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (apiKey) h.authorization = `Bearer ${apiKey}`;
  return h;
};

// The session's model ref `<provider>:<model>` → { provider, model }.
// Splits on the FIRST colon — provider ids can't contain ':', model part may.
// A bad or dangling ref throws a plain Error the run surfaces as last_error.
const resolveRef = (ref) => {
  if (!ref) throw new Error('no model pinned — pick one in the model picker');
  const sep = ref.indexOf(':');
  if (sep < 1 || sep === ref.length - 1)
    throw new Error(`model "${ref}" is not a "<provider>:<model>" reference — pick one in the model picker`);
  const id = ref.slice(0, sep);
  const provider = providers.find(id);
  if (!provider) throw new Error(`model "${ref}" names unknown provider "${id}" — pick a model`);
  return { provider, model: ref.slice(sep + 1) };
};

// One chat completion. Stateless over a provider row — endpoint + key are
// looked up per call, so provider edits take effect on the next request.
// Aborting `signal` raises LlmError('aborted') (a clean stop, not an error).
export const createCompletion = async ({ model, messages, tools, maxCompletionTokens, timeoutMs, signal, reasoningEffort }) => {
  if (signal?.aborted) throw new LlmError('aborted');
  const { provider, model: modelId } = resolveRef(model);
  const ctrl = new AbortController();
  const onStop = () => ctrl.abort('stop');
  signal?.addEventListener('abort', onStop);
  const timer = setTimeout(() => ctrl.abort('timeout'), timeoutMs);

  // Stored messages carry `id` (their rowid — the key the `remove` SSE
  // event filters on); it is not part of the OpenAI message shape, so strip
  // it at this boundary.
  const body: Record<string, any> = {
    model: modelId,
    messages: messages.map(({ id, ...m }) => m),
    max_completion_tokens: maxCompletionTokens,
  };
  if (tools?.length) body.tools = tools;
  body.reasoning_effort = reasoningEffort;

  let res;
  try {
    res = await fetch(`${provider.base_url}/v1/chat/completions`, {
      method: 'POST',
      headers: headers(provider.api_key),
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (err) {
    if (ctrl.signal.aborted) throw new LlmError(ctrl.signal.reason === 'timeout' ? 'timeout' : 'aborted');
    // undici wraps socket errors in a TypeError; surface the real one.
    throw new LlmError('unavailable', err.cause?.message ?? err.message);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onStop);
  }

  if (!res.ok) throw new LlmError('http', `LLM responded ${res.status}: ${(await res.text()).slice(0, 500)}`);

  let data;
  try {
    data = await res.json();
  } catch (err) {
    throw new LlmError('http', `LLM returned invalid JSON: ${err.message}`);
  }
  const choice = data.choices?.[0];
  if (!choice) throw new LlmError('http', 'LLM returned no choices');
  const usage = data.usage ?? {};
  log(`[llm] completion provider=${provider.id} model=${modelId} total_tokens=${usage.total_tokens ?? 'n/a'}`);
  return { message: choice.message, usage };
};

export const listModels = async (provider, timeoutMs = 10000) => {
  const ctrl = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch(`${provider.base_url}/v1/models`, { headers: headers(provider.api_key), signal: ctrl });
    if (!res.ok) throw new LlmError('http', `LLM responded ${res.status}`);
    const data = await res.json();
    return data.data ?? [];
  } catch (err) {
    if (err instanceof LlmError) throw err;
    throw new LlmError('unavailable', err.cause?.message ?? err.message);
  }
};
