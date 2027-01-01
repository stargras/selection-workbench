import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ArrowDownUp,
  CalendarClock,
  CalendarDays,
  LayoutDashboard,
  ListFilter,
  Package,
  Plug,
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  FileText,
  FolderCheck,
  History,
  Layers3,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useQueryClient } from '@tanstack/react-query';
import * as SelectionTabs from '@radix-ui/react-tabs';
import { Textarea } from '@client/src/components/ui/textarea';
import { HISTORY_METRIC_UNITS } from '@shared/history.interface';
import RecommendationProductCard from './RecommendationProductCard';
import { recommendationBridge } from './recommendation-bridge';
import { collectionCategoryLabel, conditionsForCollectionScope } from './recommendation-category-scope';
import AiWorkflowPanel from './AiWorkflowPanel';
import { selectionBatchFromSnapshot } from './ai-workflow-adapter';
import {
  createCloudWorkflowDependencies,
  selectionContextFromSnapshot,
} from './ai-workflow-cloud';
import { useAiWorkflowTrend } from './AiWorkflowHistory';
import {
  buildAiPoolEntries,
  buildAiSelectionReport,
  historyProductId,
  historyRawText,
  mergeAiPool,
  validateAiPickAction,
} from './AiWorkflowBusiness';
import type { AiPick } from './ai-selection';
import {
  RANK_OPTIONS,
  WINDOW_OPTIONS,
  defaultConditions,
  filterCandidates,
  sortCandidates,
  nextBatch,
  productKey,
  metricValue,
  formatMetric,
  buildReport,
  observedWeekTrend,
  datasetCategories,
  availableMetricWindows,
  conditionsForImportedData,
  type Candidate,
  type Conditions,
  type Criterion,
  type Direction,
  type MetricWindow,
} from './recommendation-model';
import {
  evaluateStrategy,
  normalizeStrategyConditions,
  strategySignature,
  validateStrategyConditions,
} from './strategy-model';
import CollectorPanel, { CollectorSetupPanel } from './CollectorPanel';
import ScheduledCollectionPanel from './ScheduledCollectionPanel';
import StrategyControls from './StrategyControls';
import { useSavedStrategies } from './hooks/useSavedStrategies';
import './recommendation.css';
import './recommendation-strategy.css';
import { getRankProductDisplay } from './rank-product';
import { recommendationMarketCsv } from './recommendation-market-csv';
import {
  RankPriceBand,
  RankProductDetailPanel,
  RankProductId,
  RankProductThumb,
} from './RankProductDetails';
import ServiceReportView from './service-report/ServiceReportView';
import { buildServiceReport } from './service-report/model';
import { serviceReportCsv, serviceReportMarkdown } from './service-report/markdown';
import { isServiceReport, type ServiceReport } from './service-report/types';
import { askSelectionModel } from './ai-adapter';
import { PoolReportAiPanel, PoolReportRuleBasis } from './service-report/PoolReportPanels';
import {
  POOL_RULE_TITLE, generatePoolReportAnalysis, poolModulesMarkdown, poolReportRules,
  type PoolReportModules,
} from './service-report/pool-report';
import './workbench-studio.css';
import HistoryArchivePanel from './HistoryArchivePanel';
import HistoryRangeControls from './HistoryRangeControls';
import ProductHistoryCard from './ProductHistoryCard';
import { useProductHistory } from './hooks/useProductHistory';
import { buildHistoryObservations } from './history-input-model';
import {
  defaultHistoryRange,
  historyRangeIssues,
  type HistoryRangeValue,
} from './history-trend-model';
import './history-trend.css';

