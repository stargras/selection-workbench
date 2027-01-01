/**
 * Independent AI workflow lifecycle: no React, DOM, storage, app or network
 * imports.
 *
 * Rules kept here:
 * - the only batch key is the real import revision (snapshot.dataImportRevision);
 * - syncing a batch never starts an analysis; only explicit queries can run;
 * - generation + AbortController reject late results of a replaced batch;
 * - only a verified success replaces results; failures keep the previous turn;
 * - model calls are counted per request, no token or duration is invented.
 */
export type WorkflowStatus = 'idle' | 'running' | 'ready' | 'error' | 'cancelled';
export type AttemptKind = 'reanalyze' | 'followup';

export interface WorkflowBatch<Item, Context> {
  /** The real import revision, never an evidence/poll revision. */
  key: string;
  ready: boolean;
  items: Item[];
  context: Context;
}

export interface WorkflowTurn<Result> {
  query: string;
  kind: AttemptKind;
  result: Result;
}

export interface WorkflowState<Result> {
  batchKey: string | null;
  status: WorkflowStatus;
  progress: string;
  error: string;
  turns: readonly WorkflowTurn<Result>[];
  attempt: Readonly<{ kind: AttemptKind; query: string }> | null;
  modelCalls: number;
  totalModelCalls: number;
}

export interface WorkflowJob<Item, Context, Result> {
  batch: WorkflowBatch<Item, Context>;
  query: string;
  kind: AttemptKind;
  /** Previous verified conversation of the same batch; never a failed one. */
  previous?: Result;
  signal: AbortSignal;
  progress: (text: string) => void;
  modelCall: () => void;
}

export type WorkflowRunner<Item, Context, Result> = (
  job: WorkflowJob<Item, Context, Result>,
) => Promise<Result>;

function freeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (value && typeof value === 'object' && !seen.has(value)) {
    seen.add(value);
    Object.values(value).forEach((child) => freeze(child, seen));
    Object.freeze(value);
  }
  return value;
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort);
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}

export class AiWorkflowController<Item, Context, Result> {
  private state: WorkflowState<Result> = freeze({
    batchKey: null,
    status: 'idle',
    progress: '',
    error: '',
    turns: [],
    attempt: null,
    modelCalls: 0,
    totalModelCalls: 0,
  });
  private batch: WorkflowBatch<Item, Context> | null = null;
  private listeners = new Set<() => void>();
  private active: AbortController | null = null;
  private generation = 0;
  private disposed = false;

  constructor(
    private runner: WorkflowRunner<Item, Context, Result>,
    private timeoutMs = 300_000,
  ) {}

  getSnapshot = (): WorkflowState<Result> => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private publish(patch: Partial<WorkflowState<Result>>) {
    this.state = freeze({ ...this.state, ...patch });
    for (const listener of [...this.listeners]) listener();
  }

  private invalidate() {
    this.generation += 1;
    const old = this.active;
    this.active = null;
    old?.abort(new DOMException('已停止本次分析', 'AbortError'));
  }

  /**
   * Only called with the snapshot published after parse/setData succeeded.
   * A same-key sync (evidence, archive, metric, manual condition, remount) is
   * inert. React StrictMode reconnects the same instance; the page disposes it
   * on a delayed real unmount, so a re-mount never restarts the batch.
   */
  sync(next: WorkflowBatch<Item, Context> | null) {
    if (this.disposed) return;
    if (!next || !next.key) {
      if (this.batch === null) return;
      this.invalidate();
      this.batch = null;
      this.publish({
        batchKey: null,
        status: 'idle',
        progress: '',
        error: '',
        turns: [],
        attempt: null,
        modelCalls: 0,
      });
      return;
    }
    if (this.batch?.key !== next.key) {
      this.invalidate();
      this.batch = freeze(structuredClone(next));
      this.publish({
        batchKey: next.key,
        status: 'idle',
        progress: '',
        error: '',
        turns: [],
        attempt: null,
        modelCalls: 0,
      });
    } else if (!this.batch.ready && next.ready) {
      this.batch = freeze(structuredClone(next));
    }
  }

  /** A new independent question of the same batch; it never extends follow-ups. */
  reanalyze(query: string): Promise<boolean> {
    return this.execute('reanalyze', query);
  }

  followup(query: string): Promise<boolean> {
    if (!this.state.turns.length) return Promise.resolve(false);
    return this.execute('followup', query);
  }

  /** Explicit retry only; nothing retries automatically or on a timer. */
  retry(): Promise<boolean> {
    const attempt = this.state.attempt;
    if (!attempt) return Promise.resolve(false);
    if (!['error', 'cancelled'].includes(this.state.status)) return Promise.resolve(false);
    return this.execute(attempt.kind, attempt.query);
  }

  cancel() {
    if (!this.active) return;
    this.invalidate();
    this.publish({ status: 'cancelled', progress: '', error: '' });
  }

  /** Final teardown; the page calls it only after a delayed unmount check. */
  dispose() {
    if (this.disposed) return;
    this.invalidate();
    this.disposed = true;
    this.listeners.clear();
  }

  private async execute(kind: AttemptKind, rawQuery: string): Promise<boolean> {
    const query = rawQuery.trim();
    if (this.disposed || this.active || !this.batch?.ready || !this.batch.items.length) {
      return false;
    }
    if (!query || query.length > 600) {
      this.publish({ error: '选品需求需为 1–600 字。' });
      return false;
    }
    const controller = new AbortController();
    const generation = (this.generation += 1);
    const batch = this.batch;
    const previous = kind === 'followup' ? this.state.turns.at(-1)?.result : undefined;
    const current = () =>
      !this.disposed && this.active === controller && this.generation === generation;
    this.active = controller;
    this.publish({
      status: 'running',
      progress: '正在分析本批商品…',
      error: '',
      attempt: { kind, query },
      modelCalls: 0,
    });
    const timer = setTimeout(
      () => controller.abort(new Error('本次 AI 选品超时，请重试。')),
      this.timeoutMs,
    );
    try {
      const result = await abortable(
        Promise.resolve().then(() => {
          controller.signal.throwIfAborted();
          return this.runner({
            batch,
            query,
            kind,
            previous,
            signal: controller.signal,
            progress: (text) => {
              if (current() && !controller.signal.aborted) this.publish({ progress: text });
            },
            modelCall: () => {
              if (!current() || controller.signal.aborted) return;
              this.publish({
                modelCalls: this.state.modelCalls + 1,
                totalModelCalls: this.state.totalModelCalls + 1,
              });
            },
          });
        }),
        controller.signal,
      );
      if (!current() || controller.signal.aborted) return false;
      // Only a verified success replaces results; a failure keeps the old turn.
      const turn = freeze(structuredClone({ query, kind, result }));
      this.publish({
        status: 'ready',
        progress: '',
        error: '',
        turns: kind === 'followup' ? [...this.state.turns, turn] : [turn],
      });
      return true;
    } catch (error) {
      if (!current()) return false;
      this.publish({
        status: 'error',
        progress: '',
        error: error instanceof Error ? error.message : 'AI 分析未完成，请重试。',
      });
      return false;
    } finally {
      clearTimeout(timer);
      if (current()) this.active = null;
    }
  }
}
