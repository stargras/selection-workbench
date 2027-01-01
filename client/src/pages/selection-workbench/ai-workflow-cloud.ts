/**
 * Read-only cloud adapter for the AI workflow.
 *
 * Only the current `historyApi.query` endpoint is used, with the same React
 * Query key/staleness as `useProductHistory`, so one cached response serves the
 * metric cards and the AI review. No PG, IndexedDB or localStorage copy of
 * history is created here and nothing is written.
 *
 * Scope rules: the batch scope is derived from the real projected observations
 * (`buildHistoryObservations`), a scope is comparable only when it is verified,
 * and every returned history is filtered by its exact `scopeKey`.
 */
import type { QueryClient } from '@tanstack/react-query';
import {
  HISTORY_METRICS,
  HISTORY_METRIC_LABELS,
  HISTORY_METRIC_UNITS,
  type HistoryMetric,
  type HistoryObservation,
  type HistoryQueryRequest,
  type HistoryQueryResponse,
  type HistoryRange,
  type HistoryScope,
  type HistoryValue,
  type HistorySignal,
  type ProductHistory,
} from '@shared/history.interface';
import { historyApi } from './history-api';
import { buildHistoryObservations } from './history-input-model';
import {
  chunkHistoryIds,
  isHistoryDate,
  scopeSignature,
  uniqueHistoryScopes,
} from './history-trend-model';
import type { RankBand } from './rank-product';
import { WINDOW_OPTIONS, availableMetricWindows, type MetricWindow } from './recommendation-model';
import type { RecommendationSnapshot } from './recommendation-bridge';
import {
  isSelectionWindow,
  selectionProductId,
  type SelectionBatch,
  type SelectionBatchContext,
  type SelectionWorkflowDependencies,
  type TrendFact,
  type TrendRequest,
} from './ai-workflow-model';
import { summarizeCloudHistory, type Observation, type Period } from './ai-history';

const CHUNK = 100;
/** Bounded parallelism: eight metrics times the id chunks, never unbounded. */
const CONCURRENCY = 3;

const text = (value: unknown): string =>
  value === null || value === undefined ? '' : String(value).trim();

const WINDOW_VALUES: readonly string[] = WINDOW_OPTIONS.map((option) => option.value);

function rangeOf(period: Period): HistoryRange {
  const begin = Date.parse(`${period.begin}T00:00:00+08:00`);
  const end = Date.parse(`${period.end}T00:00:00+08:00`);
  if (!Number.isFinite(begin) || !Number.isFinite(end) || end < begin) return 'custom';
  const days = Math.round((end - begin) / 86_400_000) + 1;
  if (days === 1) return 'intraday';
  return days === 7 ? 'seven-days' : 'custom';
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

function combineSignals(querySignal: AbortSignal, signal: AbortSignal): AbortSignal {
  const anyOf = (
    AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }
  ).any;
  if (typeof anyOf === 'function') return anyOf([querySignal, signal]);
  return signal.aborted ? signal : querySignal;
}

/** Real bounds only: the original text wins, a midpoint is never produced. */
function bandText(value: HistoryValue | null | undefined): string {
  const raw = typeof value?.raw === 'string' ? value.raw.trim() : '';
  if (raw) return raw;
  const lo = typeof value?.lo === 'number' && Number.isFinite(value.lo) ? value.lo : null;
  const hi = typeof value?.hi === 'number' && Number.isFinite(value.hi) ? value.hi : null;
  if (lo === null && hi === null) return '';
  if (lo !== null && hi !== null) return lo === hi ? String(lo) : lo + '–' + hi;
  return lo !== null ? lo + '（下界）' : (hi as number) + '（上界）';
}

function bandOf(value: HistoryValue | null | undefined): RankBand | null {
  if (!value) return null;
  const lo = typeof value.lo === 'number' && Number.isFinite(value.lo) ? value.lo : null;
  const hi = typeof value.hi === 'number' && Number.isFinite(value.hi) ? value.hi : null;
  if (lo === null || hi === null || hi < lo) return null;
  return { lo, hi };
}

export interface SelectionContextResult {
  /** Null only when the batch has no single real statistical window. */
  context: SelectionBatchContext | null;
  /** Short status of what is still unconfirmed; empty when fully usable. */
  issue: string;
  observations: HistoryObservation[];
}

