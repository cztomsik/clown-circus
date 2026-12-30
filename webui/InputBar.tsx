import { useRef, useLayoutEffect, useState, useEffect } from 'preact/hooks';
import { IconBtn, Kbd, MENU_ITEM } from './components';
import { IcSend, IcStop, IcAttach } from './icons';
import { SLASH_COMMANDS } from './util';

const Action = ({ running, canSend, onSend, onStop }) => running
  ? (
    <button class="w-8 h-8 rounded-full grid place-items-center bg-err text-white cursor-pointer hover:brightness-105"
            title="stop the running turn" aria-label="stop" onClick={onStop}>
      <IcStop />
    </button>
  )
  : (
    <button class="w-8 h-8 rounded-full grid place-items-center bg-accent text-white cursor-pointer hover:brightness-105
                   disabled:bg-line disabled:text-dim disabled:cursor-default disabled:hover:brightness-100"
            title="send" aria-label="send" disabled={!canSend} onClick={onSend}>
      <IcSend />
    </button>
  );

export const InputBar = ({ running, current, value, onValue, onKey, onSend, onStop,
                           attachments = [], onAddFiles, onRemoveAttachment, visionCapable }) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragCounter = useRef(0);
  const [dragOver, setDragOver] = useState(false);
  const [palIdx, setPalIdx] = useState(-1);
  const [palDismissed, setPalDismissed] = useState(false);
  useEffect(() => { setPalIdx(-1); setPalDismissed(false); }, [value]);

  useLayoutEffect(() => { ref.current?.focus(); }, [current, value]);

  const extractFiles = (dt: any) => {
    const fromItems = Array.from(dt?.items ?? [])
      .map((it: any) => (it.kind === 'file' ? it.getAsFile() : null))
      .filter(Boolean);
    return fromItems.length ? fromItems : Array.from(dt?.files ?? []);
  };

  const onPaste = (e: ClipboardEvent) => {
    const files = extractFiles(e.clipboardData);
    if (files.length) { e.preventDefault(); onAddFiles(files); }
  };

  const onDragEnter = (e: DragEvent) => { e.preventDefault(); dragCounter.current++; setDragOver(true); };
  const onDragLeave = (e: DragEvent) => { e.preventDefault(); dragCounter.current--; if (dragCounter.current <= 0) { dragCounter.current = 0; setDragOver(false); } };
  const onDragOver = (e: DragEvent) => e.preventDefault();
  const onDrop = (e: DragEvent) => { e.preventDefault(); dragCounter.current = 0; setDragOver(false); const files = extractFiles(e.dataTransfer); if (files.length) onAddFiles(files); };

  const onFileChange = (e) => { onAddFiles(Array.from(e.target.files ?? [])); e.target.value = ''; };

  const canSend = (value?.trim().length > 0 || attachments.length > 0) && !running;

  const slashing = value != null && value.startsWith('/') && !/\s/.test(value);
  const typed = slashing ? value.slice(1).toLowerCase() : '';
  const matches = slashing
    ? SLASH_COMMANDS.filter((c) => c.name.startsWith(typed))
    : [];
  const showPal = matches.length > 0 && !palDismissed;
  const hint = slashing ? SLASH_COMMANDS.find((c) => c.name === typed)?.hint ?? null : null;
  const pick = (name: string) => onValue(`/${name} `);
  const onKeyDown = (e: KeyboardEvent) => {
    if (showPal) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setPalIdx((i) => e.key === 'ArrowDown' ? (i + 1) % matches.length
                                              : (i <= 0 ? matches.length - 1 : i - 1));
        return;
      }
      if ((e.key === 'Tab' || e.key === 'Enter') && palIdx >= 0) {
        e.preventDefault(); pick(matches[palIdx].name); return;
      }
      if (e.key === 'Escape') { setPalDismissed(true); return; }
    }
    onKey(e);
  };

  return (
    <div class="px-3 py-2.5"
         {...(visionCapable ? { onDragEnter, onDragLeave, onDragOver, onDrop } : {})}>
      <div class="relative mx-auto max-w-3xl">
        {showPal ? (
          <div class="menu-card absolute bottom-full inset-x-0 z-40 mb-2 rounded-xl border border-line p-1 shadow-2xl">
            {matches.map((c, i) => (
              <button key={c.name} type="button" title={c.hint}
                      class={`${MENU_ITEM} text-ink ${i === palIdx ? 'bg-material2' : 'hover:bg-material2'}`}
                      onMouseEnter={() => setPalIdx(i)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(c.name)}>
                <span class="flex-none">/{c.name}</span>
                <span class="truncate text-[.76rem] text-text3">{c.hint}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div class={`border rounded-[15px] bg-field overflow-hidden
                    focus-within:border-accent focus-within:ring-[3px] focus-within:ring-accent/20
                    ${dragOver ? 'border-accent' : 'border-line'}`}>
          {attachments.length ? (
            <div class="flex flex-wrap gap-1.5 p-2.5 pb-0">
              {attachments.map((a) => (
                <div key={a.id} class="relative group w-16 h-16 border border-line rounded overflow-hidden">
                  <img src={a.dataUrl} alt={a.name} class="w-full h-full object-cover" />
                  <button class="absolute top-0.5 right-0.5 w-6 h-6 flex items-center justify-center bg-black/60 text-white text-xs rounded-full cursor-pointer md:opacity-0 md:group-hover:opacity-100"
                          onClick={() => onRemoveAttachment(a.id)}>×</button>
                </div>
              ))}
            </div>
          ) : null}
          <textarea ref={ref} value={value}
                    onInput={(e: any) => onValue(e.target.value)} onKeyDown={onKeyDown}
                    onPaste={visionCapable ? onPaste : undefined}
                    placeholder="Message…  ( / for commands )"
                    class={`w-full block [field-sizing:content] min-h-[52px] max-h-[33dvh] resize-none overflow-y-auto
                            bg-transparent text-ink py-3 px-3.5 leading-[1.5] placeholder:text-dim focus:outline-none
                            ${running ? 'opacity-50' : ''}`}></textarea>
          <div class="flex items-center gap-1.5 px-2 pt-1 pb-2">
            {visionCapable ? (<>
              <input ref={fileRef} type="file" accept="image/*" multiple class="sr-only" onChange={onFileChange} />
              <IconBtn title="attach image" aria-label="attach image"
                       onClick={() => fileRef.current?.click()}>
                <IcAttach />
              </IconBtn>
            </>) : null}
            {hint
              ? <span class="flex-1 text-right text-[11px] text-text3 truncate" title={hint}>{hint}</span>
              : <span class="flex-1"></span>}
            <span class="hidden sm:flex items-center gap-1.5 text-[11px] text-dim select-none">
              <Kbd>↵</Kbd> send <Kbd>⇧↵</Kbd> newline
            </span>
            <Action running={running} canSend={canSend} onSend={onSend} onStop={onStop} />
          </div>
        </div>
      </div>
    </div>
  );
};
