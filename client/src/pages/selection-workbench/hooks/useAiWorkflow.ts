import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { askSelectionModel } from '../ai-adapter';
import type { AiPick } from '../ai-selection';
import { inquiryFor } from '../ai-judgment';
import { productKey, sortCandidates, type Candidate, type Conditions, type Criterion, type Direction } from '../recommendation-model';
import {
  AiWorkflowController,
  type WorkflowState,
} from '../ai-workflow-controller';
import {
  createSelectionWorkflowRunner,
  pickForFollowup,
  type SelectionBatch,
  type SelectionBatchContext,
  type SelectionWorkflowDependencies,
  type WorkflowSelection,
} from '../ai-workflow-adapter';

export type DecisionTab = '全部' | AiPick['decision'];

export const COMPARISON_QUESTION = '这几款里哪款最值得优先跟进？请比较差异和待验证事项。';

/** The page owns data, pool, report and history; the panel only reads what it is given. */
export interface AiWorkflowHost extends SelectionWorkflowDependencies {
  batch: SelectionBatch | null;
  rankCriterion?: Criterion;
  rankDirection?: Direction;
  /** Re-checks the latest batch key, full product id, window and ban evidence. */
  validatePick: (pick: AiPick, conditions: Conditions) => void;
  openItem: (pick: AiPick, conditions: Conditions) => void;
  addMany: (picks: AiPick[], conditions: Conditions) => void;
  createReport: (picks: AiPick[], conditions: Conditions) => void;
}

