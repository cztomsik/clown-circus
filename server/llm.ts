// Thin OpenAI-compatible chat client: `${base_url}/v1/...`, optional Bearer key.
// Built on node:http(s), not fetch: undici bakes in 300s headers/body timeouts
// that options can't override, and turning them off means patching the global
// dispatcher's internals — fragile across Node upgrades. node:http has no such
// defaults, so only our own timeoutMs (-> LlmError 'timeout') or a user stop
// (-> 'aborted') can end a request, and they apply for the whole response,
// body included.

import http from 'node:http';
import https from 'node:https';
import { providers } from './providers.ts';
import { log } from './util.ts';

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

// One JSON request to a provider endpoint. Resolves with { status, text };
// rejects with LlmError — 'timeout'/'aborted' if the deadline or stop fires
// first (they win over any concurrent socket error), 'unavailable' otherwise.
// `agent: false`: a fresh socket per request, so no pooled connections linger
// between runs or keep the process alive on shutdown.
const llmRequest = (method: string, url: string, { headers = {}, body = undefined, timeoutMs, signal = undefined }: { headers?: Record<string, string>; body?: string; timeoutMs: number; signal?: AbortSignal }) =>
  new Promise<{ status: number; text: string }>((resolve, reject) => {
    let u: URL;
    try {
      u = new URL(url);
    } catch (err) {
      return reject(new LlmError('unavailable', err.message));
    }
    let settled = false;
    let aborted: 'timeout' | 'aborted' | null = null;
    let resStarted = false;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onStop);
      fn();
    };
    // node:http defaults to `Transfer-Encoding: chunked` when no content-length
    // is set — fetch/undici always sent one, and naive provider servers (ds4)
    // can't parse chunked bodies. Set it explicitly.
    const hdrs = body ? { ...headers, 'content-length': Buffer.byteLength(body) } : headers;
    const req = (u.protocol === 'https:' ? https : http).request(u, { method, headers: hdrs, agent: false }, (res) => {
      resStarted = true;
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => settle(() => resolve({ status: res.statusCode!, text: Buffer.concat(chunks).toString('utf8') })));
      res.on('error', () => settle(() => reject(new LlmError(aborted ?? 'unavailable', aborted ?? 'connection dropped mid-response'))));
    });
    const onStop = () => { aborted = 'aborted'; req.destroy(); };
    const onTimeout = () => { aborted = 'timeout'; req.destroy(); };
    const timer = setTimeout(onTimeout, timeoutMs);
    signal?.addEventListener('abort', onStop, { once: true });
    req.on('error', (err) => settle(() => reject(new LlmError(aborted ?? 'unavailable', aborted ?? (resStarted ? 'connection dropped mid-response' : (err?.message ?? String(err)))))));
    // Fallback in case a drop/destroy settles with no 'error' at all.
    req.on('close', () => settle(() => reject(new LlmError(aborted ?? 'unavailable', aborted ?? (resStarted ? 'connection dropped mid-response' : 'connection closed')))));
    if (body) req.write(body);
    req.end();
  });

// The session's model ref `<provider>:<model>` → { provider, model }.
// Splits on the FIRST colon — provider ids can't contain ':', model part may.
// A bad or dangling ref throws a plain Error the run surfaces as last_error.
const resolveRef = (ref: string) => {
  if (!ref) throw new Error('no model pinned — pick one in the model picker');
  const sep = ref.indexOf(':');
  if (sep < 1 || sep === ref.length - 1)
    throw new Error(`model "${ref}" is not a "<provider>:<model>" reference — pick a model`);
  const id = ref.slice(0, sep);
  const provider = providers.find(id);
  if (!provider) throw new Error(`model "${ref}" names unknown provider "${id}" — pick a model`);
  return { provider, model: ref.slice(sep + 1) };
};

// One chat completion. Stateless over a provider row — endpoint + key are
// looked up per call, so provider edits take effect on the next request.
export const createCompletion = async ({ model, messages, tools, maxCompletionTokens, timeoutMs, signal, reasoningEffort }) => {
  if (signal?.aborted) throw new LlmError('aborted');
  const { provider, model: modelId } = resolveRef(model);

  // Strip `id` (the rowid, the `remove` SSE event's filter key) — not part of the OpenAI shape.
  const body: Record<string, any> = {
    model: modelId,
    messages: messages.map(({ id, ...m }) => m),
    max_completion_tokens: maxCompletionTokens,
  };
  if (tools?.length) body.tools = tools;
  body.reasoning_effort = reasoningEffort;

  const res = await llmRequest('POST', `${provider.base_url}/v1/chat/completions`, {
    headers: headers(provider.api_key),
    body: JSON.stringify(body),
    timeoutMs,
    signal,
  });
  if (res.status < 200 || res.status >= 300)
    throw new LlmError('http', `LLM responded ${res.status}: ${res.text.slice(0, 500)}`);

  let data;
  try {
    data = JSON.parse(res.text);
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
  const res = await llmRequest('GET', `${provider.base_url}/v1/models`, {
    headers: headers(provider.api_key),
    timeoutMs,
  });
  if (res.status < 200 || res.status >= 300) throw new LlmError('http', `LLM responded ${res.status}`);
  let data;
  try {
    data = JSON.parse(res.text);
  } catch (err) {
    throw new LlmError('unavailable', `LLM returned invalid JSON: ${err.message}`);
  }
  return data.data ?? [];
};
