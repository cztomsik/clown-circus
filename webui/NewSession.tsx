import { useEffect, useRef, useState } from 'preact/hooks';
import { Modal, PrimaryBtn, Spinner } from './primitives';
import { IcPlus } from './icons';

// New-session modal — opened from the sidebar header's `+`. Owns only the form
// (cwd input + Create); the create flow itself lives in app.tsx's `onNew`
// (model/effort come from the header picker, not here). Closes only on
// success — a failure (flash, folder-confirm cancel, no models) keeps it open
// so the typed cwd survives.
const NewSession = ({ open, onClose, cwd, setCwd, onNew }) => {
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  // Chrome ignores `autofocus` on dynamically inserted nodes — focus on open.
  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);
  const submit = async (e) => {
    e.preventDefault();
    const c = cwd.trim();
    if (!c || busy) return;
    setBusy(true);
    try { if (await onNew(c)) onClose(); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="New session">
      <form class="px-4 pb-4 flex flex-col gap-2.5" onSubmit={submit}>
        <input ref={inputRef} value={cwd} onInput={(e: any) => setCwd(e.target.value)}
               placeholder="/path/to/cwd" required autocomplete="off"
               class="text-ink bg-field border border-line rounded-lg py-2 px-3 text-[.82rem] focus:outline-none focus:border-accent" />
        <PrimaryBtn type="submit" class={busy ? 'opacity-60' : ''} disabled={busy}>
          {busy ? <Spinner class="w-3.5 h-3.5" /> : <IcPlus />}
          Create
        </PrimaryBtn>
      </form>
    </Modal>
  );
};

export { NewSession };