/**
 * Real batch context: the unique source window, the source business date, the
 * real category and the exact verified scope key. Manual conditions, import
 * time and system date never fill a missing value.
 */
export function selectionContextFromSnapshot(
  snapshot: RecommendationSnapshot,
): SelectionContextResult {
  const data = snapshot.data;
  if (!data) return { context: null, issue: '本批数据尚未载入', observations: [] };
  const observations = buildHistoryObservations(data);
  const windows = observations.length
    ? [...new Set(observations.map((item) => text(item.scope.windowKey)))].filter(
        (value) => WINDOW_VALUES.includes(value),
      )
    : availableMetricWindows(data.rows ?? []);
  if (windows.length !== 1) {
    return { context: null, issue: '本批统计窗口待核', observations };
  }
  const window = windows[0] as MetricWindow;
  const inWindow = observations.filter((item) => item.scope.windowKey === window);
  const verified = uniqueHistoryScopes(inWindow, window).filter(
    (scope) => scope.verification === 'verified',
  );
  const dateValues = [...new Set(inWindow.map((item) => text(item.businessDate)).filter(Boolean))];
  const categories = [...new Set(inWindow.map((item) => text(item.scope.category)).filter(Boolean))];
  const keys = [...new Set(verified.map(scopeSignature))];
  const issue = !dateValues.length
    ? '本批源业务日期待核'
    : dateValues.length > 1
      ? '本批源业务日期存在多个取值，待核'
      : !keys.length
        ? '本批可比口径待核'
        : keys.length > 1
          ? '本批存在多个可比口径，待核'
          : '';
  const context: SelectionBatchContext = {
    name: text(data.name) || text(data.collection?.name) || '本批采集',
    category:
      text(verified[0]?.category) ||
      (categories.length === 1 ? categories[0] : '本批商品类目待核'),
    window,
    businessDate: dateValues.length === 1 ? dateValues[0] : '',
    scopeKey: keys.length === 1 ? keys[0] : '',
  };
  return { context, issue, observations };
}

function historyFacts(
  history: ProductHistory,
  metric: HistoryMetric,
  request: TrendRequest,
): TrendFact[] {
  const productId = text(history.productId);
  const scopeKey = text(history.scopeKey);
  if (!productId || !scopeKey) return [];
  const label = HISTORY_METRIC_LABELS[metric] + '（' + HISTORY_METRIC_UNITS[metric] + '）';
  const facts: TrendFact[] = [];
  const base = {
    id: productId,
    scopeKey,
    window: request.window,
    kind: 'observation' as const,
  };
  for (const point of history.points) {
    const date = text(point?.date);
    if (!isHistoryDate(date)) continue;
    const at = text(point.at);
    const key = productId + '|' + scopeKey + '|' + metric + '|' + date + '|' + at;
    const valueText = bandText(point.value);
    const reason = text(point.missingReason);
    if (point.snapshotId && valueText) {
      facts.push({ ...base, key: 'obs|' + key, date, label, valueText });
    } else {
      const detail =
        valueText && reason && !reason.includes(valueText)
          ? reason + '；原文「' + valueText + '」'
          : reason || (valueText ? '原文「' + valueText + '」' : '未取到该日观测');
      facts.push({
        ...base,
        key: 'gap|' + key,
        kind: 'gap',
        date,
        label: label + '缺项',
        valueText: detail,
      });
    }
    if (point.dayEndPending) {
      facts.push({
        ...base,
        key: 'gap|' + key + '|dayEnd',
        kind: 'gap',
        date,
        label: label + '日终',
        valueText: reason || '末批未确认，日代表待核',
      });
    }
  }
  const signal: HistorySignal | undefined = history.signal;
  const signalDate = signal && isHistoryDate(text(signal.end)) ? text(signal.end) : '';
  if (signal && signalDate) {
    const stamp = text(signal.start) + '|' + text(signal.end);
    if (text(signal.coverage)) {
      facts.push({
        ...base,
        key: 'signal|' + productId + '|' + scopeKey + '|' + metric + '|coverage|' + stamp,
        kind: 'signal',
        date: signalDate,
        label: label + '覆盖',
        valueText: text(signal.coverage),
      });
    }
    const stage = [text(signal.stageClue), text(signal.direction)].filter(Boolean).join('；');
    if (signal.comparableDays > 0 && stage) {
      facts.push({
        ...base,
        key: 'signal|' + productId + '|' + scopeKey + '|' + metric + '|stage|' + stamp,
        kind: 'signal',
        date: signalDate,
        label: label + '阶段线索',
        valueText: stage,
      });
    }
  }
  return facts;
}

