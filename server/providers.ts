// id IS the name and the provider part of every `<id>:<model>` ref — immutable, split-safe.
import { db } from './db.ts';
import { HttpError } from './errors.ts';

const mask = (p) => ({
  id: p.id,
  base_url: p.base_url,
  has_key: !!p.api_key,
  created_at: p.created_at,
});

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

const normKey = (v) => {
  if (v == null || v === '') return null;
  if (typeof v !== 'string') throw new HttpError(400, 'bad_request', 'api_key must be a string or null');
  return v.trim() || null;
};

const list = () => db.providerAll().map(mask);

const find = (id: string) => db.providerAll().find((x) => x.id === id) ?? null;

const get = (id: string) => {
  const p = find(id);
  if (!p) throw new HttpError(404, 'not_found', `provider not found: ${id}`);
  return p;
};

const resolveRef = (ref: string) => {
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
  return mask(p);
};

const update = (id: string, body: any = {}) => {
  const p = get(id);
  const next = {
    id: p.id,
    base_url: body.base_url !== undefined ? normUrl(body.base_url) : p.base_url,
    api_key: body.api_key !== undefined ? normKey(body.api_key) : p.api_key,
    created_at: p.created_at,
  };
  db.providerReplace(next);
  return mask(next);
};

const remove = (id: string) => {
  get(id);
  db.providerDelete(id);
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
