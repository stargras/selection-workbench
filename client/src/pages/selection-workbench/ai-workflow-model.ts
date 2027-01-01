/**
 * Pure AI-workflow contracts and validation. No React, DOM, storage, clock or
 * network side effects.
 *
 * Two identities stay apart on purpose:
 * - the batch key is the real import revision (snapshot.dataImportRevision);
 * - a history evidence id is the real full product id (`row.productId`), never
 *   the source-qualified aggregate key used for local UI identity.
 */
import { productKey, type Candidate, type Criterion, type MetricWindow } from './recommendation-model';
import type { AiPick, Decision } from './ai-judgment';
import type { AiSelection, SummarizeHistory } from './ai-selection';
import type { Observation, Period } from './ai-history';
import type { WorkflowBatch } from './ai-workflow-controller';

const text = (value: unknown): string =>
  value === null || value === undefined ? '' : String(value).trim();

const DAY_MS = 86_400_000;

export function isSelectionWindow(value: unknown): value is MetricWindow {
  return ['realtime', 'day', 'week', 'month'].includes(text(value));
}

/** Real full product id; empty when the row has no product id at all. */
export function selectionProductId(item: Candidate | null | undefined): string {
  const raw = item?.row?.productId;
  return typeof raw === 'string' && /^\d{1,64}$/.test(raw.trim()) ? raw.trim() : '';
}

/** Identity used to match picks and history facts; full id first. */
export function selectionItemId(item: Candidate | null | undefined): string {
  const id = selectionProductId(item);
  return id || (item ? productKey(item.row) : '');
}

export interface SelectionBatchContext {
  name: string;
  category: string;
  window: MetricWindow;
  /** Actual source business date; empty when the source date is unconfirmed. */
  businessDate: string;
  /** Current cloud comparable-scope key; empty when the scope is unconfirmed. */
  scopeKey: string;
}

export type SelectionBatch = WorkflowBatch<Candidate, SelectionBatchContext>;

/** Facts come from the CURRENT cloud history/trend module, never a local copy. */
export type TrendFactKind = 'observation' | 'signal' | 'gap';

export interface TrendFact {
  key: string;
  id: string;
  scopeKey: string;
  window: MetricWindow;
  date: string;
  kind: TrendFactKind;
  label: string;
  valueText: string;
}

export interface TrendRequest extends Period {
  ids: string[];
  scopeKey: string;
  window: MetricWindow;
  signal: AbortSignal;
}

export interface TrendReview {
  decision: Decision;
  reason: string;
  nextStep: string;
  facts: TrendFact[];
}

export interface WorkflowSelection extends AiSelection {
  /** 只含真正拿到同口径有效观测的商品。 */
  trendReviews: Record<string, TrendReview>;
  historyNotice?: string;
  /** 已完成历史复核的完整商品ID。 */
  reviewedIds?: string[];
  /** 无有效同口径历史、保持本批已核实判断的完整商品ID。 */
  historyGapIds?: string[];
}

export interface SelectionSnapshotLike {
  dataImportRevision: number;
  data: { mode?: unknown } | null;
  items: readonly Candidate[];
}

/**
 * A loaded snapshot is usable as soon as the unique loader published data:
 * `data` is non-null, the import revision is a real positive integer and the
 * full item list is present. The collector connection state (`sourceReady`)
 * only describes the local service and never blocks an already loaded CSV.
 */
export function selectionBatchFromSnapshot(
  snapshot: SelectionSnapshotLike,
  context: SelectionBatchContext,
): SelectionBatch | null {
  const revision = snapshot.dataImportRevision;
  if (!Number.isSafeInteger(revision) || revision <= 0) return null;
  if (!snapshot.data) return null;
  const items = Array.isArray(snapshot.items) ? [...snapshot.items] : [];
  if (!items.length) return null;
  return { key: String(revision), ready: true, items, context };
}

/** Seven natural days ending on the source business date, that day included. */
export function selectionPeriod(businessDate: string): Period {
  const raw = text(businessDate);
  const end = Date.parse(`${raw}T00:00:00Z`);
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(raw) &&
    Number.isFinite(end) &&
    new Date(end).toISOString().slice(0, 10) === raw;
  if (!valid) throw new Error('本批业务日期待核，请核对采集数据。');
  return { begin: new Date(end - 6 * DAY_MS).toISOString().slice(0, 10), end: raw };
}

/** Non-throwing variant: an unknown source date never blocks the recommendation. */
export function trySelectionPeriod(businessDate: string): Period | null {
  try {
    return selectionPeriod(businessDate);
  } catch {
    return null;
  }
}

/**
 * Carry the verified same-batch review into pool, inquiry, report and details
 * without touching the verified index or the source metrics.
 */
export function pickForFollowup(
  pick: AiPick,
  selection: WorkflowSelection,
): AiPick {
  const review = selection.trendReviews[selectionItemId(pick.item)];
  if (!review) return pick;
  const evidence = review.facts.map(
    (fact) => fact.date + ' · ' + fact.label + '：' + fact.valueText,
  );
  return {
    ...pick,
    decision: review.decision,
    reason: review.reason,
    nextStep: review.nextStep,
    evidence: [...pick.evidence, ...evidence],
    analysis:
      pick.analysis +
      '\n历史复核：' + review.decision + '。' + review.reason +
      '\n待验证：' + review.nextStep + '\n' + evidence.join('\n'),
  };
}

