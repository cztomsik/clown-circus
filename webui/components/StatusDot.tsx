// Session status dot (header + sidebar); accent pulse = a run in flight. The map lives here so both views can't drift.
const DOT: Record<string, string> = { running: 'bg-accent animate-pulse', idle: 'bg-ok', error: 'bg-err', stopped: 'bg-dim' };
export const StatusDot = ({ status, size = 'w-2 h-2', title = undefined }) => (
  <span title={title} class={`rounded-full flex-none ${DOT[status] ?? 'bg-ok'} ${size}`}></span>
);