/**
 * `queryClient` is the page's client, so the same `useProductHistory` cache key
 * is reused (30s fresh, 5min retained, no retry). `batch` supplies the frozen
 * ids, `observations` the exact verified scopes of the loaded snapshot.
 */
export function createCloudWorkflowDependencies(
  queryClient: QueryClient,
  batch?: SelectionBatch | null,
  observations?: readonly HistoryObservation[],
): SelectionWorkflowDependencies {
  let projection: HistoryObservation[] | null = null;
  const projected = (): HistoryObservation[] => {
    if (projection) return projection;
    projection = observations
      ? [...observations]
      : batch
        ? buildHistoryObservations({ rows: batch.items.map((item) => item.row) })
        : [];
    return projection;
  };
  const scopesFor = (windowKey: string): HistoryScope[] =>
    uniqueHistoryScopes(projected(), windowKey);
  const expectedKeys = (windowKey: string): string[] => {
    const verified = scopesFor(windowKey)
      .filter((scope) => scope.verification === 'verified')
      .map(scopeSignature);
    if (verified.length) return verified;
    const fallback = text(batch?.context.scopeKey);
    return fallback ? [fallback] : [];
  };
  const requestScopes = (windowKey: string, keys: readonly string[]): HistoryScope[] =>
    scopesFor(windowKey).filter((scope) => keys.includes(scopeSignature(scope)));
  const batchIds = (): string[] => {
    if (!batch) return [];
    const ids = batch.items.map((item) => selectionProductId(item)).filter(Boolean);
    return [...new Set(ids)];
  };

  async function readChunk(
    ids: string[],
    metric: HistoryMetric,
    period: Period,
    range: HistoryRange,
    windowKey: string,
    scopes: HistoryScope[],
    signal: AbortSignal,
  ): Promise<HistoryQueryResponse> {
    const body: HistoryQueryRequest = {
      productIds: ids,
      start: period.begin,
      end: period.end,
      range,
      metric,
      windowKey,
      scopes,
    };
    const scopeKeys = scopes.map(scopeSignature).join('|');
    return queryClient.fetchQuery({
      queryKey: [
        'selection-history',
        'query',
        ids,
        scopeKeys,
        range,
        period.begin,
        period.end,
        metric,
        windowKey,
      ],
      queryFn: ({ signal: querySignal }) =>
        historyApi.query(body, combineSignals(querySignal, signal)),
      retry: false,
      staleTime: 30_000,
      gcTime: 300_000,
    });
  }

  const loadHistory = async (
    period: Period,
    signal: AbortSignal,
    context: SelectionBatchContext,
  ): Promise<Observation[]> => {
    signal.throwIfAborted();
    const keys = expectedKeys(context.window);
    const ids = batchIds();
    if (!keys.length || !ids.length) return [];
    const range = rangeOf(period);
    const scopes = requestScopes(context.window, keys);
    const chunks = chunkHistoryIds(ids, CHUNK);
    const tasks = (['gmv', 'qty'] as const).flatMap((metric) =>
      chunks.map((chunkIds) => ({ metric, ids: chunkIds })),
    );
    const responses = await mapLimit(tasks, CONCURRENCY, async (task) => ({
      metric: task.metric,
      data: await readChunk(task.ids, task.metric, period, range, context.window, scopes, signal),
    }));
    interface Merged {
      scope: HistoryScope;
      productId: string;
      date: string;
      at: string;
      gmv: RankBand | null;
      qty: RankBand | null;
      gap: string;
      dayEndPending: boolean;
    }
    const merged = new Map<string, Merged>();
    for (const { metric, data } of responses) {
      for (const history of data.histories) {
        if (!keys.includes(history.scopeKey)) continue;
        if (history.scope.windowKey !== context.window) continue;
        const productId = text(history.productId);
        if (!productId) continue;
        for (const point of history.points) {
          const date = text(point?.date);
          if (!isHistoryDate(date)) continue;
          const at = text(point.at);
          const key = history.scopeKey + '|' + productId + '|' + date + '|' + at;
          const entry: Merged = merged.get(key) ?? {
            scope: history.scope,
            productId,
            date,
            at,
            gmv: null,
            qty: null,
            gap: '',
            dayEndPending: false,
          };
          const band = point.snapshotId ? bandOf(point.value) : null;
          if (band) entry[metric] = band;
          else {
            // 缺采/缺指标原文保留；不补零、不当作下榜。
            const raw = bandText(point.value);
            const reason = text(point.missingReason);
            const detail = raw && reason
              ? reason + '；原文「' + raw + '」'
              : reason || (raw ? '原文「' + raw + '」' : '未取到该时点观测');
            entry.gap = entry.gap ? entry.gap + '；' + detail : detail;
          }
          // 末批未确认只标记日终待核，不当成官方日终完整。
          if (point.dayEndPending) entry.dayEndPending = true;
          merged.set(key, entry);
        }
      }
    }
    const records: Observation[] = [];
    for (const entry of merged.values()) {
      if (!entry.gmv && !entry.qty && !entry.gap) continue;
      if (!isSelectionWindow(entry.scope.windowKey)) continue;
      records.push({
        key:
          scopeSignature(entry.scope) + '|' + entry.date + '|' + entry.productId + '|' + entry.at,
        id: entry.productId,
        category: text(entry.scope.category),
        source: text(entry.scope.source),
        zone: text(entry.scope.timeZone),
        window: entry.scope.windowKey,
        begin: entry.date,
        end: entry.date,
        gmv: entry.gmv,
        qty: entry.qty,
        cutoff: entry.at,
        scopeKey: scopeSignature(entry.scope),
        gap: entry.gap,
        dayEndPending: entry.dayEndPending,
      });
    }
    signal.throwIfAborted();
    return records;
  };

  const loadTrendEvidence = async (request: TrendRequest): Promise<TrendFact[]> => {
    request.signal.throwIfAborted();
    const keys = expectedKeys(request.window).filter((key) => key === request.scopeKey);
    if (!keys.length) throw new Error('本批可比口径待核，未读取历史证据。');
    const range = rangeOf(request);
    const scopes = requestScopes(request.window, keys);
    const chunks = chunkHistoryIds(request.ids, CHUNK);
    const tasks: Array<{ metric: HistoryMetric; ids: string[] }> = [];
    for (const metric of HISTORY_METRICS) {
      for (const ids of chunks) tasks.push({ metric, ids });
    }
    const responses = await mapLimit(tasks, CONCURRENCY, async (task) => ({
      metric: task.metric,
      data: await readChunk(
        task.ids,
        task.metric,
        request,
        range,
        request.window,
        scopes,
        request.signal,
      ),
    }));
    const core: TrendFact[] = [];
    const extras: TrendFact[] = [];
    const seen = new Set<string>();
    for (const { metric, data } of responses) {
      for (const history of data.histories) {
        if (!keys.includes(history.scopeKey) || !request.ids.includes(history.productId)) continue;
        if (history.scope.windowKey !== request.window) continue;
        for (const fact of historyFacts(history, metric, request)) {
          if (seen.has(fact.key)) continue;
          seen.add(fact.key);
          if (fact.kind === 'signal') extras.push(fact);
          else core.push(fact);
        }
      }
    }
    request.signal.throwIfAborted();
    const covered = new Set(core.map((fact) => fact.id));
    for (const id of request.ids) {
      if (covered.has(id)) continue;
      core.push({
        key: ['gap', id, request.scopeKey, request.window, request.end, 'missing'].join('|'),
        id,
        scopeKey: request.scopeKey,
        window: request.window,
        date: request.end,
        kind: 'gap',
        label: '历史缺项',
        valueText: '暂无同口径观测',
      });
    }
    return [...core, ...extras];
  };

  return { loadHistory, loadTrendEvidence, summarizeHistory: summarizeCloudHistory };
}