export interface AiWorkflowHandle {
  state: WorkflowState<WorkflowSelection>;
  batch: SelectionBatch | null;
  result: WorkflowSelection | undefined;
  picks: AiPick[];
  visiblePicks: AiPick[];
  chosen: AiPick[];
  busy: boolean;
  inquiring: boolean;
  decisionTab: DecisionTab;
  selected: ReadonlySet<string>;
  inquiries: Readonly<Record<string, string>>;
  inquiryId: string;
  /** Real inquiry calls only; kept apart from the analysis turns' own count. */
  inquiryModelCalls: number;
  copied: string;
  actionError: string;
  query: string;
  setQuery: (value: string) => void;
  setDecisionTab: (tab: DecisionTab) => void;
  toggle: (key: string) => void;
  selectAll: () => void;
  clearSelection: () => void;
  submit: (event: FormEvent<HTMLFormElement>) => void;
  compare: () => void;
  reanalyze: () => void;
  retry: () => void;
  cancel: () => void;
  openDetails: (pick: AiPick) => void;
  addToPool: (picks: AiPick[]) => void;
  makeReport: (picks: AiPick[]) => void;
  draftInquiry: (pick: AiPick) => void;
  copy: (text: string, key: string) => void;
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function seedSelection(result: WorkflowSelection | undefined): Set<string> {
  const seed = new Set<string>();
  if (!result) return seed;
  for (const pick of result.picks) {
    if (pick.alternative) continue;
    if (pickForFollowup(pick, result).decision === '暂缓') continue;
    seed.add(productKey(pick.item.row));
  }
  return seed;
}

export function useAiWorkflow(host: AiWorkflowHost): AiWorkflowHandle {
  const dependencies = useRef(host);
  dependencies.current = host;

  const [controller] = useState(
    () =>
      new AiWorkflowController<Candidate, SelectionBatchContext, WorkflowSelection>((job) =>
        createSelectionWorkflowRunner(dependencies.current)(job),
      ),
  );
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // StrictMode reconnects in the same tick; only a real unmount aborts work.
      queueMicrotask(() => {
        if (!mounted.current) controller.dispose();
      });
    };
  }, [controller]);
  useEffect(() => {
    controller.sync(host.batch);
  }, [controller, host.batch]);

  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const batchKey = host.batch?.key;
  const last = state.batchKey === batchKey ? state.turns.at(-1) : undefined;
  const result = last?.result;
  const busy = state.status === 'running';

  const [query, setQuery] = useState('');
  const [decisionTab, setDecisionTab] = useState<DecisionTab>('全部');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [inquiries, setInquiries] = useState<Record<string, string>>({});
  const [inquiryId, setInquiryId] = useState('');
  const [inquiryModelCalls, setInquiryModelCalls] = useState(0);
  const [copied, setCopied] = useState('');
  const [actionError, setActionError] = useState('');
  const inquiry = useRef<AbortController | null>(null);
  const currentBatch = useRef<string | undefined>(batchKey);
  currentBatch.current = batchKey;

  function stopInquiry() {
    inquiry.current?.abort();
    inquiry.current = null;
    setInquiryId('');
  }

  // Only a new batch key resets the question; evidence, metrics, filters and remounts do not.
  useEffect(() => {
    setQuery('');
    setActionError('');
  }, [batchKey]);

  useEffect(() => {
    setSelected(seedSelection(result));
    setDecisionTab('全部');
    setInquiries({});
    setCopied('');
    setInquiryId('');
    inquiry.current?.abort();
    inquiry.current = null;
  }, [result, batchKey]);

  useEffect(() => {
    if (!busy) return;
    inquiry.current?.abort();
    inquiry.current = null;
    setInquiryId('');
  }, [busy]);

  useEffect(
    () => () => {
      inquiry.current?.abort();
      inquiry.current = null;
    },
    [],
  );

  const picks = useMemo<AiPick[]>(
    () => (result ? result.picks.map((pick: AiPick) => pickForFollowup(pick, result)) : []),
    [result],
  );
  const visiblePicks = useMemo<AiPick[]>(() => {
    const filtered = decisionTab === '全部'
      ? picks
      : picks.filter((pick: AiPick) => pick.decision === decisionTab);
    if (!host.rankCriterion || !result) return filtered;
    const byKey = new Map(filtered.map((pick: AiPick) => [productKey(pick.item.row), pick]));
    return sortCandidates(
      filtered.map((pick: AiPick) => pick.item),
      host.rankCriterion,
      host.rankDirection ?? 'desc',
      result.conditions.window,
      result.conditions.priceBasis,
      result.conditions.includeBand,
    ).flatMap((item: Candidate) => {
      const pick = byKey.get(productKey(item.row));
      return pick ? [pick] : [];
    });
  }, [picks, decisionTab, host.rankCriterion, host.rankDirection, result]);
  const chosen = useMemo<AiPick[]>(
    () => picks.filter((pick: AiPick) => selected.has(productKey(pick.item.row))),
    [picks, selected],
  );

  function perform(action: () => void, fallback: string) {
    try {
      action();
      setActionError('');
    } catch (error) {
      setActionError(messageOf(error, fallback));
    }
  }

  function toggle(key: string) {
    setSelected((old: Set<string>) => {
      const next = new Set(old);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = query.trim();
    if (!question || busy || inquiry.current) return;
    void (async () => {
      const ok = result
        ? await controller.followup(question)
        : await controller.reanalyze(question);
      // A failed turn keeps the typed question; only a verified success clears it.
      if (ok) setQuery('');
    })();
  }

  function compare() {
    if (busy || inquiry.current || !result) return;
    setQuery(COMPARISON_QUESTION);
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setActionError('');
    } catch {
      setActionError('复制失败，可选中文字复制。');
    }
  }

  async function draftInquiry(pick: AiPick) {
    const current = result;
    if (busy || inquiry.current || !current) return;
    try {
      dependencies.current.validatePick(pick, current.conditions);
    } catch (error) {
      setActionError(messageOf(error, '本款已不属当前批次。'));
      return;
    }
    const key = productKey(pick.item.row);
    const batch = batchKey;
    const request = new AbortController();
    inquiry.current = request;
    setInquiryId(key);
    setActionError('');
    const run = dependencies.current.ask ?? askSelectionModel;
    const counted = async (task: string, signal: AbortSignal) => {
      signal.throwIfAborted();
      // An attempt that actually reaches the model is a real call, kept separate from turns.
      setInquiryModelCalls((value: number) => value + 1);
      return run(task, signal);
    };
    try {
      const text = await inquiryFor(pick, counted, request.signal);
      if (inquiry.current === request && !request.signal.aborted && currentBatch.current === batch)
        setInquiries((old: Record<string, string>) => ({ ...old, [key]: text }));
    } catch (error) {
      if (inquiry.current === request && !request.signal.aborted)
        setActionError(messageOf(error, '询价生成失败，请重试。'));
    } finally {
      if (inquiry.current === request) {
        inquiry.current = null;
        setInquiryId('');
      }
    }
  }

  function openDetails(pick: AiPick) {
    const current = result;
    if (!current) return;
    perform(() => {
      dependencies.current.validatePick(pick, current.conditions);
      dependencies.current.openItem(pick, current.conditions);
    }, '本款已不属当前批次。');
  }

  function addToPool(list: AiPick[]) {
    const current = result;
    if (!current) return;
    perform(() => dependencies.current.addMany(list, current.conditions), '加入选品池未完成，请重试。');
  }

  function makeReport(list: AiPick[]) {
    const current = result;
    if (!current) return;
    perform(() => dependencies.current.createReport(list, current.conditions), '报告未生成，请重试。');
  }

  return {
    state,
    batch: host.batch,
    result,
    picks,
    visiblePicks,
    chosen,
    busy,
    inquiring: !!inquiryId,
    decisionTab,
    selected,
    inquiries,
    inquiryId,
    inquiryModelCalls,
    copied,
    actionError,
    query,
    setQuery,
    setDecisionTab,
    toggle,
    selectAll: () => setSelected(new Set(picks.map((pick: AiPick) => productKey(pick.item.row)))),
    clearSelection: () => setSelected(new Set()),
    submit,
    compare,
    reanalyze: () => {
      if (busy || !last) return;
      stopInquiry();
      void controller.reanalyze(last.query);
    },
    retry: () => {
      if (busy) return;
      stopInquiry();
      void controller.retry();
    },
    cancel: () => controller.cancel(),
    openDetails,
    addToPool,
    makeReport,
    draftInquiry: (pick: AiPick) => void draftInquiry(pick),
    copy: (text: string, key: string) => void copy(text, key),
  };
}
