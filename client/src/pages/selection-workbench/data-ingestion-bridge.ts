// Pure external state store for the data-ingestion steps.
// Holds only non-sensitive branch/phase text; no credentials or metadata.
export type IngestionBranch = 'collect' | 'csv';
export type IngestionPhase =
  | 'idle'
  | 'working'
  | 'received'
  | 'awaiting-confirmation'
  | 'loaded'
  | 'failed'
  | 'cancelled';

export interface DataIngestionSnapshot {
  revision: number;
  branch: IngestionBranch;
  phase: IngestionPhase;
  message: string;
}

export const INGESTION_BRANCHES: readonly IngestionBranch[] = ['collect', 'csv'];
export const INGESTION_PHASES: readonly IngestionPhase[] = [
  'idle',
  'working',
  'received',
  'awaiting-confirmation',
  'loaded',
  'failed',
  'cancelled',
];

let snapshot: DataIngestionSnapshot = {
  revision: 0,
  branch: 'collect',
  phase: 'idle',
  message: '',
};
const listeners = new Set<() => void>();

/** Invalid branch/phase values are ignored; identical states do not bump. */
export function publishDataIngestion(input: {
  branch: IngestionBranch;
  phase: IngestionPhase;
  message?: string;
}): void {
  const branch = input?.branch,
    phase = input?.phase;
  if (!INGESTION_BRANCHES.includes(branch) || !INGESTION_PHASES.includes(phase))
    return;
  const message = typeof input.message === 'string' ? input.message.trim() : '';
  if (
    snapshot.branch === branch &&
    snapshot.phase === phase &&
    snapshot.message === message
  )
    return;
  snapshot = { revision: snapshot.revision + 1, branch, phase, message };
  for (const listener of [...listeners]) listener();
}

export const dataIngestionBridge = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: (): DataIngestionSnapshot => snapshot,
};
