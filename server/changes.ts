export type Change = (
  | { kind: 'message.appended'; message: any; rowPatch?: any }
  | { kind: 'messages.removed'; start: number; end: number; ids: number[] }
  | { kind: 'transcript.rewritten'; updates: { id: number; message: any }[]; rowPatch: any }
  | { kind: 'transcript.replaced'; system: any; ids: number[]; rowPatch: any }
  | { kind: 'row.patched'; patch: any }
  | { kind: 'run.completed'; status: string; total_tokens: number }
  | { kind: 'run.failed'; error: string }
  | { kind: 'session.created' }
  | { kind: 'transcript.imported'; messages: any[] }
  | { kind: 'session.destroyed' }
) & { quiet?: boolean; touch?: boolean };

export type CommitResult = { id?: number; ids?: number[]; last_activity?: string };

export const rowPatchOf = (change: Change): any => {
  switch (change.kind) {
    case 'message.appended': return change.rowPatch ?? {};
    case 'row.patched': return change.patch;
    case 'transcript.rewritten':
    case 'transcript.replaced': return change.rowPatch;
    case 'run.completed': return { status: change.status, last_error: null };
    case 'run.failed': return { status: 'error', last_error: change.error };
    case 'messages.removed':
    case 'transcript.imported':
    case 'session.created':
    case 'session.destroyed': return {};
    default: return exhaustive(change);
  }
};

export const exhaustive = (x: never): never => { throw new Error(`unhandled change: ${(x as any).kind}`); };