export interface SelectionWorkflowDependencies {
  /** Existing paginated cloud snapshot reader limited to the batch scope. */
  loadHistory: (
    period: Period,
    signal: AbortSignal,
    context: SelectionBatchContext,
  ) => Promise<Observation[]>;
  /** Existing representative observations, gaps and stage signals. */
  loadTrendEvidence: (request: TrendRequest) => Promise<TrendFact[]>;
  /** 云端多日实时历史回答；缺省时沿用本地归档算法。 */
  summarizeHistory?: SummarizeHistory;
  /** Injectable for verification; production uses the real structured model. */
  ask?: (task: string, signal: AbortSignal) => Promise<Record<string, unknown>>;
}

const DECISIONS: readonly string[] = ['优先跟进', '继续观察', '暂缓'];

const NEW_CLAIM =
  /利润|毛利|毛利率|增长率|增速|增幅|投产比|ROI|转化率|评分|打分|上新数量|新增商品/i;

function prose(value: unknown, limit: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    throw new Error('历史复核返回的判断不完整。');
  }
  // Quantified observations render from source facts; the model writes prose.
  if (/\d|[零一二三四五六七八九十百千万亿]+\s*(?:%|％|元|件|次|条|倍)/.test(value)) {
    throw new Error('历史复核含有未核实的量化表述。');
  }
  if (NEW_CLAIM.test(value)) {
    throw new Error('历史复核不能新增利润、增长率、转化或评分结论。');
  }
  return value.trim();
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function comparableTrendFacts(
  facts: readonly TrendFact[],
  request: TrendRequest,
): TrendFact[] {
  if (!Array.isArray(facts)) throw new Error('历史证据读取失败。');
  const ids = new Set(request.ids);
  const seen = new Set<string>();
  return facts.filter((fact) => {
    if (
      !fact ||
      typeof fact.id !== 'string' ||
      !fact.id ||
      typeof fact.key !== 'string' ||
      !fact.key ||
      !['observation', 'signal', 'gap'].includes(fact.kind) ||
      typeof fact.label !== 'string' ||
      typeof fact.valueText !== 'string' ||
      !fact.valueText.trim() ||
      !ISO_DATE.test(fact.date)
    ) {
      throw new Error('历史证据字段待核。');
    }
    if (!ids.has(fact.id) || fact.scopeKey !== request.scopeKey || fact.window !== request.window) {
      return false;
    }
    if (fact.date < request.begin || fact.date > request.end) return false;
    if (seen.has(fact.key)) throw new Error('历史证据键重复，请核对快照。');
    seen.add(fact.key);
    return true;
  });
}

/**
 * Verify the structural review contract: full ids, complete coverage, enum
 * decisions, cited evidence ownership and gap disclosure.
 *
 * Only products with a real same-scope observation are reviewable. Products
 * without any valid observation keep the verified batch judgement: their echo
 * is still checked for id/coverage/enum, but never rewrites the pick and never
 * fails the review (a signal-only or gap-only history cannot lift or demote).
 */
export function readTrendReview(
  raw: Record<string, unknown>,
  picks: readonly AiPick[],
  facts: readonly TrendFact[],
  reviewed?: ReadonlySet<string> | readonly string[],
): Record<string, TrendReview> {
  if (!Array.isArray(raw.products) || raw.products.length !== picks.length) {
    throw new Error('历史复核未覆盖全部入选商品。');
  }
  const ids = new Set(picks.map((pick) => selectionItemId(pick.item)));
  const factMap = new Map(facts.map((fact) => [fact.key, fact]));
  const observed = new Set<string>(
    reviewed
      ? [...reviewed]
      : facts.filter((fact) => fact.kind === 'observation').map((fact) => fact.id),
  );
  const seen = new Set<string>();
  const reviews: Record<string, TrendReview> = Object.create(null);
  for (const value of raw.products) {
    if (!value || typeof value !== 'object') throw new Error('历史复核返回格式无效。');
    const item = value as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id : '';
    if (
      !id ||
      !ids.has(id) ||
      seen.has(id) ||
      typeof item.decision !== 'string' ||
      !DECISIONS.includes(item.decision) ||
      !Array.isArray(item.evidenceKeys)
    ) {
      throw new Error('历史复核商品或判断无法核对。');
    }
    seen.add(id);
    const cited: TrendFact[] = [];
    for (const key of item.evidenceKeys) {
      const fact = typeof key === 'string' ? factMap.get(key) : undefined;
      if (!fact || fact.id !== id) {
        throw new Error('历史复核引用了其他商品或不存在的证据。');
      }
      if (!cited.includes(fact)) cited.push(fact);
    }
    const own = facts.filter((fact) => fact.id === id);
    if (own.length && !cited.length) throw new Error('历史复核缺少判断依据。');
    if (own.some((fact) => fact.kind === 'gap') && !cited.some((fact) => fact.kind === 'gap')) {
      throw new Error('历史复核遗漏了缺采或缺指标证据。');
    }
    if (!observed.has(id)) continue;
    reviews[id] = {
      decision: item.decision as Decision,
      reason: prose(item.reason, 300),
      nextStep: prose(item.nextStep, 180),
      facts: cited,
    };
  }
  return reviews;
}

/** Metrics sent to the review; labels match the eight metric cards. */
export const SELECTION_METRIC_LABELS: ReadonlyArray<readonly [Criterion, string]> = [
  ['gmv', '支付金额'],
  ['qty', '成交件数'],
  ['clicks', '商品点击量'],
  ['videos', '带货视频数'],
  ['rank', '榜单排名'],
  ['rankChange', '排名变化原值'],
  ['price', '客单价'],
  ['newOnRank', '新上榜标记'],
];
