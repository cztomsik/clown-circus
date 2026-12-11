import { useState } from 'preact/hooks';
import { Modal, Spinner } from './primitives';
import { IcCheck, IcChevron, IcEye } from './icons';
import { parseModelRef } from './util';
import { useModelsFor } from './hooks';

// The reasoning-effort levels the backend accepts in the chat body (the
// server passes the value through unvalidated); [value, label] pairs.
const EFFORTS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'XHigh']];

const ModelSelect = ({ providers, modelRef, effort, onPick, onPickEffort }) => {
  const [open, setOpen] = useState(false);
  const parts = parseModelRef(modelRef);
  // Which provider's models the list shows while the modal is open (starts at
  // the ref's provider when it is a known one, else the first; committed only
  // on a model pick).
  const [browse, setBrowse] = useState(null);
  const [filter, setFilter] = useState('');
  const { ids, vision, loading, error, reload } = useModelsFor(open ? browse : null);
  const current = providers.find((p) => p.id === parts?.provider);

  const openModal = () => {
    setBrowse(current ? parts.provider : providers[0]?.id ?? null);
    setFilter('');
    setOpen(true);
  };
  const shown = ids.filter((m) => m.toLowerCase().includes(filter.toLowerCase()));
  // Second line of the trigger: the provider (only when it disambiguates) · effort.
  const meta = [providers.length > 1 && current?.id, effort].filter(Boolean).join(' · ');
  // First line of the trigger: the model part of the ref (the whole ref when
  // it is not well-formed).
  const label = parts ? parts.model : (modelRef || 'pick a model');
  return (
    <>
      <button type="button" onClick={openModal}
              class="inline-flex items-center gap-2 h-9 pl-[11px] pr-[8px] rounded-[7px] border border-line bg-field text-left cursor-pointer transition-colors hover:bg-card max-w-[240px]">
        <span class="flex flex-col min-w-0">
          <span class="text-[.78rem] leading-tight truncate text-ink">{label}</span>
          {meta ? <span class="text-[.66rem] leading-tight text-text3 truncate">{meta}</span> : null}
        </span>
        <span class="text-text3 flex-none"><IcChevron /></span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Model">
        {providers.length > 1 ? (
          <div class="flex flex-wrap gap-1 px-2 pt-1 pb-2">
            {providers.map((p) => (
              <button key={p.id} type="button" title={p.base_url}
                      class={`h-[24px] px-2.5 rounded-md text-[.72rem] font-medium cursor-pointer transition-colors border ${p.id === browse ? 'bg-sel text-ink border-transparent' : 'text-dim border-line hover:text-ink'}`}
                      onClick={() => setBrowse(p.id)}>
                {p.id}
              </button>
            ))}
          </div>
        ) : null}
        <div class="px-2 pb-2">
          <input value={filter} onInput={(e: any) => setFilter(e.target.value)} placeholder="filter models…"
                 autocomplete="off"
                 class="w-full text-ink bg-field border border-line rounded-lg py-1.5 px-2.5 text-[.78rem] focus:outline-none focus:border-accent" />
        </div>
        <div class="px-2 pb-2 max-h-[min(45vh,300px)] overflow-y-auto">
          {loading ? <div class="py-3 grid place-items-center"><Spinner /></div>
            : error ? (
              <div class="py-2 px-2.5 text-[.78rem] text-err">
                {error}{' '}
                <button type="button" class="underline cursor-pointer" onClick={reload}>retry</button>
              </div>
            )
            : shown.length ? shown.map((m) => (
              <button key={m} type="button" title={m}
                      class="flex items-center gap-[11px] w-full px-2.5 py-[7px] rounded-lg text-[.83rem] text-left cursor-pointer transition-colors hover:bg-material2"
                      onClick={() => { onPick(`${browse}:${m}`); setOpen(false); }}>
                <span class="w-[17px] grid place-items-center flex-none text-accent">
                  {browse === parts?.provider && m === parts?.model ? <IcCheck /> : null}
                </span>
                <span class="truncate text-ink">{m}</span>
                {vision.has(m)
                  ? <span title="accepts image input" class="text-text3 flex-none"><IcEye /></span>
                  : null}
              </button>
            ))
            : <div class="py-2 px-2.5 text-[.78rem] text-text3">{ids.length ? 'no models match the filter' : 'no models'}</div>}
        </div>
        <div class="px-4 pt-1.5 pb-4">
          <div class="text-[.62rem] font-bold tracking-[.05em] uppercase text-text3 mb-1.5">Reasoning effort</div>
          <div class="grid grid-cols-4 gap-1 p-1 rounded-lg bg-field border border-line">
            {EFFORTS.map(([v, label]) => (
              <button key={v} type="button" title={`reasoning effort: ${label}`}
                      class={`h-[26px] rounded-md text-[.74rem] font-medium cursor-pointer transition-colors ${effort === v ? 'bg-sel text-ink' : 'text-dim hover:text-ink'}`}
                      onClick={() => onPickEffort(v)}>{label}</button>
            ))}
          </div>
        </div>
      </Modal>
    </>
  );
};

export { ModelSelect };
