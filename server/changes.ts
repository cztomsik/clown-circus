// Domain changes: the only way Session state moves. A change describes a
// state transition, never a side effect — the Dispatcher commits it to the
// DB (store), applies it in memory, then publishes it (hub). Every change
// may carry `quiet` (skip publishing — create/fork/startup load) and
// `touch: false` (keep the stored last_activity); the fields are only
// meaningful for some kinds.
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

// What the store returns after committing a change — the rowids + activity it
// actually wrote, so apply mirrors exactly that (never invents it in memory):
// `id` for message.appended, `ids` for transcript.imported, `last_activity`
// for every upserting kind (session.destroyed writes neither).
export type CommitResult = { id?: number; ids?: number[]; last_activity?: string };
