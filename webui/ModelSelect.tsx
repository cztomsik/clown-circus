import { useEffect, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { Modal, IconBtn, Spinner, MENU_ITEM } from './primitives';
import { api, NO_MODELS } from './api';
import { IcCheck, IcChevron, IcDots, IcEye, IcPencil, IcPlus, IcTrash } from './icons';
import { parseModelRef } from './util';
import { invalidate, useQuery } from '@cztomsik/preact-utils';

// The reasoning-effort levels the backend accepts (passed through unvalidated); [value, label] pairs.
const EFFORTS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'XHigh']];

const FIELD = 'w-full text-ink bg-field border border-line rounded-lg py-1.5 px-2.5 text-[.78rem] focus:outline-none focus:border-accent';
const BTN = 'h-[26px] px-2.5 rounded-md text-[.74rem] font-medium cursor-pointer transition-colors border';
// Mirrors server/providers.ts — id must be path- and split-safe.
const NAME_RE = /^[\w_]+$/;

// A provider row's ⋮ menu. The provider pane scrolls, so the Menu primitive's
// `absolute` popover would clip at the pane's bottom edge — this one portals to
// <body> and positions from the trigger's rect. Escape is capture-phase so
// closing the menu doesn't also close the modal behind it.
const RowMenu = ({ anchor, items, onClose }) => {
  const [pos, setPos] = useState(null);
  useEffect(() => {
    const r = anchor.getBoundingClientRect();
    setPos({ left: Math.max(8, r.right - 190), top: r.bottom + 4 });
  }, []);
  useEffect(() => {
    const onDown = (e) => { if (!e.target.closest?.('[data-row-menu]')) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey, true); };
  }, []);
  if (!pos) return null;
  return createPortal(
    <div data-row-menu class="menu-card fixed z-[70] min-w-[190px] rounded-xl border border-line p-1 shadow-2xl"
         style={{ left: `${pos.left}px`, top: `${pos.top}px` }}>
      {items.map((it) => (
        <button key={it.label} type="button" title={it.title}
                class={`${MENU_ITEM} ${it.danger ? 'text-err hover:bg-err/10' : 'text-ink hover:bg-material2'}`}
                onClick={() => { onClose(); it.run(); }}>
          <span class={`w-[17px] grid place-items-center flex-none ${it.danger ? 'text-err' : 'text-dim'}`}><it.icon /></span>
          {it.label}
        </button>
      ))}
    </div>,
    document.body);
};

// Add/edit-provider form (takes over the right pane). `p` null = create, else
// update (name disabled — it's the id). `onSave` resolves to an error message
// or null; a non-null result stays in the form, null means the parent closed it.
const ProviderForm = ({ p, onSave, onCancel }) => {
  const [name, setName] = useState(p?.id ?? '');
  const [baseUrl, setBaseUrl] = useState(p?.base_url ?? '');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const nameOk = NAME_RE.test(name);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const body = { base_url: baseUrl, ...(key ? { api_key: key } : {}) };
    const msg = await onSave(p ? body : { name, ...body });
    setBusy(false);
    if (msg) setErr(msg);
  };
  return (
    <form class="flex-1 min-h-0 overflow-y-auto px-4 pb-4" onSubmit={submit}>
      <div class="space-y-1.5">
        <input value={name} onInput={(e: any) => setName(e.target.value)} disabled={!!p} required autocomplete="off"
               placeholder="name — letters, digits, underscore" class={`${FIELD} ${p ? 'opacity-50' : ''}`} />
        <div class="text-[.66rem] text-text3">the name is the provider id — immutable once saved</div>
        {!nameOk && name ? <div class="text-[.7rem] text-err">name must be letters, digits, underscores</div> : null}
        <input value={baseUrl} onInput={(e: any) => setBaseUrl(e.target.value)} required autocomplete="off"
               placeholder="base_url (e.g. https://openrouter.ai/api)" class={FIELD} />
        <input type="password" value={key} onInput={(e: any) => setKey(e.target.value)} autocomplete="off"
               placeholder={p?.has_key ? '••••••••  (keep current)' : 'api key (optional)'} class={FIELD} />
        {err ? <div class="text-[.72rem] text-err">{err}</div> : null}
        <div class="flex gap-1.5 pt-1">
          <button type="submit" disabled={busy || !nameOk || !baseUrl} class={`${BTN} grad-accent text-white border-transparent disabled:opacity-50`}>
            {busy ? <span class="inline-flex"><Spinner class="w-3 h-3" /></span> : p ? 'Save' : 'Add provider'}
          </button>
          <button type="button" onClick={onCancel} class={`${BTN} text-dim border-line hover:text-ink`}>Cancel</button>
        </div>
      </div>
    </form>
  );
};

