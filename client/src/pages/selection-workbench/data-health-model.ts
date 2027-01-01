// Pure data-health reading: only real metadata, never a guessed batch time.
import { getRankProductDisplay } from './rank-product.ts';
import {
  calendarDate,
  metricValue,
  windowMetricsAvailable,
  type Candidate,
  type MetricWindow,
} from './recommendation-model.ts';

export interface HealthInput {
  data: unknown;
  items: readonly Candidate[];
  window: MetricWindow;
  now: string;
}

export interface HealthPeriod {
  label: string;
  begin: string;
  end: string;
  /** Both bounds are real parseable business dates for the selected window. */
  valid: boolean;
}

export interface DataHealth {
  sources: string[];
  shops: string[];
  datasetName: string;
  mode: string;
  batchTime: string | null;
  periods: HealthPeriod[];
  rawCount: number | null;
  validCount: number;
  windowValidCount: number;
  missingWindowCount: number;
  completeness: string;
  warnings: string[];
  missingMetrics: { gmv: number; qty: number; clicks: number; videos: number };
  stale: boolean | null;
}

const text = (value: unknown): string =>
  value === null || value === undefined ? '' : String(value).trim();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const count = (value: unknown): number | null =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  Number.isInteger(value) &&
  value >= 0
    ? value
    : null;

const unique = (values: string[]): string[] => [
  ...new Set(values.filter(Boolean)),
];

const SHANGHAI = 'Asia/Shanghai';

function shanghaiDay(now: unknown): string {
  if (typeof now !== 'string' || !now.trim()) return '';
  const parsed = new Date(now);
  if (!Number.isFinite(parsed.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: SHANGHAI,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(parsed);
  const part = (type: string): string =>
    parts.find((entry) => entry.type === type)?.value ?? '';
  const day = `${part('year')}-${part('month')}-${part('day')}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : '';
}

function shiftDay(day: string, days: number): string {
  const parsed = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime())) return '';
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function completenessOf(
  metadata: Record<string, unknown> | null,
  collection: Record<string, unknown> | null,
): string {
  if (!metadata) return '待核：未提供采集完整性元数据';
  if (metadata.complete !== true) return '待核：采集未标记为完整完成';
  const rawReports = Array.isArray(metadata.reports)
    ? metadata.reports
    : Array.isArray(collection?.reports)
      ? collection.reports
      : [];
  const reports = rawReports.filter(isRecord);
  if (
    metadata.bounded === true ||
    reports.some((report) => report.truncated === true)
  )
    return '有限范围：本次结果不代表完整榜单';
  const covered =
    reports.length > 0 &&
    reports.every(
      (report) =>
        report.fullRankCovered === true ||
        (report.stopReason === 'rank_exhausted' && report.startPage === 1),
    );
  return covered
    ? '完整：所选类目与窗口的可返回榜单已覆盖'
    : '待核：完整覆盖情况未确认';
}

export function buildDataHealth(input: HealthInput): DataHealth {
  const dataset = isRecord(input.data) ? input.data : null;
  const collection = isRecord(dataset?.collection) ? dataset.collection : null;
  const metadata = isRecord(dataset?.metadata)
    ? dataset.metadata
    : isRecord(collection?.metadata)
      ? collection.metadata
      : collection;
  const rows = Array.isArray(dataset?.rows) ? dataset.rows : [];
  const items = input.items;

  const skipped = count(dataset?.skipped),
    duplicates = count(dataset?.duplicates),
    declared = count(dataset?.rawCount);
  const rawCount =
    declared ??
    (skipped !== null && duplicates !== null
      ? rows.length + skipped + duplicates
      : null);

  const sources = unique(
    items.map((item) => text(item?.row?.source) || text(item?.row?.sourceKey)),
  );
  if (!sources.length) {
    const fallback = text(collection?.source) || text(collection?.name);
    if (fallback) sources.push(fallback);
    else if (dataset?.mode === 'import' && text(dataset.name))
      sources.push('CSV / JSON 文件导入（上游来源待核）');
  }
  const shops = unique([
    text(metadata?.shopName) || text(collection?.shopName),
    ...items.map((item) => getRankProductDisplay(item?.row ?? {}, input.window).shopName),
  ]);

  const batchTime =
    text(collection?.finishedAt) ||
    text(collection?.date) ||
    text(dataset?.capturedAt) ||
    text(metadata?.finishedAt) ||
    text(metadata?.capturedAt) ||
    null;

  const periodMap = new Map<string, HealthPeriod>();
  for (const item of items) {
    const period = getRankProductDisplay(item?.row ?? {}, input.window).period;
    const key = `${period.label}|${period.begin}|${period.end}`;
    if (periodMap.has(key)) continue;
    periodMap.set(key, {
      label: period.label,
      begin: period.begin,
      end: period.end,
      valid: !!calendarDate(period.begin) && !!calendarDate(period.end),
    });
  }
  const periods = [...periodMap.values()];

  const missingWindowCount = items.filter(
    (item) => !windowMetricsAvailable(item?.row, input.window),
  ).length;
  const missingMetrics = { gmv: 0, qty: 0, clicks: 0, videos: 0 };
  for (const item of items)
    for (const criterion of ['gmv', 'qty', 'clicks', 'videos'] as const)
      if (!metricValue(item?.row, criterion, input.window))
        missingMetrics[criterion]++;

  const warnings: string[] = [];
  const today = shanghaiDay(input.now),
    yesterday = today ? shiftDay(today, -1) : '';
  const expected = input.window === 'realtime' ? today : yesterday;
  let stale: boolean | null = null;
  if (!today) {
    warnings.push('未取得有效的当前业务日期，无法判断数据是否过期，待核。');
  } else if (!periods.length) {
    warnings.push(
      `未提供${input.window}窗口的起止日期，不能用导入时间代替，过期判断待核。`,
    );
  } else {
    let known = 0,
      expired = 0,
      missing = 0;
    for (const period of periods) {
      const end = calendarDate(period.end);
      if (!period.valid) missing++;
      if (!end) continue;
      known++;
      if (end < expected) {
        expired++;
        warnings.push(
          `${period.label}截止 ${end} 早于业务上海时区应覆盖的 ${expected}，该窗口数据可能已过期。`,
        );
      }
    }
    stale = expired > 0 ? true : missing === 0 && known > 0 ? false : null;
    if (missing)
      warnings.push(
        `${missing}个${input.window}窗口缺少完整可核的起止日期，相关过期与完整性判断待核。`,
      );
  }
  if (missingWindowCount)
    warnings.push(
      `${missingWindowCount}款商品在本批${input.window}窗口没有可用指标，不能借用其他窗口代替。`,
    );
  if (rawCount === null && (rows.length > 0 || items.length > 0))
    warnings.push('原始物理行数未提供完整的跳过/重复计数，原始条数待核。');
  if (!items.length) warnings.push('本批没有可用商品，健康与漏斗均无数据。');

  return {
    sources,
    shops,
    datasetName: text(dataset?.name),
    mode: text(dataset?.mode) || text(collection?.mode),
    batchTime,
    periods,
    rawCount,
    validCount: items.length,
    windowValidCount: items.length - missingWindowCount,
    missingWindowCount,
    completeness: completenessOf(metadata, collection),
    warnings,
    missingMetrics,
    stale,
  };
}