type PoolEntry = {
  key: string;
  item: Candidate;
  conditions: Conditions;
  criterion: Criterion;
  direction: Direction;
  selectedAt: string;
  note: string;
  aiSpeech?: string;
  aiJudgment?: string;
  /** 同一次 AI 判断进入详情、选品池与报告，后续重跑不改写。 */
  aiDecision?: '优先跟进' | '继续观察' | '暂缓';
  aiReason?: string;
  aiNextStep?: string;
  included: boolean;
};
type Run = {
  conditions: Conditions;
  generatedAt: string;
  datasetName: string;
  datasetMode: string;
  /** Data and items captured once at generation; later evidence edits or a
   *  new import never get mixed into this evaluation. */
  data: any;
  items: Candidate[];
};
type SavedReport = {
  id: string;
  title: string;
  createdAt: string;
  markdown: string;
  entries?: PoolEntry[];
  serviceReport?: ServiceReport;
  poolModules?: PoolReportModules;
};
const POOL_KEY = 'selection-workbench.recommendation-pool.v1';
const REPORT_KEY = 'selection-workbench.recommendation-reports.v1';
function readStored<T>(
  key: string,
  valid: (entry: any) => boolean,
): { entries: T[]; error: string } {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { entries: [], error: '' };
    const value = JSON.parse(raw);
    if (!Array.isArray(value) || !value.every(valid)) throw Error();
    return { entries: value, error: '' };
  } catch {
    return {
      entries: [],
      error: '本地记录读取失败 · 原记录未覆盖',
    };
  }
}
function isPoolEntry(entry: any): entry is PoolEntry {
  return (
    typeof entry?.key === 'string' &&
    typeof entry?.item?.row?.name === 'string' &&
    typeof entry?.selectedAt === 'string' &&
    Number.isFinite(Date.parse(entry.selectedAt)) &&
    typeof entry?.note === 'string' &&
    (entry.aiSpeech === undefined || typeof entry.aiSpeech === 'string') &&
    (entry.aiJudgment === undefined || typeof entry.aiJudgment === 'string') &&
    (entry.aiReason === undefined || typeof entry.aiReason === 'string') &&
    (entry.aiNextStep === undefined || typeof entry.aiNextStep === 'string') &&
    (entry.aiDecision === undefined ||
      ['优先跟进', '继续观察', '暂缓'].includes(entry.aiDecision)) &&
    typeof entry?.included === 'boolean' &&
    RANK_OPTIONS.some((option) => option.value === entry.criterion) &&
    ['asc', 'desc'].includes(entry.direction) &&
    WINDOW_OPTIONS.some(
      (option) => option.value === entry.conditions?.window,
    ) &&
    ['exact', 'estimated'].includes(entry.conditions?.priceBasis) &&
    ['category', 'min', 'max'].every(
      (key) => typeof entry.conditions[key] === 'string',
    ) &&
    typeof entry.conditions.includeBand === 'boolean' &&
    typeof entry.conditions.excludeFlagship === 'boolean'
  );
}
function dateLabel(value: string) {
  return new Date(value).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
const windowLabel = (value: MetricWindow) =>
  WINDOW_OPTIONS.find((option) => option.value === value)?.label ?? value;
const criterionLabel = (value: Criterion) =>
  RANK_OPTIONS.find((option) => option.value === value)?.label ?? value;
function download(text: string, name: string, mime = 'text/markdown;charset=utf-8') {
  const url = URL.createObjectURL(
    new Blob([text], { type: mime }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function facts(item: Candidate, conditions: Conditions, criterion: Criterion) {
  const value = metricValue(
    item.row,
    criterion,
    conditions.window,
    conditions.priceBasis,
    conditions.includeBand,
  );
  if (criterion === 'price' && !value) {
    const display = getRankProductDisplay(item.row, conditions.window);
    if (display.priceBand)
      return `缺少精确客单价 · 价格带 ${display.priceBandText}（不参与排序）`;
  }
  if (!value) return `缺少${criterionLabel(criterion)} · 待核`;
  if (criterion === 'newOnRank')
    return value.lo === 1 ? '新上榜 · 首次日期待核' : '未标记新上榜';
  return `${windowLabel(conditions.window)} · ${criterionLabel(criterion)} ${formatMetric(value, criterion)}${value.lo !== value.hi ? ' · 按下限排序' : ''}`;
}


export default function RecommendationWorkspace() {
  const snapshot = useSyncExternalStore(
    recommendationBridge.subscribe,
    recommendationBridge.getSnapshot,
    recommendationBridge.getSnapshot,
  );
  const savedStrategies = useSavedStrategies();
  const queryClient = useQueryClient();
  const [rollingHistoryRange, setRollingHistoryRange] = useState(defaultHistoryRange);
  const [selectedHistoryRange, setSelectedHistoryRange] = useState<HistoryRangeValue | null>(null);
  const historyRange = selectedHistoryRange ?? rollingHistoryRange;
  const setHistoryRange = (next: HistoryRangeValue) => {
    const todayRange = defaultHistoryRange();
    setSelectedHistoryRange(next.range === 'seven-days' && next.end === todayRange.end ? null : next);
  };
  useEffect(() => {
    const syncDay = () => {
      const next = defaultHistoryRange();
      setRollingHistoryRange((previous) => previous.end === next.end ? previous : next);
    };
    const timer = window.setInterval(syncDay, 60_000);
    document.addEventListener('visibilitychange', syncDay);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', syncDay);
    };
  }, []);
  // A restored selection only fills the draft rules; nothing is regenerated and
  // no run/data is persisted for it.
  const [conditions, setConditions] = useState<Conditions>(() =>
    savedStrategies.selected
      ? { ...savedStrategies.selected.conditions }
      : defaultConditions(),
  );
  const [run, setRun] = useState<Run | null>(null);
  const [criterion, setCriterion] = useState<Criterion>('gmv');
  const [direction, setDirection] = useState<Direction>('desc');
  const [sessions, setSessions] = useState<
    Record<string, { seen: string[]; keys: string[]; page: number }>
  >({});
  const initialPool = useMemo(
    () => readStored<PoolEntry>(POOL_KEY, isPoolEntry),
    [],
  );
  const initialReports = useMemo(
    () =>
      readStored<SavedReport>(
        REPORT_KEY,
        (entry) =>
          typeof entry?.markdown === 'string' &&
          typeof entry?.id === 'string' &&
          typeof entry?.createdAt === 'string' &&
          Number.isFinite(Date.parse(entry.createdAt)) &&
          (entry.entries === undefined ||
            (Array.isArray(entry.entries) && entry.entries.every(isPoolEntry))),
      ),
    [],
  );
  const [pool, setPool] = useState<PoolEntry[]>(initialPool.entries);
  const [reports, setReports] = useState<SavedReport[]>(initialReports.entries);
  const [workspaceView, setWorkspaceView] = useState<'home' | 'filter' | 'setup' | 'schedule'>('home');
  const homeContentVisible = workspaceView === 'home' || workspaceView === 'filter';
  const [selectionView, setSelectionView] = useState<'market' | 'pool'>('market');
  const [notice, setNotice] = useState(
    initialPool.error || initialReports.error,
  );
  const [poolSearch, setPoolSearch] = useState('');
  const [poolQty, setPoolQty] = useState('');
  const [poolGmv, setPoolGmv] = useState('');
  const [focus, setFocus] = useState<{
    item: Candidate;
    conditions: Conditions;
    criterion: Criterion;
    /** 仅 AI 打开的详情带批次键；人工记录不因此关闭。 */
    batchKey?: string;
    aiSpeech?: string;
    aiJudgment?: string;
    aiDecision?: '优先跟进' | '继续观察' | '暂缓';
    aiReason?: string;
    aiNextStep?: string;
  } | null>(null);
  const [report, setReport] = useState<SavedReport | null>(null);
  const [reportHistory, setReportHistory] = useState(false);
  const [confirmPoolReport, setConfirmPoolReport] = useState(false);
  const [poolAiRunning, setPoolAiRunning] = useState(false);
  const [poolAiMessage, setPoolAiMessage] = useState('');
  const poolAiRequest = useRef<AbortController | null>(null);
  const [hasAdvanced, setHasAdvanced] = useState(false);
  const [confirmClearReports, setConfirmClearReports] = useState(false);
  const [reportHistoryNotice, setReportHistoryNotice] = useState('');
  const aiPanelRef = useRef<HTMLElement>(null);
  const collectorSetupRef = useRef<HTMLElement>(null);
  const scheduledCollectionRef = useRef<HTMLElement>(null);
  const directoryRequest = useRef<AbortController | null>(null);
  const manualFilterRef = useRef<HTMLDetailsElement>(null);
  const selectionRef = useRef<HTMLDivElement>(null);
  const marketTabRef = useRef<HTMLButtonElement>(null);
  const poolTabRef = useRef<HTMLButtonElement>(null);
  const marketOffset = useRef(0);

  function changeSelectionView(view: 'market' | 'pool', restorePosition = false) {
    if (view === selectionView) return;
    const selection = selectionRef.current;
    const bounds = selection?.getBoundingClientRect();
    const scrolledIntoSelection = !!bounds && bounds.top < 0 && bounds.bottom > 0;
    if (selectionView === 'market') {
      marketOffset.current = scrolledIntoSelection ? -bounds.top : 0;
    }
    setSelectionView(view);
    if (restorePosition && selection) {
      const offset = view === 'market' ? marketOffset.current : 0;
      if (scrolledIntoSelection || offset) {
        requestAnimationFrame(() => {
          const { top, height } = selection.getBoundingClientRect();
          window.scrollBy({ top: top + Math.min(offset, Math.max(0, height - 1)), behavior: 'instant' });
        });
      }
    }
  }

  function openCollectorView(view: 'setup' | 'schedule') {
    setWorkspaceView(view);
    const ref = view === 'setup' ? collectorSetupRef : scheduledCollectionRef;
    requestAnimationFrame(() => {
      ref.current?.scrollIntoView({ block: 'start' });
      ref.current?.focus({ preventScroll: true });
    });
  }

  function openCollectorSetup() {
    openCollectorView('setup');
  }

  function returnToCollection() {
    setWorkspaceView('home');
    recommendationBridge.openData('collect');
  }

  function goToSection(target: 'ai' | 'filter' | 'market' | 'pool', restorePosition = false) {
    setWorkspaceView(target === 'filter' ? 'filter' : 'home');
    if (target !== 'ai') changeSelectionView(target === 'pool' ? 'pool' : 'market', restorePosition);
    const focusRef = target === 'ai' ? aiPanelRef
      : target === 'filter' ? manualFilterRef
        : target === 'market' ? marketTabRef : poolTabRef;
    const scrollRef = target === 'market' || target === 'pool' ? selectionRef : focusRef;
    requestAnimationFrame(() => {
      if (target === 'filter' && manualFilterRef.current) manualFilterRef.current.open = true;
      focusRef.current?.focus({ preventScroll: true });
      if (!restorePosition || !marketOffset.current) scrollRef.current?.scrollIntoView({ block: 'start' });
    });
  }
  const windowChosenByUser = useRef(false);
  const previousImportRevision = useRef<number | null>(null);
  const detailDialog = useRef<HTMLDialogElement>(null);
  const reportDialog = useRef<HTMLDialogElement>(null);
  const [strategyNotice, setStrategyNotice] = useState(
    savedStrategies.restoredSelection
      ? `已恢复策略「${savedStrategies.selected?.name ?? ''}」· 未应用`
      : '',
  );
  const updateConditions = (next: Partial<Conditions>) => {
    if (next.window !== undefined) windowChosenByUser.current = true;
    setConditions((previous) => ({ ...previous, ...next }));
  };
  const collectedCategory = collectionCategoryLabel(snapshot.data?.collection);
  const categoryOptions = useMemo(
    () => datasetCategories(snapshot.data?.rows ?? []),
    [snapshot.data],
  );
  const availableWindows = useMemo(
    () => availableMetricWindows(snapshot.data?.rows ?? []),
    [snapshot.data],
  );
  const currentKeys = useMemo(
    () => new Set(snapshot.items.map((item) => productKey(item.row))),
    [snapshot.items],
  );
  const rawKeys = useMemo(
    () =>
      new Set((snapshot.data?.rows ?? []).map((row: any) => productKey(row))),
    [snapshot.data],
  );
  const isBlocked = (entry: Pick<PoolEntry, 'key'>) =>
    rawKeys.has(entry.key) && !currentKeys.has(entry.key);
  // Keep the applied results until the draft rules are submitted.
  const evaluation = useMemo(
    () => (run ? evaluateStrategy(run.items, run.conditions) : null),
    [run],
  );
  const filtered = useMemo(
    () =>
      filterCandidates(
        run ? run.items : snapshot.items,
        run?.conditions ?? conditions,
      ),
    [snapshot.items, run, conditions],
  );
  const matched = evaluation?.matched ?? filtered.items;
  const sorted = useMemo(
    () =>
      sortCandidates(
        matched,
        criterion,
        direction,
        run?.conditions.window ?? conditions.window,
        run?.conditions.priceBasis ?? conditions.priceBasis,
        run?.conditions.includeBand ?? conditions.includeBand,
      ),
    [matched, criterion, direction, run, conditions],
  );
  // History trend covers every matched product id, never only the visible six.
  const historyIds = useMemo(() => {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const item of sorted) {
      const id = historyProductId(item.row);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    return ids;
  }, [sorted]);
  const historyObservations = useMemo(
    () => buildHistoryObservations(snapshot.data),
    [snapshot.data],
  );
  const historyState = useProductHistory({
    observations: historyObservations,
    productIds: historyObservations.length ? historyIds : [],
    windowKey: run?.conditions.window ?? conditions.window,
    metric: criterion,
    range: historyRange.range,
    start: historyRange.start,
    end: historyRange.end,
  });
  // AI 任务的唯一键就是 parse/setData 成功后发布的 dataImportRevision。
  const aiSelection = useMemo(
    () => selectionContextFromSnapshot(snapshot),
    // 每个真实批次冻结一次；证据、归档、指标与手动条件都不重建。
    [snapshot.dataImportRevision],
  );
  const aiBatch = useMemo(
    () =>
      aiSelection.context
        ? selectionBatchFromSnapshot(snapshot, aiSelection.context)
        : null,
    [aiSelection, snapshot.dataImportRevision],
  );
  const workflowCloud = useMemo(
    () => createCloudWorkflowDependencies(queryClient, aiBatch, historyObservations),
    [queryClient, aiBatch, historyObservations],
  );
  const aiTrend = useAiWorkflowTrend(aiBatch, historyObservations);
  const poolKeys = useMemo(
    () => new Set(pool.map((entry) => entry.key)),
    [pool],
  );
  const historyIssues = historyRangeIssues(historyRange);
  const historyStatus = historyIssues.length
    ? '历史范围待修正'
    : `已查询 ${historyState.historiesByProduct.size}/${historyIds.length} 款匹配商品 · ${historyState.storedScopeCount} 条已存口径 · ${
        historyState.verifiedSignatures.length
          ? `${historyState.verifiedSignatures.length} 个当前已核口径`
          : '当前口径待核'
      }${historyState.readAt ? ` · 读取于 ${dateLabel(historyState.readAt)}` : ''}`;
  const sessionKey = JSON.stringify([run?.generatedAt, criterion, direction]);
  const session = sessions[sessionKey];
  const batch = run
    ? session
      ? sorted
          .filter((item) => session.keys.includes(productKey(item.row)))
          .sort(
            (a, b) =>
              session.keys.indexOf(productKey(a.row)) -
              session.keys.indexOf(productKey(b.row)),
          )
      : nextBatch(sorted, [], 6)
    : [];
  const seen = session?.seen ?? batch.map((item) => productKey(item.row));
  const remaining = sorted.filter(
    (item) => !seen.includes(productKey(item.row)),
  ).length;
  const dirty =
    !!run &&
    strategySignature(run.conditions) !== strategySignature(conditions);
  const marketAddableCount = batch.filter((item) => {
    const key = productKey(item.row);
    return !poolKeys.has(key) && !isBlocked({ key });
  }).length;
  const invalidPoolFilter = [poolQty, poolGmv].some(
    (value) =>
      value !== '' && (!Number.isFinite(Number(value)) || Number(value) < 0),
  );
  const visiblePool = pool.filter((entry) => {
    if (invalidPoolFilter) return false;
    if (
      poolSearch &&
      !`${entry.item.row.name} ${entry.item.row.store}`
        .toLowerCase()
        .includes(poolSearch.toLowerCase())
    )
      return false;
    for (const [key, value] of [
      ['qty', poolQty],
      ['gmv', poolGmv],
    ] as const) {
      if (value !== '') {
        const metric = metricValue(
          entry.item.row,
          key,
          entry.conditions.window,
        );
        if (!metric || metric.lo < Number(value)) return false;
      }
    }
    return true;
  });
  const reportEntries = visiblePool.filter(
    (entry) => entry.included && !isBlocked(entry),
  );
  const poolSnapshotRef = useRef<PoolEntry[]>(initialPool.entries);
  const persisted = (entries: PoolEntry[]) => {
    // 快速连续操作以最新数组为准，旧闭包不会丢行。
    poolSnapshotRef.current = entries;
    setPool(entries);
    if (initialPool.error) {
      setNotice(initialPool.error);
      return;
    }
    try {
      localStorage.setItem(POOL_KEY, JSON.stringify(entries));
    } catch {
      setNotice('小盘未保存到浏览器');
    }
  };
  const generate = (
    selectedConditions: Conditions = conditions,
    message = '',
  ) => {
    // A single snapshot read supplies data, items and rules, so the funnel
    // and the exported list both describe one evaluation.
    const current = recommendationBridge.getSnapshot();
    const normalized = normalizeStrategyConditions(
      conditionsForCollectionScope(selectedConditions, collectionCategoryLabel(current.data?.collection)),
    );
    const errors = validateStrategyConditions(normalized);
    if (errors.length) {
      setNotice(errors.join(' '));
      return;
    }
    if (!current.data) {
      setNotice('条件已保留 · 载入数据后自动生成');
      returnToCollection();
      return;
    }
    setConditions(normalized);
    setRun({
      conditions: normalized,
      generatedAt: new Date().toISOString(),
      datasetName: current.data.name ?? '已载入商品',
      datasetMode: current.data.mode ?? 'csv',
      data: current.data,
      items: current.items,
    });
    setSessions({});
    setNotice(`${message}推荐已生成`);
  };
  useEffect(() => {
    // Evidence updates also publish snapshots. Only a real import starts a new
    // recommendation batch; edits must not reset the user's current page/pool.
    if (previousImportRevision.current === snapshot.dataImportRevision) return;
    previousImportRevision.current = snapshot.dataImportRevision;
    marketOffset.current = 0;
    if (!snapshot.data) {
      setRun(null);
      setSessions({});
      return;
    }
    const prepared = conditionsForImportedData(
      conditionsForCollectionScope(conditions, collectedCategory),
      snapshot.data.rows ?? [],
      windowChosenByUser.current,
    );
    setConditions(prepared.conditions);
    (
      document.getElementById('workbench-data-dialog') as HTMLDialogElement | null
    )?.close();
    setRun(null);
    setSessions({});
    if (workspaceView !== 'filter' && manualFilterRef.current) manualFilterRef.current.open = false;
    generate(prepared.conditions, `已载入本批商品。${prepared.notes.join('')}`);
  }, [snapshot.dataImportRevision, snapshot.data, workspaceView]);
  useEffect(() => {
    if (focus && !detailDialog.current?.open) detailDialog.current?.showModal();
  }, [focus]);
  const focusBatchKey = focus?.batchKey ?? '';
  useEffect(() => {
    // 换批只关闭旧 AI 详情；人工记录保持原样。
    if (!focusBatchKey) return;
    if (focusBatchKey === String(snapshot.dataImportRevision)) return;
    setFocus(null);
    detailDialog.current?.close();
  }, [focusBatchKey, snapshot.dataImportRevision]);
  useEffect(() => {
    if ((report || reportHistory) && !reportDialog.current?.open)
      reportDialog.current?.showModal();
  }, [report, reportHistory]);
  useEffect(() => () => {
    const request = poolAiRequest.current;
    poolAiRequest.current = null;
    request?.abort();
  }, []);
  const changeCriterion = (value: Criterion) => {
    setCriterion(value);
    setDirection(value === 'rank' || value === 'price' ? 'asc' : 'desc');
    setNotice('已切换排行');
  };
  const aiActionMeta = () => ({
    criterion,
    direction,
    selectedAt: new Date().toISOString(),
  });
  /** 单款与批量共用：一次去重合并、一次持久化，不覆盖人工备注。 */
  const addAiPicks = (picks: AiPick[], selectedConditions: Conditions) => {
    if (!aiBatch) {
      setNotice('本批数据尚未就绪 · 未加入');
      return;
    }
    try {
      const additions = buildAiPoolEntries(
        picks,
        selectedConditions,
        aiBatch.key,
        aiActionMeta(),
      ).map((entry) => ({ ...entry, included: false }));
      const base = poolSnapshotRef.current;
      const next = mergeAiPool(base, additions);
      persisted(next);
      setNotice(`已加入选品池 ${next.length - base.length} 款`);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : '加入选品池未完成，请重试。',
      );
    }
  };
  const validateAiPick = (
    pick: AiPick,
    selectedConditions: Conditions,
  ) => {
    if (!aiBatch) throw new Error('本批数据尚未就绪，无法生成询价草稿。');
    validateAiPickAction(pick, selectedConditions, aiBatch.key, aiActionMeta());
  };
  const openAiItem = (pick: AiPick, selectedConditions: Conditions) => {
    validateAiPick(pick, selectedConditions);
    setFocus({
      item: pick.item,
      conditions: selectedConditions,
      criterion,
      batchKey: aiBatch?.key,
      aiJudgment: pick.analysis,
      aiDecision: pick.decision,
      aiReason: pick.reason,
      aiNextStep: pick.nextStep,
    });
  };
  /** 直接用本次勾选的不可变条目走原八章报告链路，不读手动细筛结果。 */
  const createAiReport = (
    picks: AiPick[],
    selectedConditions: Conditions,
  ) => {
    if (!aiBatch) {
      setNotice('本批数据尚未就绪 · 未生成报告');
      return;
    }
    try {
      const bundle = buildAiSelectionReport({
        picks,
        conditions: selectedConditions,
        expectedBatchKey: aiBatch.key,
        meta: aiActionMeta(),
        datasetName: aiBatch.context.name || run?.datasetName || '本批采集',
        datasetMode: run?.datasetMode ?? snapshot.data?.mode ?? 'csv',
        generatedAt: new Date().toISOString(),
      });
      setReport({
        id: bundle.generatedAt,
        title: bundle.title,
        createdAt: bundle.generatedAt,
        markdown: bundle.markdown,
        entries: bundle.entries,
        serviceReport: bundle.serviceReport,
      });
      setReportHistory(false);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : '报告未生成，请重试。',
      );
    }
  };
  const addMarketItems = (items: Candidate[]) => {
    if (!run || dirty) return;
    const base = poolSnapshotRef.current;
    const existing = new Set(base.map((entry) => entry.key));
    const additions: PoolEntry[] = [];
    for (const item of items) {
      const key = productKey(item.row);
      if (existing.has(key) || isBlocked({ key })) continue;
      existing.add(key);
      additions.push({
        key,
        item: structuredClone(item),
        conditions: { ...run.conditions },
        criterion,
        direction,
        selectedAt: run.generatedAt,
        note: '',
        included: false,
      });
    }
    if (!additions.length) return;
    setNotice(`已加入小盘 ${additions.length} 款`);
    persisted([...base, ...additions]);
  };
  const advance = () => {
    if (!run || !batch.length || dirty || !remaining) return;
    const next = nextBatch(sorted, seen, 6);
    setSessions((previous) => ({
      ...previous,
      [sessionKey]: {
        seen: [
          ...new Set([...seen, ...next.map((item) => productKey(item.row))]),
        ],
        keys: next.map((item) => productKey(item.row)),
        page: (session?.page ?? 1) + 1,
      },
    }));
    setNotice(next.length ? '已换批 · 小盘保留' : '本排行候选已看完');
  };
  const createReport = () => {
    if (!reportEntries.length) {
      setNotice('小盘未纳入报告商品');
      return;
    }
    const generatedAt = new Date().toISOString();
    const selectedEntries: PoolEntry[] = structuredClone(reportEntries.map((entry) => {
        const current = snapshot.items.find(
          (item) => productKey(item.row) === entry.key,
        );
        return current
          ? {
              ...entry,
              item: {
                ...entry.item,
                customerEvidence: current.customerEvidence,
                quoteSummary: current.quoteSummary,
                review: current.review,
                savedDecision: current.savedDecision,
              },
            }
          : entry;
      }));
    const ruleEntries = selectedEntries.map((entry) => ({ ...entry, aiSpeech: undefined, aiJudgment: undefined }));
    const built = buildReport({
      generatedAt,
      conditions: run?.conditions ?? conditions,
      entries: ruleEntries,
      datasetName: run?.datasetName ?? '小盘已选快照',
      datasetMode: run?.datasetMode ?? 'snapshot',
      scopeNote: `小盘共 ${pool.length} 款，细筛后有 ${visiblePool.length} 款，本次勾选且可纳入 ${reportEntries.length} 款。销量下限：${poolQty || '不限'}；GMV 下限：${poolGmv || '不限'}。启用下限时，按各品入池窗口的区间下界判断，缺值不通过；已确认禁入的商品不纳入。`,
    });
    const serviceReport = buildServiceReport(built, ruleEntries, poolSearch);
    const rules = poolReportRules(built, new Set(selectedEntries.filter(
      (entry) => entry.aiJudgment || entry.aiSpeech || entry.aiDecision,
    ).map((entry) => entry.key)));
    const next: SavedReport = {
      id: crypto.randomUUID(),
      title: `小盘选品报告 · ${serviceReport.header.selectedCount} 款`,
      createdAt: generatedAt,
      markdown: serviceReportMarkdown(serviceReport, built),
      entries: selectedEntries,
      serviceReport,
      poolModules: { rules, analysis: null },
    };
    setConfirmPoolReport(true);
    setPoolAiMessage('');
    setNotice('');
    setReport(next);
    setReportHistory(false);
  };
  const stopPoolAnalysis = () => {
    const request = poolAiRequest.current;
    poolAiRequest.current = null;
    request?.abort();
    setPoolAiRunning(false);
  };
  const startPoolAnalysis = async (draft: SavedReport) => {
    if (poolAiRequest.current || !draft.poolModules || draft.poolModules.analysis || !isServiceReport(draft.serviceReport)) return;
    const request = new AbortController();
    poolAiRequest.current = request;
    setPoolAiRunning(true);
    setPoolAiMessage('');
    try {
      const analysis = await generatePoolReportAnalysis(draft.serviceReport.details, askSelectionModel, request.signal);
      if (poolAiRequest.current !== request) return;
      setReport((current) => current?.id === draft.id && current.poolModules
        ? { ...current, poolModules: { ...current.poolModules, analysis } }
        : current);
    } catch (error) {
      if (poolAiRequest.current !== request) return;
      setPoolAiMessage(error instanceof Error ? error.message : 'AI 分析未完成，请重试。');
    } finally {
      if (poolAiRequest.current === request) {
        poolAiRequest.current = null;
        setPoolAiRunning(false);
      }
    }
  };
  const saveReport = () => {
    if (!report) return;
    if (initialReports.error) {
      setNotice(initialReports.error);
      return;
    }
    const next = [report, ...reports.filter((entry) => entry.id !== report.id)];
    try {
      localStorage.setItem(REPORT_KEY, JSON.stringify(next));
      setReports(next);
      setNotice('报告已保存');
    } catch {
      setNotice('报告保存失败');
    }
  };
  const clearReportHistory = () => {
    if (!confirmClearReports || !reports.length) return;
    try {
      localStorage.removeItem(REPORT_KEY);
    } catch {
      setReportHistoryNotice('清空失败，报告记录仍保留。');
      return;
    }
    setReports([]);
    setConfirmClearReports(false);
    setReportHistoryNotice('报告记录已清空。');
  };
  const openLegacy = (
    kind: 'evidence' | 'quote' | 'review' | 'decision',
    item: Candidate,
  ) => {
    const current = snapshot.items.find(
      (candidate) => productKey(candidate.row) === productKey(item.row),
    );
    const success = current
      ? kind === 'review'
        ? recommendationBridge.openReview(current)
        : kind === 'decision'
          ? recommendationBridge.openDecision(current)
          : recommendationBridge.openEvidence(current, kind)
      : false;
    if (!success)
      setNotice('当前数据中已无此商品 · 需重新载入');
  };
  const updatePool = (key: string, patch: Partial<PoolEntry>) =>
    persisted(
      poolSnapshotRef.current.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)),
    );
  const focusPool = focus
    ? pool.find((entry) => entry.key === productKey(focus.item.row))
    : undefined;
  const focusedCurrent = focus
    ? snapshot.items.find(
        (item) => productKey(item.row) === productKey(focus.item.row),
      )
    : null;
  const displayConditions = run?.conditions ?? conditions;
  const strategyErrors = useMemo(
    () => validateStrategyConditions(conditions),
    [conditions],
  );
  const selectStrategy = (id: string) => {
    savedStrategies.select(id);
    const target = savedStrategies.strategies.find(
      (entry) => entry.id === id,
    );
    if (!target) {
      setStrategyNotice('已取消策略');
      return;
    }
    windowChosenByUser.current = true;
    setConditions(conditionsForCollectionScope(target.conditions, collectedCategory));
    setStrategyNotice(`已载入策略「${target.name}」· 未应用`);
  };
  const applyStrategy = () => {
    const target = savedStrategies.selected;
    if (!target) return;
    windowChosenByUser.current = true;
    const next = conditionsForCollectionScope(target.conditions, collectedCategory);
    setConditions(next);
    if (!recommendationBridge.getSnapshot().data) {
      setStrategyNotice(`已载入策略「${target.name}」· 待载入数据`);
      return;
    }
    generate(next, `已应用策略「${target.name}」。`);
    setStrategyNotice(`已应用策略「${target.name}」。`);
  };
  const saveStrategy = (name: string) =>
    savedStrategies.save(name, conditions);
  const updateStrategy = (id: string) =>
    savedStrategies.update(id, conditions);
  const focusDisplay = focus
    ? getRankProductDisplay(focus.item.row, focus.conditions.window)
    : null;
  const windowDates = [
    ...new Set(
      matched
        .map((item: Candidate) => {
          const w = item.row.compassWindows?.[displayConditions.window]?.window;
          return w?.begin && w?.end ? `${w.begin} — ${w.end}` : '';
        })
        .filter(Boolean),
    ),
  ];
  return (
    <main className="rec-workspace studio-frame" aria-label="选品工作台">
      <header className="rec-topbar studio-rail">
        <button className="rec-brand" type="button" onClick={() => goToSection('market')}>
          <span><Layers3 aria-hidden="true" /></span>
          <b>选品工作台</b>
        </button>
        <nav aria-label="工作台工具">
          <button type="button" aria-current={workspaceView === 'home' ? 'page' : undefined}
            onClick={() => goToSection('ai')}>
            <LayoutDashboard />AI 选品
          </button>
          <button type="button" className="rec-collector-nav" aria-controls="collector-setup-view"
            aria-current={workspaceView === 'setup' ? 'page' : undefined} onClick={openCollectorSetup}>
            <Plug aria-hidden="true" /><span>数据源与连接</span>
          </button>
          <button type="button" aria-controls="manual-filter-view"
            aria-current={workspaceView === 'filter' ? 'page' : undefined} onClick={() => goToSection('filter')}>
            <SlidersHorizontal />手动筛选
          </button>
          <button type="button" aria-controls="scheduled-collection-view"
            aria-current={workspaceView === 'schedule' ? 'page' : undefined} onClick={() => openCollectorView('schedule')}>
            <CalendarClock aria-hidden="true" />定时采集
          </button>
          <button type="button" className="rec-pool-nav" onClick={() => goToSection('pool')}>
            <FolderCheck />选品池
          </button>
          <button type="button"
            onClick={() => {
              setWorkspaceView('home');
              setConfirmClearReports(false);
              setReportHistoryNotice(initialReports.error);
              setReportHistory(true);
              setReport(null);
            }}>
            <FileText />报告记录{reports.length > 0 && <em>{reports.length}</em>}
          </button>
          <button type="button" onClick={() => recommendationBridge.openHistory()}>
            <History />选品记录
          </button>
        </nav>
      </header>
      <div className="compass-home studio-content" hidden={!homeContentVisible} inert={!homeContentVisible}>
      <div hidden={workspaceView !== 'home'} inert={workspaceView !== 'home'}>
      <time className="rec-date">
        <CalendarDays aria-hidden="true" />
        {new Date().toLocaleDateString('zh-CN', {
          timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', weekday: 'long',
        })}
      </time>
      <CollectorPanel active={workspaceView === 'home'} observeStatus={workspaceView !== 'setup'}
        directoryRequest={directoryRequest} onOpenSetup={openCollectorSetup} />
      <section className="studio-overview" aria-label="选品概况">
        <div className="studio-stat"><span className="studio-stat-icon"><Package /></span>
          <div><span>本批数据</span><strong>{snapshot.data?.rows.length ?? '—'}</strong></div>
        </div>
        <button type="button" className="studio-stat" onClick={() => goToSection('market')}>
          <span className="studio-stat-icon"><ListFilter /></span>
          <span><span>大盘匹配</span><strong>{run ? matched.length : '—'}</strong></span>
          <ChevronRight className="studio-stat-link" />
        </button>
        <button type="button" className="studio-stat" onClick={() => goToSection('pool')}>
          <span className="studio-stat-icon"><FolderCheck /></span>
          <span><span>我的小盘</span><strong>{pool.length}</strong></span>
          <ChevronRight className="studio-stat-link" />
        </button>
      </section>
      <div className="rec-source-bar">
        <span className={`rec-status-dot ${snapshot.data ? 'ready' : ''}`} />
        <span>
          {snapshot.data
            ? `${snapshot.data.mode === 'demo' ? '虚构演示 · ' : ''}${snapshot.data.name} · ${snapshot.data.rows.length} 条记录`
            : '尚未载入商品数据'}
          {collectedCategory && (
            <small> · 采集范围：{collectedCategory}</small>
          )}
        </span>
      </div>
      <AiWorkflowPanel
        sectionRef={aiPanelRef}
        batch={aiBatch}
        rankCriterion={aiTrend.criterion}
        rankDirection={aiTrend.direction}
        poolKeys={poolKeys}
        validatePick={validateAiPick}
        openItem={openAiItem}
        addMany={addAiPicks}
        createReport={createAiReport}
        loadHistory={workflowCloud.loadHistory}
        loadTrendEvidence={workflowCloud.loadTrendEvidence}
        openData={returnToCollection}
        openPool={() => goToSection('pool')}
        renderTrend={aiTrend.renderTrend}
        trendControls={aiTrend.trendControls}
      />
      {!aiBatch && aiSelection.issue && snapshot.data && (
        <p className="rec-notice" role="status">
          {aiSelection.issue}
        </p>
      )}
      </div>
      {notice && (
        <p className="rec-notice" role="status" aria-live="polite">
          {notice}
        </p>
      )}
      <SelectionTabs.Root
        ref={selectionRef}
        className="rec-selection"
        value={selectionView}
        activationMode="manual"
        onValueChange={(value) => changeSelectionView(value === 'pool' ? 'pool' : 'market', true)}
      >
        <div className="rec-selection-header">
          <h2>{workspaceView === 'filter' ? '手动筛选' : '商品选品'}</h2>
          <SelectionTabs.List className="rec-selection-tabs" aria-label="商品选品">
            <SelectionTabs.Trigger ref={marketTabRef} value="market">
              <ListFilter aria-hidden="true" />推荐大盘 <span>{run ? matched.length : '—'}</span>
            </SelectionTabs.Trigger>
            <SelectionTabs.Trigger ref={poolTabRef} value="pool">
              <FolderCheck aria-hidden="true" />我的小盘 <span>{pool.length}</span>
            </SelectionTabs.Trigger>
          </SelectionTabs.List>
          {pool.length > 0 && <p className="rec-selection-count" aria-live="polite">{reportEntries.length} 款纳入报告</p>}
        </div>
        <SelectionTabs.Content value="market" forceMount hidden={selectionView !== 'market'} className="rec-selection-panel">
      <details id="manual-filter-view" className="rec-manual-filter" ref={manualFilterRef} tabIndex={-1}>
        <summary>手动筛选</summary>
      <form
        className="rec-filter"
        onSubmit={(event) => {
          event.preventDefault();
          generate();
        }}
      >
        <h2 className="studio-filter-title"><SlidersHorizontal aria-hidden="true" />推荐条件</h2>
        <label className="rec-category">
          <span>本批商品类目</span>
          {collectedCategory ? (
            <output className="rec-collected-category">{collectedCategory}</output>
          ) : (
            <select
              aria-label="本批商品类目"
              value={conditions.category}
              disabled={!categoryOptions.length}
              onChange={(event) =>
                updateConditions({ category: event.target.value })
              }
            >
              <option value="">
                {!snapshot.data
                  ? '载入数据后选择类目'
                  : categoryOptions.length
                    ? '本批全部类目'
                    : '未提供类目（展示全部商品）'}
              </option>
              {categoryOptions.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          )}
        </label>
        <fieldset className="rec-price">
          <legend>商品价格范围</legend>
          <div>
            <span>¥</span>
            <input
              aria-label="最低商品价格"
              type="number"
              min="0"
              step="any"
              placeholder="最低（不限）"
              value={conditions.min}
              onChange={(event) =>
                updateConditions({ min: event.target.value })
              }
            />
            <i>—</i>
            <input
              aria-label="最高商品价格"
              type="number"
              min="0"
              step="any"
              placeholder="最高（不限）"
              value={conditions.max}
              onChange={(event) =>
                updateConditions({ max: event.target.value })
              }
            />
          </div>
        </fieldset>
        <label className="rec-window">
          <span>参考数据</span>
          <select
            aria-label="参考统计窗口"
            value={conditions.window}
            onChange={(event) =>
              updateConditions({ window: event.target.value as MetricWindow })
            }
          >
            {WINDOW_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}{snapshot.data && !availableWindows.includes(option.value) ? '（本批未提供）' : ''}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={`rec-more-filter ${hasAdvanced ? 'is-active' : ''}`}
          onClick={() => setHasAdvanced(!hasAdvanced)}
          aria-expanded={hasAdvanced}
        >
          <SlidersHorizontal />
          更多条件
        </button>
        <button type="submit" className="rec-primary">
          <Sparkles />
          生成今日推荐
          <ArrowRight />
        </button>
        {hasAdvanced && (
          <div className="rec-advanced">
            <label className="rec-check">
              <input
                type="checkbox"
                checked={conditions.excludeFlagship}
                onChange={(event) =>
                  updateConditions({ excludeFlagship: event.target.checked })
                }
              />
              排除品牌旗舰店商品
            </label>
          </div>
        )}
      </form>
      <StrategyControls
        conditions={conditions}
        updateConditions={updateConditions}
        strategies={savedStrategies.strategies}
        selectedId={savedStrategies.selectedId}
        storageError={savedStrategies.storageError}
        errors={strategyErrors}
        dirty={dirty}
        hasRun={!!run}
        notice={strategyNotice}
        onSelect={selectStrategy}
        onSave={saveStrategy}
        onUpdate={updateStrategy}
        onApply={applyStrategy}
      />
      </details>
        <section
          className="rec-market"
          id="recommendation-market"
          aria-label="推荐大盘"
        >
          <div className="rec-section-heading">
            <div>
              <h2>
                今日推荐大盘 <span>{run ? matched.length : '—'}</span>
              </h2>
            </div>
            <div className="rec-market-export-actions">
              {run && <small>{dateLabel(run.generatedAt)} 生成</small>}
              <button
                type="button"
                className="rec-secondary"
                disabled={!run || !sorted.length}
                onClick={() => {
                  if (!run || !sorted.length) return;
                  const date = new Intl.DateTimeFormat('sv-SE', {
                    timeZone: 'Asia/Shanghai',
                    year: 'numeric', month: '2-digit', day: '2-digit',
                  }).format(new Date());
                  download(
                    recommendationMarketCsv(sorted, run.conditions.window),
                    `今日推荐大盘_${date}.csv`,
                    'text/csv;charset=utf-8',
                  );
                  setNotice(`已导出 ${sorted.length} 款`);
                }}
              >
                <Download />
                导出 CSV
              </button>
            </div>
          </div>
          <div className="rec-rank-tabs" role="group" aria-label="排行标准">
            {RANK_OPTIONS.map((option) => (
              <button
                type="button"
                key={option.value}
                aria-pressed={criterion === option.value}
                onClick={() => changeCriterion(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="rec-sortbar">
            <span>
              {criterionLabel(criterion)} ·{' '}
              {windowLabel(displayConditions.window)}
              <small>
                {criterion === 'newOnRank'
                  ? '上榜标记，非首次日期'
                  : '区间按下限，缺数排后'}
              </small>
            </span>
            <button
              type="button"
              onClick={() =>
                setDirection(direction === 'desc' ? 'asc' : 'desc')
              }
              aria-label="切换排序方向"
            >
              <ArrowDownUp />
              {direction === 'desc' ? '从高到低' : '从低到高'}
            </button>
          </div>
          <HistoryRangeControls
            value={historyRange}
            onChange={setHistoryRange}
            status={historyStatus}
            loading={historyState.isFetching}
            error={
              historyState.isError ? `历史读取失败：${historyState.error}` : ''
            }
            onRetry={historyState.retry}
          />
          {dirty && (
            <div className="rec-warning">
              条件已修改 · 未生效
              <button
                type="button"
                className="rec-secondary"
                onClick={() => generate()}
              >
                <RefreshCw />
                按当前条件重新生成
              </button>
            </div>
          )}
          {run && !availableWindows.includes(displayConditions.window) && (
            <div className="rec-warning">
              本批无{windowLabel(displayConditions.window)}指标 · 大盘为空
              {availableWindows.length
                ? ` · 可用：${availableWindows.map(windowLabel).join('、')}`
                : ''}
            </div>
          )}
          {run && (
            <details className="rec-scope">
              <summary>筛选口径与数据范围</summary>
              <span>
                {collectionCategoryLabel(run.data?.collection) || displayConditions.category || '全部类目'} · 商品价格{' '}
                {displayConditions.min === ''
                  ? '不限'
                  : `¥${displayConditions.min}`}
                —
                {displayConditions.max === ''
                  ? '不限'
                  : `¥${displayConditions.max}`}
                {' '}· 按卡片商品价格带完整落入
              </span>
              <span>
                {windowDates.length
                  ? `已提供的统计范围：${windowDates.join('；')}`
                  : '统计起止日期待核'}
              </span>
              {(filtered.diagnostics.missingPrice > 0 ||
                filtered.diagnostics.uncertainPrice > 0 ||
                filtered.diagnostics.excludedFlagship > 0 ||
                displayConditions.excludeFlagship ||
                matched.some((item: Candidate) => {
                  const w = item.row.compassWindows?.[displayConditions.window]?.window;
                  return !w?.begin || !w?.end;
                }) || windowDates.length > 1) && <span>
                {filtered.diagnostics.missingPrice > 0 &&
                  ` ${filtered.diagnostics.missingPrice} 款缺商品价格（不计 0）；`}
                {filtered.diagnostics.uncertainPrice > 0 &&
                  ` ${filtered.diagnostics.uncertainPrice} 款价格区间未完整落入；`}
                {filtered.diagnostics.excludedFlagship > 0 &&
                  ` 已排除 ${filtered.diagnostics.excludedFlagship} 款旗舰店；`}
                {displayConditions.excludeFlagship && ' 未知状态保留。'}
                {matched.some((item: Candidate) => {
                  const w =
                    item.row.compassWindows?.[displayConditions.window]?.window;
                  return !w?.begin || !w?.end;
                }) && ' 部分缺统计起止日期。'}
                {windowDates.length > 1 &&
                  ' 含多个统计日期。'}
              </span>}
            </details>
          )}
          {!run ? (
            <div className="rec-empty">
              <span className="rec-empty-icon">
                <Search />
              </span>
              <h3>
                {snapshot.data
                  ? '尚未生成推荐'
                  : '尚未载入商品数据'}
              </h3>
              <button
                type="button"
                className="rec-primary"
                onClick={() => generate()}
              >
                {snapshot.data ? '按当前条件生成' : '载入商品数据'}
                <ArrowRight />
              </button>
            </div>
          ) : !batch.length ? (
            <div className="rec-empty">
              <FolderCheck />
              <h3>
                {sorted.length
                  ? '这一排行的候选已看完'
                  : '当前条件下没有可确认匹配的商品'}
              </h3>
              {!sorted.length && (
                <p>
                  {[
                    `本批 ${filtered.diagnostics.total} 条商品。`,
                    filtered.diagnostics.excludedCategory > 0
                      ? `${filtered.diagnostics.excludedCategory} 款类目不符。`
                      : '',
                    filtered.diagnostics.missingPrice > 0
                      ? `${filtered.diagnostics.missingPrice} 款缺商品价格（不计 0）。`
                      : '',
                    filtered.diagnostics.uncertainPrice > 0
                      ? `${filtered.diagnostics.uncertainPrice} 款价格区间未完整落入。`
                      : '',
                    filtered.diagnostics.priceOutOfRange > 0
                      ? `${filtered.diagnostics.priceOutOfRange} 款价格超范围。`
                      : '',
                    filtered.diagnostics.excludedFlagship > 0
                      ? `${filtered.diagnostics.excludedFlagship} 款排除旗舰店。`
                      : '',
                    !snapshot.items.length && snapshot.data?.rows?.length
                      ? '本批商品均有已确认的禁入记录。'
                      : '',
                  ].join('')}
                </p>
              )}
              {!sorted.length && (conditions.min !== '' || conditions.max !== '') && (
                <button
                  type="button"
                  className="rec-secondary"
                  onClick={() => {
                    const next = { ...conditions, min: '', max: '' };
                    setConditions(next);
                    generate(next, '价格条件已清除。');
                  }}
                >
                  清除价格条件并重新生成
                </button>
              )}
              <button
                type="button"
                onClick={returnToCollection}
                className="rec-secondary"
              >
                重新采集或导入数据
              </button>
            </div>
          ) : (
            <>
              <div className="rec-product-grid">
                {batch.map((item, index) => (
                  <RecommendationProductCard
                    key={productKey(item.row)}
                    item={item}
                    window={displayConditions.window}
                    position={((session?.page ?? 1) - 1) * 6 + index + 1}
                    inPool={poolKeys.has(productKey(item.row))}
                    addToPool={{
                      disabled: dirty || isBlocked({ key: productKey(item.row) }),
                      onClick: () => addMarketItems([item]),
                    }}
                    onDetails={() => setFocus({ item, conditions: displayConditions, criterion })}
                    trend={(
                      <ProductHistoryCard
                        presentation="market"
                        productId={historyProductId(item.row)}
                        productName={String(item.row?.name ?? '')}
                        metric={criterion}
                        unit={HISTORY_METRIC_UNITS[criterion]}
                        rangeValue={historyRange}
                        currentValue={metricValue(
                          item.row,
                          criterion,
                          displayConditions.window,
                          displayConditions.priceBasis,
                          displayConditions.includeBand,
                        )}
                        currentRawText={historyRawText(
                          item.row,
                          criterion,
                          displayConditions.window,
                        )}
                        histories={
                          historyState.historiesByProduct.get(
                            historyProductId(item.row),
                          ) ?? []
                        }
                        verifiedSignatures={historyState.verifiedSignatures}
                        loading={historyState.isLoading}
                        issue={historyState.scopeIssue}
                        error={historyState.isError ? historyState.error : ''}
                        onRetry={historyState.retry}
                        followup={
                          historyState.followups.get(historyProductId(item.row)) ??
                          null
                        }
                        followupLoading={historyState.followupLoading}
                        followupError={historyState.followupError}
                        followupSaving={historyState.isSavingFollowup}
                        followupSaveError={historyState.saveError}
                        followupNotice={
                          historyState.savedFollowup &&
                          historyState.savedFollowup.productId ===
                            historyProductId(item.row)
                            ? `已保存「${historyState.savedFollowup.status}」，记录时间 ${
                                historyState.savedFollowup.updatedAt ?? '待核'
                              }`
                            : ''
                        }
                        onSaveFollowup={historyState.saveFollowup}
                        onRetryFollowup={historyState.followupRetry}
                      />
                    )}
                  />
                ))}
              </div>
              <div className="rec-batch-actions">
                <div>
                  <small>
                    第 {session?.page ?? 1} 批 · {batch.length} 款 · 尚有{' '}
                    {remaining} 款未看
                  </small>
                </div>
                <button
                  type="button"
                  className="rec-secondary"
                  disabled={dirty || !remaining}
                  onClick={advance}
                >
                  <RefreshCw />
                  不参考，换一批
                </button>
                <button
                  type="button"
                  className="rec-primary"
                  disabled={dirty || marketAddableCount === 0}
                  onClick={() => addMarketItems(batch)}
                >
                  <Check />
                  {marketAddableCount ? `本批 ${marketAddableCount} 款加入小盘` : '本批无可新增商品'}
                </button>
              </div>
            </>
          )}
        </section>
        </SelectionTabs.Content>
        <SelectionTabs.Content value="pool" forceMount hidden={selectionView !== 'pool'} className="rec-selection-panel">
          {pool.length > 0 ? (
            <>
              <div className="rec-compare-toolbar">
                <label className="rec-pool-search">
                  <Search />
                  <input
                    aria-label="搜索小盘商品"
                    placeholder="搜索商品或店铺"
                    value={poolSearch}
                    onChange={(event) => setPoolSearch(event.target.value)}
                  />
                </label>
                <details className="rec-pool-refine">
                  <summary>
                    细筛条件 <SlidersHorizontal />
                  </summary>
                  <div>
                    <label>
                      销量下限
                      <input
                        type="number"
                        min="0"
                        aria-label="小盘销量下限"
                        placeholder="不限"
                        value={poolQty}
                        onChange={(event) => setPoolQty(event.target.value)}
                      />
                    </label>
                    <label>
                      GMV 下限
                      <input
                        type="number"
                        min="0"
                        aria-label="小盘GMV下限"
                        placeholder="不限"
                        value={poolGmv}
                        onChange={(event) => setPoolGmv(event.target.value)}
                      />
                    </label>
                  </div>
                </details>
              </div>
              {visiblePool.length ? (
                <div className="rec-compare-scroll" role="region" aria-label="小盘商品对比，可横向滚动" tabIndex={0}>
                  <table className="rec-compare-table" aria-label="小盘商品对比">
                    <thead>
                      <tr>
                        <th scope="col">商品</th>
                        <th scope="col">统计窗口</th>
                        <th scope="col">价格带</th>
                        <th scope="col">支付金额</th>
                        <th scope="col">原榜排名／变化</th>
                        <th scope="col">备注</th>
                        <th scope="col">纳入报告</th>
                        <th scope="col">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visiblePool.map((entry) => {
                        const { item } = entry;
                        const name = String(item.row.name);
                        const blocked = isBlocked(entry);
                        const display = getRankProductDisplay(item.row, entry.conditions.window);
                        return (
                          <tr key={entry.key}>
                            <th scope="row">
                              <button
                                type="button"
                                className="rec-compare-product"
                                onClick={() => setFocus({
                                  item,
                                  conditions: entry.conditions,
                                  criterion: entry.criterion,
                                  aiSpeech: entry.aiSpeech, aiJudgment: entry.aiJudgment,
                                  aiDecision: entry.aiDecision, aiReason: entry.aiReason,
                                  aiNextStep: entry.aiNextStep,
                                })}
                              >
                                {name}
                              </button>
                              <small>{display.shopName || '店铺未提供'}</small>
                            </th>
                            <td>
                              {display.period.label}
                              <small>
                                {display.period.begin && display.period.end
                                  ? display.period.begin === display.period.end
                                    ? display.period.begin
                                    : `${display.period.begin} 至 ${display.period.end}`
                                  : '起止日期未提供'}
                              </small>
                            </td>
                            <td>{display.priceBandText}</td>
                            <td>{display.gmvText}</td>
                            <td>{display.rankText}<small>{display.rankChangeText}</small></td>
                            <td>
                              <Textarea
                                className="rec-compare-note"
                                rows={2}
                                maxLength={1200}
                                aria-label={`备注 ${name}`}
                                placeholder="添加备注"
                                value={entry.note}
                                onChange={(event) => updatePool(entry.key, { note: event.target.value })}
                              />
                            </td>
                            <td className="rec-compare-include">
                              <input
                                type="checkbox"
                                aria-label={`报告纳入 ${name}`}
                                checked={entry.included && !blocked}
                                disabled={blocked}
                                onChange={(event) => updatePool(entry.key, { included: event.target.checked })}
                              />
                              {blocked && <small>已确认禁入</small>}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="rec-icon-button"
                                aria-label={`移出小盘 ${name}`}
                                onClick={() => persisted(poolSnapshotRef.current.filter((item) => item.key !== entry.key))}
                              >
                                <X />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rec-selection-empty">
                  <p>{invalidPoolFilter ? '销量与 GMV 下限需为非负数。' : '无符合细筛条件的商品。'}</p>
                  <button
                    type="button"
                    className="rec-secondary"
                    onClick={() => {
                      setPoolSearch('');
                      setPoolQty('');
                      setPoolGmv('');
                    }}
                  >
                    清除细筛
                  </button>
                </div>
              )}
              <div className="rec-compare-footer">
                <p>
                  {reportEntries.length} 款纳入报告
                  {pool.length !== visiblePool.length && ` · ${pool.length - visiblePool.length} 款被细筛隐藏`}
                </p>
                <button
                  type="button"
                  className="rec-primary"
                  disabled={!reportEntries.length}
                  onClick={createReport}
                >
                  <FileText />生成详细选品报告<ArrowRight />
                </button>
              </div>
            </>
          ) : (
            <div className="rec-selection-empty">
              <p>小盘暂无商品</p>
              <button
                type="button"
                className="rec-secondary"
                onClick={() => snapshot.data ? goToSection('market', true) : returnToCollection()}
              >
                {snapshot.data ? '去大盘挑商品' : '先导入商品数据'}<ArrowRight />
              </button>
            </div>
          )}
        </SelectionTabs.Content>
      </SelectionTabs.Root>
      <HistoryArchivePanel
        snapshot={snapshot}
        onArchived={() => {
          void queryClient.invalidateQueries({
            queryKey: ['selection-history', 'query'],
          });
          void queryClient.invalidateQueries({
            queryKey: ['selection-history', 'batches'],
          });
        }}
      />
      <dialog
        ref={detailDialog}
        className="rec-detail-dialog"
        aria-labelledby="rec-detail-title"
        onClose={() => setFocus(null)}
      >
        {focus && focusDisplay && (
          <>
            <header className="rec-dialog-header">
              <div>
                <h2 id="rec-detail-title">{focus.item.row.name}</h2>
              </div>
              <button
                type="button"
                className="rec-icon-button"
                aria-label="关闭单品详情"
                onClick={() => detailDialog.current?.close()}
              >
                <X />
              </button>
            </header>
            <div className="rec-detail-body">
              <div className="rec-detail-overview">
                <div className="rec-detail-image">
                  <RankProductThumb
                    display={focusDisplay}
                    alt={focus.item.row.name}
                  />
                </div>
                <div>
                  <p>
                    {focus.item.row.category || '类目待核'} ·{' '}
                    {focusDisplay.shopName || '店铺待核'}
                  </p>
                  <RankPriceBand display={focusDisplay} />
                  <RankProductId display={focusDisplay} />
                </div>
              </div>
              <section>
                <h3>{focus.aiJudgment ? '运营选品判断' : focus.aiSpeech ? 'AI 推荐话术' : '入选依据'}</h3>
                <p>{focus.aiJudgment || focus.aiSpeech || facts(focus.item, focus.conditions, focus.criterion)}</p>
              </section>
              {focus.aiDecision && (
                <section>
                  <h3>跟进判断 · {focus.aiDecision}</h3>
                  {focus.aiReason && <p>{focus.aiReason}</p>}
                  {focus.aiNextStep && (
                    <p className="rec-pending">待验证：{focus.aiNextStep}</p>
                  )}
                </section>
              )}
              <RankProductDetailPanel display={focusDisplay} />
              {focus.batchKey && aiBatch && (
                <section>
                  {aiTrend.renderRowTrend(
                    focus.item.row,
                    String(focus.item.row.name ?? ''),
                  )}
                </section>
              )}
              <section>
                <h3>已有证据与待核项</h3>
                {(focus.item.v03Clues?.signals ?? []).map((line: string) => (
                  <p key={line}>{line}</p>
                ))}
                {(focus.item.v03Clues?.risks ?? []).map((line: string) => (
                  <p className="rec-risk" key={line}>
                    {line}
                  </p>
                ))}
                <p className="rec-risk">
                  {focus.item.v03Rule?.missingFields?.length
                    ? `缺少：${focus.item.v03Rule.missingFields.join('、')}。`
                    : '缺项待核。'}
                  {focus.item.flagship == null ? '旗舰店状态待核。' : ''}
                </p>
              </section>
              <section>
                <h3>近7天逐日数据</h3>
                <p>按自然日补采 · 独立于排行窗口</p>
                {observedWeekTrend(focus.item.row).length ? (
                  <div style={{ overflowX: 'auto' }}>
                    <table className="rec-daily-table">
                      <thead>
                        <tr>
                          <th>日期</th>
                          <th>GMV</th>
                          <th>销量</th>
                          <th>带货视频</th>
                        </tr>
                      </thead>
                      <tbody>
                        {observedWeekTrend(focus.item.row).map((point) => (
                          <tr key={point.date}>
                            <td>{point.date}</td>
                            <td>{formatMetric(point.gmv, 'gmv')}</td>
                            <td>{formatMetric(point.qty, 'qty')}</td>
                            <td>{formatMetric(point.videos, 'videos')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="rec-risk">
                    未采到逐日数据 · 趋势待核
                  </p>
                )}
              </section>
              {focusPool && (
                <label className="rec-note-field">
                  细筛意见 / 下一步
                  <textarea
                    rows={3}
                    maxLength={1200}
                    placeholder="备注"
                    value={focusPool.note}
                    onChange={(event) =>
                      updatePool(focusPool.key, { note: event.target.value })
                    }
                  />
                </label>
              )}
              <div className="rec-detail-actions">
                <button
                  type="button"
                  className="rec-primary"
                  disabled={!focusedCurrent}
                  onClick={() => openLegacy('evidence', focusedCurrent!)}
                >
                  核实同款与选品证据
                </button>
                <button
                  type="button"
                  className="rec-secondary"
                  disabled={!focusedCurrent}
                  onClick={() => openLegacy('review', focusedCurrent!)}
                >
                  商品自检
                </button>
              </div>
              {!focusedCurrent && (
                <p className="rec-risk">
                  已选快照 · 载入数据后可修改
                </p>
              )}
            </div>
          </>
        )}
      </dialog>
      <dialog
        ref={reportDialog}
        className={`rec-report-dialog ${isServiceReport(report?.serviceReport) ? 'rec-report-dialog-v2' : ''}`}
        aria-labelledby="rec-report-title"
        onClose={() => {
          stopPoolAnalysis();
          setPoolAiMessage('');
          setConfirmPoolReport(false);
          setReport(null);
          setReportHistory(false);
          setConfirmClearReports(false);
        }}
      >
        <header className="rec-dialog-header">
          <div>
            <h2 id="rec-report-title">
              {reportHistory ? '已保存的选品报告' : report?.title}
            </h2>
          </div>
          <button
            type="button"
            className="rec-icon-button"
            aria-label="关闭报告"
            onClick={() => reportDialog.current?.close()}
          >
            <X />
          </button>
        </header>
        {reportHistory ? (
          <>
            <div className="rec-report-actions">
              {confirmClearReports && (
                <p id="rec-report-clear-note" className="rec-report-status">
                  将清空本浏览器保存的 {reports.length} 份报告，无法撤销。已下载的文件不受影响。
                </p>
              )}
              <button
                type="button"
                className="rec-secondary"
                disabled={!reports.length}
                aria-expanded={confirmClearReports}
                onClick={() => {
                  setConfirmClearReports(!confirmClearReports);
                  setReportHistoryNotice('');
                }}
              >
                {confirmClearReports ? '取消' : '清空报告记录'}
              </button>
              {confirmClearReports && (
                <button
                  type="button"
                  className="rec-primary"
                  aria-describedby="rec-report-clear-note"
                  onClick={clearReportHistory}
                >
                  确认清空
                </button>
              )}
              <span role="status" className="rec-report-status">
                {reportHistoryNotice}
              </span>
            </div>
            <div className="rec-report-history">
              {reports.length ? (
                reports.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => {
                      setReport(entry);
                      setReportHistory(false);
                    }}
                  >
                    <FileText />
                    <span>
                      <b>{entry.title}</b>
                      <small>{dateLabel(entry.createdAt)}</small>
                    </span>
                    <ChevronRight />
                  </button>
                ))
              ) : (
                <p>暂无已保存报告</p>
              )}
            </div>
          </>
        ) : confirmPoolReport && report?.poolModules ? (
          <section className="pool-report-confirm" aria-labelledby="pool-report-confirm-title">
            <h3 id="pool-report-confirm-title">确认分析本次勾选的 {report.poolModules.rules.items.length} 款商品？</h3>
            <p>确认后生成规则报告；若已配置模型，将向该服务发送勾选商品的标题、类目与榜单证据生成探索建议，不发送店铺、备注或站内 ID。未配置或调用失败时只保留规则报告。</p>
            <details className="pool-report-confirm-items">
              <summary>检查本次勾选的商品</summary>
              <ol>{report.poolModules.rules.items.map((item, index) => <li key={index}>{item.name}</li>)}</ol>
            </details>
            <div className="pool-report-confirm-actions">
              <button type="button" className="rec-secondary" onClick={() => reportDialog.current?.close()}>返回小盘</button>
              <button type="button" className="rec-primary" onClick={() => {
                setConfirmPoolReport(false);
                void startPoolAnalysis(report);
              }}>确认选品并生成报告</button>
            </div>
          </section>
        ) : (
          report && (
            <>
              <div className="rec-report-actions">
                <button
                  type="button"
                  className="rec-primary"
                  disabled={poolAiRunning}
                  onClick={saveReport}
                >
                  <Check />
                  {reports.some((entry) => entry.id === report.id)
                    ? '更新已保存报告'
                    : report.poolModules && !report.poolModules.analysis ? '保存规则报告' : '保存报告'}
                </button>
                <button
                  type="button"
                  className="rec-secondary"
                  disabled={poolAiRunning}
                  onClick={() =>
                    download(
                      report.poolModules && isServiceReport(report.serviceReport)
                        ? poolModulesMarkdown(report.markdown, report.poolModules, report.serviceReport.details)
                        : report.markdown,
                      `选品报告_${report.createdAt.slice(0, 10)}.md`,
                    )
                  }
                >
                  <Download />
                  {report.poolModules && !report.poolModules.analysis ? '下载规则报告' : '下载报告'}
                </button>
                {report.poolModules && (
                  <button type="button" className="rec-secondary" onClick={() => {
                    const title = reportDialog.current?.querySelector<HTMLElement>('#pool-report-ai-title');
                    title?.focus({ preventScroll: true });
                    title?.scrollIntoView({ block: 'start' });
                  }}>
                    {poolAiRunning ? 'AI 发散分析 · 生成中' : report.poolModules.analysis ? '查看 AI 发散分析' : '查看 AI 分析状态'}
                  </button>
                )}
                <span role="status" className="rec-report-status">
                  {notice}
                </span>
              </div>
              {isServiceReport(report.serviceReport) ? (() => {
                const serviceReport = report.serviceReport;
                const rulesView = (
                  <ServiceReportView
                    report={serviceReport}
                    onDownloadDetails={() => download(
                      serviceReportCsv(serviceReport),
                      `选品商品明细_${report.createdAt.slice(0, 10)}.csv`,
                      'text/csv;charset=utf-8',
                    )}
                  />
                );
                return report.poolModules ? (
                  <>
                    <section className="pool-report-module" aria-labelledby="pool-report-rule-title">
                      <header className="pool-report-module-head">
                        <h3 id="pool-report-rule-title" tabIndex={-1}>一、{POOL_RULE_TITLE}</h3>
                        <p>只呈现可核对的筛选规则、入选依据及本次样本事实。</p>
                      </header>
                      <PoolReportRuleBasis rules={report.poolModules.rules} />
                      {rulesView}
                    </section>
                    <PoolReportAiPanel
                      analysis={report.poolModules.analysis}
                      details={serviceReport.details}
                      running={poolAiRunning}
                      message={poolAiMessage}
                      onRetry={() => void startPoolAnalysis(report)}
                      onStop={() => {
                        stopPoolAnalysis();
                        setPoolAiMessage('已停止等待 AI 分析，可重新生成。');
                      }}
                    />
                  </>
                ) : rulesView;
              })() : (
                <article className="rec-report-content">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {report.markdown}
                  </ReactMarkdown>
                </article>
              )}
              <section className="rec-report-followup">
                <h3>客户报价与上线决定</h3>
                {(report.entries ?? []).map((entry) => (
                  <div key={entry.key}>
                    <span>{entry.item.row.name}</span>
                    <button
                      type="button"
                      onClick={() => openLegacy('quote', entry.item)}
                    >
                      客户报价
                    </button>
                    <button
                      type="button"
                      onClick={() => openLegacy('decision', entry.item)}
                    >
                      保存决定
                    </button>
                  </div>
                ))}
              </section>
            </>
          )
        )}
      </dialog>
      </div>
      <div className="studio-content" hidden={workspaceView !== 'setup'} inert={workspaceView !== 'setup'}>
        <CollectorSetupPanel panelRef={collectorSetupRef} onBack={returnToCollection} />
      </div>
      <div className="studio-content" hidden={workspaceView !== 'schedule'} inert={workspaceView !== 'schedule'}>
        <ScheduledCollectionPanel active={workspaceView === 'schedule'} panelRef={scheduledCollectionRef}
          directoryRequest={directoryRequest} onOpenSetup={openCollectorSetup} onOpenAuthorization={returnToCollection} />
      </div>
    </main>
  );
}