// The two-pane picker: providers (rows + ⋮ menu + inline delete confirm) on
// the left, model list + effort on the right; the add/edit-provider form takes
// over the right pane.
const ModelSelect = ({ value, effort, onChange, onPickEffort }) => {
  const { data: providers = [] } = useQuery(api.providers.list, []);
  const { data: sessions = [] } = useQuery(api.sessions.list, []);

  const [open, setOpen] = useState(false);
  const parts = parseModelRef(value);
  const current = providers.find((p) => p.id === parts?.provider);
  // Which provider the right pane is about — the one its form edits and the one
  // whose models it lists, always the same provider. Set on open / row click /
  // opening the edit form / the delete fallback; committed only on a model pick.
  // A browse pointing at a gone provider is reset where the delete happens, so
  // the list never fetches a dead id.
  const [browse, setBrowse] = useState(null);
  const [filter, setFilter] = useState('');
  const [form, setForm] = useState(null); // { id } — id null = create
  const [confirmFor, setConfirmFor] = useState(null);
  const [menu, setMenu] = useState(null); // { id, el } — the open row menu
  const [notice, setNotice] = useState(null);
  const activeBrowse = browse ?? (current ? parts.provider : providers[0]?.id ?? null);
  // One interned query per provider (a null key is idle — the modal closed):
  // each key owns its own data, so switching providers can never show the
  // previous provider's list. `args` is the fetcher's *parameter tuple* (useQuery
  // spreads it), hence `[key]` — and a bare `null`, not `[null]`, to disable.
  // `loading`, not `fetching`, drives the pane: only a provider's first load
  // blanks it, a refresh keeps the list (and its count) visible. Two things
  // refresh it and neither is a button: a remount (the null key → key of every
  // open/close cycle always refetches) and `invalidate(api.providers)` once a
  // provider edit lands. The only explicit control is the error pane's retry.
  const browseKey = open ? activeBrowse : null;
  const models = useQuery(api.providers.models, browseKey ? [browseKey] : null);
  const { ids, vision } = models.data ?? NO_MODELS;
  const error = models.error ? (models.error as Error).message : null;

  const openModal = () => {
    setBrowse(current ? parts.provider : providers[0]?.id ?? null);
    setFilter('');
    setForm(null);
    setConfirmFor(null);
    setMenu(null);
    setNotice(null);
    setOpen(true);
  };
  const closeModal = () => { setForm(null); setMenu(null); setOpen(false); };
  const shown = ids.filter((m) => m.toLowerCase().includes(filter.toLowerCase()));

  const saveForm = async (body, id) => {
    try {
      if (id) {
        await api.providers.update(id, body);
        setForm(null);
        // A provider edit changes what its model list holds: refetch the
        // provider list and every live models query (this pane's, the
        // header's) — one call, no per-query poking.
        invalidate(api.providers);
      } else {
        await api.providers.create(body);
        setBrowse(body.name); // auto-select the new provider
        setForm(null);
        invalidate(api.providers.list);
      }
      return null;
    } catch (err) { return err.message; }
  };
  const remove = async (id) => {
    try { await api.providers.remove(id); }
    catch (err) { setNotice(err.message); setConfirmFor(null); return; }
    setConfirmFor(null);
    const rest = providers.filter((p) => p.id !== id);
    if (activeBrowse === id) setBrowse(rest.some((p) => p.id === parts?.provider) ? parts.provider : rest[0]?.id ?? null);
    // List only: the deleted provider's models query is dead weight, and its
    // browse fallback above already moved the pane to a live provider.
    invalidate(api.providers.list);
  };
  const deleteWarning = (id) => {
    const n = sessions.filter((s) => parseModelRef(s.model)?.provider === id).length;
    return n ? ` ${n} session${n === 1 ? '' : 's'} point${n === 1 ? 's' : ''} at it — their pinned model stops resolving until re-picked.` : '';
  };

  // Second line of the trigger: the provider (only when it disambiguates) · effort.
  const meta = [providers.length > 1 && current?.id, effort].filter(Boolean).join(' · ');
  // First line of the trigger: the model part of the ref (the whole ref when not well-formed).
  const label = parts ? parts.model : (value || 'pick a model');
  return (
    <>
      <button type="button" onClick={openModal} title="model" aria-label="model"
              class="inline-flex items-center gap-2 h-9 pl-[11px] pr-[8px] rounded-[7px] border border-line bg-field text-left cursor-pointer transition-colors hover:bg-card max-w-[240px]">
        {/* Label + meta collapse to just the chevron below sm, so the header's
            session title gets the room on narrow screens. */}
        <span class="hidden sm:flex flex-col min-w-0">
          <span class="text-[.78rem] leading-tight truncate text-ink">{label}</span>
          {meta ? <span class="text-[.66rem] leading-tight text-text3 truncate">{meta}</span> : null}
        </span>
        <span class="text-text3 flex-none"><IcChevron /></span>
      </button>
      <Modal open={open} onClose={closeModal}
             class="menu-card relative flex w-[min(720px,calc(100vw-2rem))] h-[min(540px,calc(100vh-4rem))] rounded-xl border border-line shadow-2xl overflow-hidden">
        {/* Left pane: provider rows. Selecting browses its models; the ⋮ menu
            acts on it; delete confirms inline (no confirm() dialogs). */}
        <div class="w-[200px] sm:w-[228px] flex-none flex flex-col border-r border-hairline min-h-0">
          <div class="px-3.5 pt-3.5 pb-2 text-[.62rem] font-bold tracking-[.05em] uppercase text-text3">Providers</div>
          <div class="flex-1 min-h-0 overflow-y-auto px-2">
            {providers.map((p) => (
              <div key={p.id} class="mb-0.5">
                <div class={`flex items-center rounded-lg ${p.id === activeBrowse ? 'bg-sel' : 'hover:bg-material2'}`}>
                  <button type="button" title={p.base_url}
                          class="flex-1 min-w-0 flex items-center gap-2 pl-2.5 pr-1 py-2 text-left"
                          onClick={() => { setForm(null); setConfirmFor(null); if (p.id !== activeBrowse) setBrowse(p.id); }}>
                    <span title={p.has_key ? 'api key set' : 'no api key'}
                          class={`w-[6px] h-[6px] rounded-full flex-none ${p.has_key ? 'bg-ok' : 'bg-text3 opacity-50'}`}></span>
                    <span class="text-[.83rem] font-medium text-ink truncate">{p.id}</span>
                  </button>
                  <IconBtn class="w-[26px] h-[26px] mr-1" title="provider actions"
                           onClick={(e: any) => setMenu(menu?.id === p.id ? null : { id: p.id, el: e.currentTarget })}>
                    <IcDots />
                  </IconBtn>
                </div>
                {confirmFor === p.id ? (
                  <div class="mx-0.5 mb-1 rounded-lg border border-err px-2.5 py-2">
                    <div class="text-[.74rem] text-dim mb-2">Delete <span class="text-ink font-semibold">{p.id}</span>?{deleteWarning(p.id)}</div>
                    <div class="flex gap-1.5">
                      <button type="button" onClick={() => remove(p.id)} class={`${BTN} bg-err text-white border-transparent hover:brightness-105`}>Delete</button>
                      <button type="button" onClick={() => setConfirmFor(null)} class={`${BTN} text-dim border-line hover:text-ink`}>Cancel</button>
                    </div>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          {notice ? <div class="px-3 pb-1 text-[.72rem] text-err">{notice}</div> : null}
          <div class="flex-none border-t border-hairline p-2">
            <button type="button" onClick={() => { setForm({ id: null }); setConfirmFor(null); }}
                    class="flex items-center gap-1.5 w-full px-2.5 py-2 rounded-lg text-[.78rem] text-dim cursor-pointer transition-colors hover:bg-material2 hover:text-ink">
              <IcPlus /> add provider
            </button>
          </div>
        </div>
        {/* Right pane: the add/edit form, or models + effort. */}
        <div class="flex-1 min-w-0 flex flex-col min-h-0">
          {form ? (<>
            <div class="px-4 pt-3.5 pb-2 text-[.62rem] font-bold tracking-[.05em] uppercase text-text3">
              {form.id ? `Edit provider — ${form.id}` : 'New provider'}
            </div>
            <ProviderForm p={providers.find((p) => p.id === form.id) ?? null}
                          onSave={(body) => saveForm(body, form.id)} onCancel={() => setForm(null)} />
          </>) : (<>
            <div class="flex items-baseline gap-2 px-3.5 pt-3.5 pb-2">
              <span class="text-[.62rem] font-bold tracking-[.05em] uppercase text-text3">Models</span>
              <span class="text-[.7rem] text-text3 font-mono truncate">{activeBrowse ?? ''}</span>
              {/* the count of the list this pane prints (`shown/total` while
                  filtering) — a live read of the browsed query, never a cache */}
              {ids.length
                ? <span class="ml-auto text-[.7rem] text-text3 tabular-nums">{filter ? `${shown.length}/${ids.length}` : ids.length}</span>
                : null}
            </div>
            <div class="px-3.5 pb-2">
              <input value={filter} onInput={(e: any) => setFilter(e.target.value)}
                     placeholder={`Filter ${activeBrowse ?? ''} models…`} autocomplete="off" class={FIELD} />
            </div>
            <div class="flex-1 min-h-0 overflow-y-auto px-2">
              {models.loading ? <div class="py-3 grid place-items-center"><Spinner /></div>
                : error ? (
                  <div class="py-2 px-2.5 text-[.78rem] text-err">
                    {error}{' '}
                    <button type="button" class="underline cursor-pointer" onClick={models.refetch}>retry</button>
                  </div>
                )
                : shown.length ? shown.map((m) => (
                  <button key={m} type="button" title={m}
                          class="flex items-center gap-[11px] w-full px-2.5 py-[7px] rounded-lg text-[.83rem] text-left cursor-pointer transition-colors hover:bg-material2"
                          onClick={() => { onChange(`${activeBrowse}:${m}`); setOpen(false); }}>
                    <span class="w-[17px] grid place-items-center flex-none text-accent">
                      {activeBrowse === parts?.provider && m === parts?.model ? <IcCheck /> : null}
                    </span>
                    <span class="truncate text-ink">{m}</span>
                    {vision.has(m)
                      ? <span title="accepts image input" class="ml-auto text-text3 flex-none"><IcEye /></span>
                      : null}
                  </button>
                ))
                : <div class="py-2 px-2.5 text-[.78rem] text-text3">{ids.length ? 'no models match the filter' : activeBrowse ? 'no models' : 'no providers — add one to pick a model'}</div>}
            </div>
            <div class="flex-none border-t border-hairline px-3.5 pt-2.5 pb-3">
              <div class="text-[.62rem] font-bold tracking-[.05em] uppercase text-text3 mb-1.5">Reasoning effort</div>
              <div class="grid grid-cols-4 gap-1 p-1 rounded-lg bg-field border border-line">
                {EFFORTS.map(([v, l]) => (
                  <button key={v} type="button" title={`reasoning effort: ${l}`}
                          class={`h-[26px] rounded-md text-[.74rem] font-medium cursor-pointer transition-colors ${effort === v ? 'bg-sel text-ink' : 'text-dim hover:text-ink'}`}
                          onClick={() => onPickEffort(v)}>{l}</button>
                ))}
              </div>
            </div>
          </>)}
        </div>
        {menu ? (
          <RowMenu anchor={menu.el} onClose={() => setMenu(null)} items={[
            // editing browses the provider too, so `saveForm`'s query is this one's
            { label: 'Edit…', icon: IcPencil, run: () => { setBrowse(menu.id); setForm({ id: menu.id }); } },
            { label: 'Delete…', icon: IcTrash, danger: true, run: () => setConfirmFor(menu.id) },
          ]} />
        ) : null}
      </Modal>
    </>
  );
};

export { ModelSelect };