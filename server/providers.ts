// LLM providers: named OpenAI-compatible endpoints (llama.cpp, vLLM,
// OpenRouter, …) stored in the `providers` table. The id IS the provider's
// name (^[A-Za-z0-9_]+$) and is immutable — sessions pin a model ref
// `<id>:<model>` (one string naming both the endpoint and the model) that
// llm.ts resolves into a provider row only right before each request, so
// there is no per-session provider column to keep in sync.
//
// API keys are write-only: `mask` strips `api_key` from every response, so
// the key never leaves the server (clients see `has_key` instead).

import { db } from './db.ts';
import { HttpError } from './errors.ts';
import { log } from './util.ts';

// A provider row as the API returns it: no `api_key`, only `has_key`.
const mask = (p) => ({
  id: p.id,
  base_url: p.base_url,
  has_key: !!p.api_key,
  created_at: p.created_at,
});

// The id IS the name: letters/digits/underscore only. It becomes the
// provider part of the model refs sessions pin, so it must stay path- and
// split-safe (no ':', no '/', no spaces).
const NAME_RE = /^[A-Za-z0-9_]+$/;
const normName = (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!NAME_RE.test(s)) throw new HttpError(400, 'bad_request', 'name must be letters, digits, underscores');
  return s;
};

const normUrl = (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw new HttpError(400, 'bad_request', 'base_url is required');
  return s.replace(/\/+$/, '');
};

// A string sets the key; null/'' clears it. (Absent = keep — handled by
// callers, which only pass through fields present in the request body.)
const normKey = (v) => {
  if (v == null || v === '') return null;
  if (typeof v !== 'string') throw new HttpError(400, 'bad_request', 'api_key must be a string or null');
  return v.trim() || null;
};

const list = () => db.providerAll().map(mask);

// Raw row (with `api_key`) or null — no throw.
const find = (id) => db.providerAll().find((x) => x.id === id) ?? null;

// Raw row (with `api_key` — for the LLM client), 404 when unknown.
const get = (id) => {
  const p = find(id);
  if (!p) throw new HttpError(404, 'not_found', `provider not found: ${id}`);
  return p;
};

// A model ref `<provider>:<model>`: well-formed (400) and the provider part
// must name a stored provider (404). The routes use it to validate a ref
// before pinning it on a session; llm.ts resolves refs the same way at
// request time (with friendlier errors for runs).
const resolveRef = (ref) => {
  const s = String(ref ?? '');
  const sep = s.indexOf(':');
  if (sep < 1 || sep === s.length - 1)
    throw new HttpError(400, 'bad_request', `model must be a "<provider>:<model>" reference (got "${s}")`);
  get(s.slice(0, sep));
};

const create = (body: any = {}) => {
  const id = normName(body.name);
  if (find(id)) throw new HttpError(400, 'bad_request', `provider already exists: ${id}`);
  const p = {
    id,
    base_url: normUrl(body.base_url),
    api_key: normKey(body.api_key),
    created_at: new Date().toISOString(),
  };
  db.providerReplace(p);
  log(`[providers] created ${p.id} -> ${p.base_url}`);
  return mask(p);
};

// Partial update: only fields present in the body change (api_key: null
// clears the key). The id IS the name, so it is immutable — renaming a
// provider would rewrite every session's model ref.
const update = (id: string, body: any = {}) => {
  const p = get(id);
  const next = {
    id: p.id,
    base_url: body.base_url !== undefined ? normUrl(body.base_url) : p.base_url,
    api_key: body.api_key !== undefined ? normKey(body.api_key) : p.api_key,
    created_at: p.created_at,
  };
  db.providerReplace(next);
  log(`[providers] updated ${next.id}`);
  return mask(next);
};

// A plain delete: sessions keep their model refs, which simply stop
// resolving — the web UI shows the gone provider as a distinct state and a
// run on such a session errors until the user picks a model again.
const remove = (id) => {
  get(id);
  db.providerDelete(id);
  log(`[providers] deleted ${id}`);
};

export const providers = {
  list,
  find,
  get,
  resolveRef,
  create,
  update,
  remove,
};
