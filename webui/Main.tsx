import { extractTodos, sessionTitle, timeAgo } from './util';
import { Messages } from './Message';
import { InputBar } from './InputBar';
import { StatusDot, Kbd } from './primitives';
import { AppIcon } from './icons';
import { api } from './api';
import { useQuery, useFlash } from '@cztomsik/preact-utils';

const ErrorBox = ({ message }) => message
  ? <div class="mx-3 mt-2 p-2 px-2.5 border border-err text-err rounded whitespace-pre-wrap">{message}</div>
  : null;

const Empty = ({ onSelect }) => {
  const { data: cfg } = useQuery(api.config.get, []);
  const { data: sessions = [] } = useQuery(api.sessions.list, []);

  const recent = sessions
    .filter((s) => !s.archived)
    .sort((a, b) => (Date.parse(b.last_activity) || 0) - (Date.parse(a.last_activity) || 0))
    .slice(0, 3);

  return (
      <div class="flex-1 flex flex-col items-center justify-center gap-5 px-6 text-center">
        <div class="flex items-center gap-2.5">
          <AppIcon />
          <span class="text-[1.05rem] font-semibold tracking-[-.01em] text-ink">Clown-Circus</span>
        </div>
        {cfg ? <div class="text-[.72rem] font-mono text-text3 truncate max-w-full">{`home: ${cfg.home}`}</div> : null}
        {recent.length ? (
          <div class="w-full max-w-sm flex flex-col items-stretch">
            <div class="text-[.66rem] font-bold tracking-[.04em] uppercase text-text3 mb-1.5 text-left">recent</div>
            {recent.map((s) => (
              <div key={s.id} class="px-3 py-2 rounded-lg hover:bg-material2 cursor-pointer flex items-center gap-2.5 transition-colors text-left"
                   onClick={() => onSelect(s.id)}>
                <StatusDot status={s.status} />
                <div class="min-w-0">
                  <div class="text-[.84rem] text-ink truncate">{sessionTitle(s)}</div>
                  <div class="text-[.7rem] text-text3 truncate">{s.status} · {timeAgo(s.last_activity)} · {s.message_count} msgs</div>
                </div>
              </div>
            ))}
          </div>
        ) : null}
        <p class="text-xs text-text3 leading-relaxed">
          Select a session, or create one from the sidebar.<br />
          In the composer, <Kbd>/</Kbd> opens the command list.
        </p>
      </div>
  );
};

// Right-hand pane: error banner, the transcript (ending in the StatusStrip) +
// the composer, or a placeholder when nothing is selected (status/actions live in the Header).
export const Main = ({
  view,
  input,
  attachments,
  visionCapable,
  onSelect,
  onKey,
  onSend,
  onStop,
  onAddFiles,
  onRemoveAttachment,
}) => {
  const { flash } = useFlash();

  return (
    <main class="flex-1 flex flex-col min-w-0 bg-content">
      <ErrorBox message={flash ?? view?.last_error} />

      {!view ? (
        <Empty onSelect={onSelect} />
      ) : (
        <>
          {/* keyed by session: remount resets the scroll "pinned" state so a
            switch always lands at the bottom of the new transcript */}
          <Messages
            key={view.id}
            messages={view.messages}
            running={view.status === "running"}
            cwd={view.cwd}
            todos={extractTodos(view.messages)}
          />
          <InputBar
            running={view.status === "running"}
            current={view.id}
            value={input.value}
            onValue={(v) => (input.value = v)}
            onKey={onKey}
            onSend={onSend}
            onStop={onStop}
            attachments={attachments}
            onAddFiles={onAddFiles}
            onRemoveAttachment={onRemoveAttachment}
            visionCapable={visionCapable}
          />
        </>
      )}
    </main>
  );
};
