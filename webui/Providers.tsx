import { useState } from 'preact/hooks';
import { Modal, IconBtn, Spinner } from './primitives';
import { api } from './api';
import { parseModelRef } from './util';
import { IcBolt, IcPencil, IcTrash } from './icons';

// Provider modal (header plug): add/edit/delete/test the LLM endpoints.
// Name = id (immutable, it's in model refs); `api_key` is sent only when a
// new one is typed (write-only). Mutations call `onChanged` to refetch.
const FIELD = 'w-full text-ink bg-field border border-line rounded-lg py-1.5 px-2.5 text-[.78rem] focus:outline-none focus:border-accent';
const BTN = 'h-[26px] px-2.5 rounded-md text-[.74rem] font-medium cursor-pointer transition-colors border';
// Mirrors server/providers.ts — id must be path- and split-safe.
const NAME_RE = /^[\w_]+$/;

// Add/edit form: `p` null = create, else update (name disabled — it's the id).
const ProviderForm = ({ p = null, busy, onSave, onCancel }) => {
  const [name, setName] = useState(p?.id ?? '');
  const [baseUrl, setBaseUrl] = useState(p?.base_url ?? '');
  const [key, setKey] = useState('');
  const nameOk = NAME_RE.test(name);
  const submit = (e) => {
    e.preventDefault();
    const body = { base_url: baseUrl, ...(key ? { api_key: key } : {}) };
    onSave(p ? body : { name, ...body });
  };
  return (
    <form class="space-y-1.5 px-2.5 py-2 rounded-lg border border-line" onSubmit={submit}>
      <input value={name} onInput={(e: any) => setName(e.target.value)}
             placeholder={p ? '' : 'name (letters, digits, underscore — it is the id)'}
             disabled={!!p} title={p ? 'the name is the provider id — immutable' : ''}
             required autocomplete="off" class={p ? `${FIELD} opacity-50` : FIELD} />
      {!p && name && !nameOk ? <div class="text-[.7rem] text-err">name must be letters, digits, underscores</div> : null}
      <input value={baseUrl} onInput={(e: any) => setBaseUrl(e.target.value)} placeholder="base_url (e.g. https://openrouter.ai/api)" required autocomplete="off" class={FIELD} />
      <input type="password" value={key} onInput={(e: any) => setKey(e.target.value)}
             placeholder={p?.has_key ? '••••••••  (keep current)' : 'api key (optional)'} autocomplete="off" class={FIELD} />
      <div class="flex gap-1.5 pt-0.5">
        <button type="submit" disabled={busy || (!p && !nameOk)} class={`${BTN} grad-accent text-white border-transparent disabled:opacity-50`}>
          {busy ? <span class="inline-flex"><Spinner cls="w-3 h-3" /></span> : p ? 'Save' : 'Add provider'}
        </button>
        <button type="button" onClick={onCancel} class={`${BTN} text-dim border-line hover:text-ink`}>Cancel</button>
      </div>
    </form>
  );
};

// One provider, or the unsaved create slot (`p` null): owns its own
// editing/busy/result — no id-matching from the parent.
const ProviderCard = ({ p, sessions, onChanged, onAdded = null }) => {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { text, err } of the last action
  const isForm = !p || editing;

  const run = async (fn, onOk) => {
    setBusy(true);
    setResult(null);
    try { onOk(await fn()); }
    catch (err) { setResult({ text: err.message, err: true }); }
    finally { setBusy(false); }
  };
  const done = () => { p ? setEditing(false) : onAdded?.(); onChanged(); };
  const save = (body) => run(() => (p ? api.providers.update(p.id, body) : api.providers.create(body)), done);
  const test = () => run(async () => `reachable — ${(await api.providers.models(p.id) ?? []).length} models`, (t) => setResult({ text: t }));
  const remove = () => {
    // Sessions whose pinned model ref names this provider.
    const n = sessions.filter((s) => parseModelRef(s.model)?.provider === p.id).length;
    const warn = n
      ? `${n} session${n === 1 ? '' : 's'} point${n === 1 ? 's' : ''} at it — their pinned model stops resolving until you re-pick it.`
      : '';
    if (!confirm(`delete provider ${p.id}?${warn ? ` ${warn}` : ''}`)) return;
    run(() => api.providers.remove(p.id), () => onChanged());
  };

  return isForm ? (
    <div class="mb-1.5">
      <ProviderForm p={p} busy={busy} onSave={save}
                    onCancel={() => (p ? setEditing(false) : onAdded?.())} />
      {result ? <div class={`text-[.72rem] mt-1 ${result.err ? 'text-err' : 'text-ok'}`}>{result.text}</div> : null}
    </div>
  ) : (
    <div class="mb-1.5 rounded-lg border border-line px-2.5 py-2">
      <div class="flex items-center gap-1.5">
        <span class="text-[.83rem] font-medium text-ink truncate">{p.id}</span>
        <div class="flex-1"></div>
        <IconBtn cls="w-[26px] h-[26px]" title="test — fetch the model list" onClick={test}>
          {busy ? <Spinner cls="w-3 h-3" /> : <IcBolt />}
        </IconBtn>
        <IconBtn cls="w-[26px] h-[26px]" title="edit name / url / key"
                 onClick={() => { setEditing(true); setResult(null); }}><IcPencil /></IconBtn>
        <IconBtn cls="w-[26px] h-[26px] hover:text-err" title="delete (sessions' model refs pointing at it stop resolving)"
                 onClick={remove}><IcTrash /></IconBtn>
      </div>
      <div class="text-[.68rem] text-text3 truncate font-mono mt-0.5" title={p.base_url}>{p.base_url}</div>
      <div class="text-[.66rem] text-text3 mt-0.5">{p.has_key ? 'api key set' : 'no api key'}</div>
      {result ? <div class={`text-[.72rem] mt-1 ${result.err ? 'text-err' : 'text-ok'}`}>{result.text}</div> : null}
    </div>
  );
};

const Providers = ({ open, onClose, providers, sessions, onChanged }) => {
  const [adding, setAdding] = useState(false);
  return (
    <Modal open={open} onClose={() => { setAdding(false); onClose(); }} title="LLM providers">
      <div class="px-2 pb-1">
        {providers.map((p) => <ProviderCard key={p.id} p={p} sessions={sessions} onChanged={onChanged} />)}
        {adding ? (
          <ProviderCard key="new" p={null} sessions={sessions} onChanged={onChanged} onAdded={() => setAdding(false)} />
        ) : (
          <button type="button" onClick={() => setAdding(true)}
                  class="flex items-center gap-1.5 w-full px-2.5 py-2 rounded-lg text-[.78rem] text-dim cursor-pointer transition-colors hover:bg-material2 hover:text-ink">
            + add provider
          </button>
        )}
      </div>
    </Modal>
  );
};

export { Providers };
