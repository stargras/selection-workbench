// Pure projection from a loaded recommendation dataset (or a parsed CSV) to the
// shared history contract.
//
// Only real business fields cross this boundary:
// - the business date comes from the window's real end date (or the real
//   collection date); a file name or a receive time never becomes a date;
// - `collection.finishedAt` is a completion time and the window end is a
//   statistics end, so neither is promoted to `collectedAt`;
// - one observation per window that actually exists, never an invented window;
// - scope fields stay pending unless real metadata (or an explicit operator
//   confirmation) supplies them.
import { HISTORY_RAW_FIELD_KEYS } from '@shared/history.interface';
import type {
  ArchiveHistoryRequest,
  HistoryMetric,
  HistoryObservation,
  HistoryScope,
  HistoryValue,
} from '@shared/history.interface';
import { WINDOW_LABELS, type CollectorWindow } from './collector/collector-types';
import { Engine } from './engine';

const HISTORY_WINDOWS: readonly CollectorWindow[] = [
  'realtime',
  'day',
  'week',
  'month',
];
const METRIC_KEYS: readonly HistoryMetric[] = [
  'newOnRank',
  'gmv',
  'qty',
  'price',
  'rank',
  'rankChange',
  'clicks',
  'videos',
];
/** 罗盘金额由服务换算为元；这是真实单位事实，不是推断。 */
const BUSINESS_CURRENCY = 'CNY';
const BUSINESS_TIME_ZONE = 'Asia/Shanghai';
const COMPASS_SOURCE = '抖音电商罗盘';

/**
 * 唯一已核实的短视频商品榜来源合同（collector-service/protocol.mjs）：
 * ENDPOINTS.rank = /compass_api/shop/product/product_rank/video_bring_good，
 * rankQuery rank_data_type=1，WINDOWS 的 label/dateType 固定。
 */
const PROVEN_DEFINITION = '短视频每日累计';
const PROVEN_BOARD_SCOPE = '罗盘短视频商品榜';
const PROVEN_WINDOW_CONTRACT: Record<CollectorWindow, { label: string; dateType: number; days: number; definition: string }> = {
  realtime: { label: '今日实时', dateType: 1, days: 1, definition: PROVEN_DEFINITION },
  day: { label: '昨日', dateType: 20, days: 1, definition: PROVEN_DEFINITION },
  week: { label: '近7天', dateType: 21, days: 7, definition: '短视频榜近7天滚动统计' },
  month: { label: '近30天', dateType: 23, days: 30, definition: '短视频榜近30天滚动统计' },
};

export type HistorySourceEvidence = 'business' | 'synthetic' | 'unknown';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const text = (value: unknown): string =>
  value === null || value === undefined ? '' : String(value).trim();

/** 只接受真正的纯文本原文（字符串/数字），不把对象转成 [object Object]。 */
const plain = (value: unknown): string =>
  typeof value === 'string'
    ? value.trim()
    : typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : '';

const unique = (values: readonly string[]): string[] => [
  ...new Set(values.filter(Boolean)),
];

const isDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Business day from a real source value; tolerates `YYYY-MM-DD HH:mm`. */
function datePrefix(value: unknown): string {
  if (!text(value)) return '';
  const day = Engine.day(value);
  return typeof day === 'number' ? Engine.iso(day) : '';
}

/**
 * Minute-precision time only from a field that really stores a collection
 * time. Statistics end and completion times are not collection times.
 */
function minuteOf(value: unknown): string {
  const raw = text(value).normalize('NFKC');
  const match = raw.match(
    /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[T\s](\d{1,2}):(\d{2})/,
  );
  if (!match) return '';
  const date = datePrefix(raw);
  if (!date) return '';
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return '';
  if (hour > 23 || minute > 59) return '';
  return `${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
}

function scaled(token: string): number | null {
  const match = token.match(/^(\d+(?:\.\d+)?)([wW万kK千]?)$/);
  if (!match) return null;
  const unit = match[2];
  const factor =
    unit === 'w' || unit === 'W' || unit === '万'
      ? 10_000
      : unit === 'k' || unit === 'K' || unit === '千'
        ? 1_000
        : 1;
  const value = Number(match[1]) * factor;
  return Number.isFinite(value) ? value : null;
}

const emptyValue = (): HistoryValue => ({ lo: null, hi: null, raw: '' });

/** Real bounds only: a number, `{lo,hi}` or an explicit range text. */
function bandOf(value: unknown): HistoryValue {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0
      ? { lo: value, hi: value, raw: String(value) }
      : { lo: null, hi: null, raw: String(value) };
  }
  if (isRecord(value)) {
    const lo =
      typeof value.lo === 'number' && Number.isFinite(value.lo) ? value.lo : null;
    const hi =
      typeof value.hi === 'number' && Number.isFinite(value.hi) ? value.hi : null;
    const raw =
      text(value.raw) ||
      (lo !== null && hi !== null ? (lo === hi ? String(lo) : `${lo}–${hi}`) : '');
    if (lo !== null && hi !== null && lo >= 0 && hi >= lo) return { lo, hi, raw };
    return { lo: null, hi: null, raw };
  }
  const raw = text(value);
  if (!raw) return emptyValue();
  const cleaned = raw
    .normalize('NFKC')
    .replace(/[¥￥,，\s]/g, '')
    .replace(/(?:元|次|件|条|单|个)$/u, '');
  const parts = cleaned.split(/(?:-|–|—|~|～|至|到)/).filter((part) => part !== '');
  if (!parts.length || parts.length > 2) return { lo: null, hi: null, raw };
  const lo = scaled(parts[0]);
  const hi = parts.length === 2 ? scaled(parts[1]) : lo;
  if (lo === null || hi === null || lo < 0 || hi < lo) {
    return { lo: null, hi: null, raw };
  }
  return { lo, hi, raw };
}

/** Explicit yes/no only; unknown stays a break instead of becoming 0. */
function flagOf(value: unknown): HistoryValue {
  if (value === true || value === 1) return { lo: 1, hi: 1, raw: '是' };
  if (value === false || value === 0) return { lo: 0, hi: 0, raw: '否' };
  const raw = text(value);
  if (!raw) return emptyValue();
  if (/^(?:是|true|1|新上榜)$/i.test(raw)) return { lo: 1, hi: 1, raw };
  if (/^(?:否|false|0|非新上榜)$/i.test(raw)) return { lo: 0, hi: 0, raw };
  return { lo: null, hi: null, raw };
}

function rankOf(value: unknown): HistoryValue {
  const numeric =
    typeof value === 'number' && Number.isFinite(value)
      ? Math.trunc(value)
      : /^\d+$/.test(text(value))
        ? Number(text(value))
        : null;
  if (numeric !== null && numeric >= 1) {
    return { lo: numeric, hi: numeric, raw: String(numeric) };
  }
  const raw = text(value);
  return { lo: null, hi: null, raw };
}

/** A numeric change draws a line; raw text (`首次上榜`) stays an event. */
function changeOf(numeric: unknown, original: unknown): HistoryValue {
  const raw = text(original) || text(numeric);
  if (typeof numeric === 'number' && Number.isFinite(numeric)) {
    return { lo: numeric, hi: numeric, raw: raw || String(numeric) };
  }
  if (/^[+-]?\d+(?:\.\d+)?$/.test(text(numeric))) {
    const value = Number(text(numeric));
    return { lo: value, hi: value, raw: raw || String(value) };
  }
  return { lo: null, hi: null, raw };
}

/**
 * Price is only a real 客单价 (exact value or its own raw range). A product
 * sale-price band (`rankProduct.priceBand`) is never borrowed as 客单价.
 */
function priceOf(row: Record<string, unknown>): HistoryValue {
  const exact = row.price;
  if (typeof exact === 'number' && Number.isFinite(exact) && exact >= 0) {
    return { lo: exact, hi: exact, raw: text(row.priceRaw) || String(exact) };
  }
  return bandOf(row.priceRaw);
}

function metricsOf(
  row: Record<string, unknown>,
  metrics: Record<string, unknown>,
): Record<HistoryMetric, HistoryValue> {
  return {
    newOnRank: flagOf(metrics.newOnRank),
    gmv: bandOf(metrics.gmv),
    qty: bandOf(metrics.qty),
    price: priceOf(row),
    rank: rankOf(metrics.rank),
    rankChange: changeOf(metrics.rankChange, metrics.rankChangeText),
    clicks: bandOf(metrics.clicks),
    videos: bandOf(metrics.videos),
  };
}

function singleCategory(rows: readonly Record<string, unknown>[]): string {
  const categories = unique(rows.map((row) => text(row.category)));
  return categories.length === 1 ? categories[0] : '';
}

interface ScopeContext {
  row: Record<string, unknown>;
  window: CollectorWindow;
  /** 窗口指标层（product.windows[key]），真实采集器的 rankCategory 在这里。 */
  metrics: Record<string, unknown> | null;
  period: Record<string, unknown> | null;
  report: Record<string, unknown> | null;
  collection: Record<string, unknown> | null;
  category: string;
}

/**
 * 该窗口是否属于已核实的唯一短视频商品榜来源合同：
 * 来源明确为罗盘、rankCategory 真实非空、嵌套 window.key 与当前窗口一致，
 * 且 label/dateType 匹配真实合同。任一不满足就不按合同补定义/榜单范围。
 */
function isProvenCompassWindow(args: {
  source: string;
  window: CollectorWindow;
  period: Record<string, unknown> | null;
  rankCategory: string;
}): boolean {
  const { source, window, period, rankCategory } = args;
  if (source !== COMPASS_SOURCE) return false;
  if (!rankCategory) return false;
  const contract = PROVEN_WINDOW_CONTRACT[window];
  if (!contract || !period) return false;
  if (text(period.key) !== window) return false;
  if (text(period.label) !== contract.label) return false;
  if (period.dateType !== contract.dateType) return false;
  if (contract.days === 1) return true;
  if (period.days !== contract.days || period.endOffset !== -1 || period.timezone !== BUSINESS_TIME_ZONE) return false;
  const begin = calendarDayMs(period.begin);
  const end = calendarDayMs(period.end);
  return end - begin === (contract.days - 1) * 86_400_000;
}

function calendarDayMs(value: unknown): number {
  if (typeof value !== 'string' || !isDate(value)) return NaN;
  const epoch = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(epoch) && new Date(epoch).toISOString().slice(0, 10) === value ? epoch : NaN;
}

function scopeOf(context: ScopeContext): HistoryScope {
  const { row, window, period, report, collection, category, metrics } = context;
  const declaredSource = text(row.sourceKey) || text(row.source);
  const collectionSource = text(collection?.source);
  const source =
    declaredSource ||
    (collectionSource === 'compass' ? COMPASS_SOURCE : collectionSource);
  // 真实采集器把 rankCategory 放在窗口指标层（product.windows[key].rankCategory），
  // 嵌套 window 内没有该字段；两处都读，指标层优先，window 内只作兼容。
  const rankCategory =
    plain(metrics?.rankCategory) || plain(period?.rankCategory);
  const categoryText = rankCategory || category;
  const realDefinition = text(period?.definition) || text(collection?.definition);
  const realBoardScope =
    text(period?.boardScope) ||
    text(collection?.boardScope) ||
    text(report?.boardScope);
  const proven = isProvenCompassWindow({ source, window, period, rankCategory });
  const windowLabel = text(period?.label) || WINDOW_LABELS[window];
  const currency = text(period?.currency) || BUSINESS_CURRENCY;
  const timeZone =
    text(period?.timezone) ||
    text(period?.timeZone) ||
    text(collection?.timeZone) ||
    BUSINESS_TIME_ZONE;
  const scope: HistoryScope = {
    source,
    windowKey: window,
    windowLabel,
    windowBegin: datePrefix(period?.begin),
    windowEnd: datePrefix(period?.end),
    category: categoryText,
    // 原有真实字段缺失时，只按已核实的唯一来源合同补齐；否则保持空以待核。
    boardScope: realBoardScope || (proven ? PROVEN_BOARD_SCOPE : ''),
    definition: realDefinition || (proven ? PROVEN_WINDOW_CONTRACT[window].definition : ''),
    currency,
    timeZone,
    verification: 'pending',
  };
  // 已核：来源是罗盘且定义/窗口/类目/榜单范围都有证据；时间与日终各自独立待核。
  // 未知来源不会因为类目非空就升级。
  const evidenceComplete =
    scope.source === COMPASS_SOURCE &&
    scope.definition !== '' &&
    scope.windowLabel !== '' &&
    scope.category !== '' &&
    scope.boardScope !== '';
  scope.verification = evidenceComplete ? 'verified' : 'pending';
  return scope;
}

/** 只允许 shared 固定白名单内的规范键进入 rawFields。 */
const ALLOWED_RAW_FIELDS: ReadonlySet<string> = new Set<string>(
  HISTORY_RAW_FIELD_KEYS,
);

/**
 * 严格投影：未知键、嵌套对象与疑似凭据一律丢弃，服务端白名单不放宽；
 * 只保留非空数与文本，缺失不补 0。
 */
function projectRawFields(
  fields: Record<string, unknown>,
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!ALLOWED_RAW_FIELDS.has(key)) continue;
    if (typeof value === 'number' && Number.isFinite(value)) output[key] = value;
    else if (typeof value === 'string' && value.trim()) output[key] = value.trim();
  }
  return output;
}

function rawFieldsOf(args: {
  scope: HistoryScope;
  row: Record<string, unknown>;
  metrics: Record<string, unknown>;
}): Record<string, unknown> {
  const { scope, row, metrics } = args;
  const flag = flagOf(metrics.newOnRank);
  // 商品ID/名称/店铺/业务日期已在上层字段里，不重复塞进 rawFields；
  // 这里只写白名单内的既有规范键，不新增未知键，不放嵌套 JSON。
  return projectRawFields({
    统计窗口: scope.windowLabel,
    windowKey: scope.windowKey,
    统计开始时间: scope.windowBegin,
    统计结束时间: scope.windowEnd,
    统计时区: scope.timeZone,
    统计截止时间: text(row.statsEnd),
    选品来源: scope.source,
    产品所属类目: scope.category,
    gmv: text(metrics.gmv),
    qty: text(metrics.qty),
    rank: text(metrics.rank),
    rankChange: text(metrics.rankChange),
    排名变化: text(metrics.rankChangeText) || text(metrics.rankChange),
    新上榜标记: flag.raw,
    clicks: text(metrics.clicks),
    videos: text(metrics.videos),
    客单价: text(row.priceRaw),
  });
}

function buildObservations(
  rows: readonly Record<string, unknown>[],
  collection: Record<string, unknown> | null,
): HistoryObservation[] {
  const reports = Array.isArray(collection?.reports)
    ? collection.reports.filter(isRecord)
    : [];
  const category = text(collection?.categoryLabel) || singleCategory(rows);
  const collectedAt = minuteOf(collection?.collectedAt);
  const observations: HistoryObservation[] = [];
  for (const row of rows) {
    const name = text(row.name);
    const productId = text(row.productId);
    if (!name) continue;
    const windows = isRecord(row.compassWindows) ? row.compassWindows : null;
    if (!windows) continue;
    for (const window of HISTORY_WINDOWS) {
      const metrics = windows[window];
      if (!isRecord(metrics)) continue;
      const period = isRecord(metrics.window) ? metrics.window : null;
      const report =
        reports.find((entry) => text(entry.windowKey) === window) ?? null;
      const rankProduct = isRecord(metrics.rankProduct)
        ? metrics.rankProduct
        : null;
      const scope = scopeOf({
        row,
        window,
        metrics,
        period,
        report,
        collection,
        category,
      });
      const businessDate =
        datePrefix(period?.end) ||
        datePrefix(report?.end) ||
        datePrefix(collection?.date);
      observations.push({
        productId,
        name,
        shopName: text(rankProduct?.shopName) || text(row.store),
        businessDate,
        collectedAt: collectedAt || null,
        timePrecision: collectedAt
          ? 'minute'
          : businessDate
            ? 'date'
            : 'unknown',
        scope,
        metrics: metricsOf(row, metrics),
        rawFields: rawFieldsOf({ scope, row, metrics }),
      });
    }
  }
  return observations;
}

interface EvidenceResult {
  evidence: HistorySourceEvidence;
  reason: string;
  syntheticRows: number;
}

/** Only explicit fictional/test provenance is synthetic; product names never decide. */
function evidenceOf(
  dataset: Record<string, unknown> | null,
  rows: readonly Record<string, unknown>[],
): EvidenceResult {
  const mode = text(dataset?.mode);
  const name = text(dataset?.name);
  const syntheticRows = rows.filter(
    (row) =>
      /^syn-/i.test(text(row.productId)) ||
      /虚构|演示/u.test(text(row.sourceNoteRaw)),
  ).length;
  if (mode === 'demo' || dataset?.isRulesDemo === true) {
    const label = dataset?.isRulesDemo === true ? '规则演示样例' : '演示数据';
    return {
      evidence: 'synthetic',
      reason: `本批是内置${label}（虚构），不会写入业务历史`,
      syntheticRows,
    };
  }
  if (/虚构|演示/u.test(name)) {
    return {
      evidence: 'synthetic',
      reason: `数据集名称「${name}」标注为虚构/演示来源，不会写入业务历史`,
      syntheticRows,
    };
  }
  if (syntheticRows > 0) {
    return {
      evidence: 'synthetic',
      reason:
        `本批有 ${syntheticRows} 条商品带显式虚构来源标记（SYN 商品 ID 或「虚构」来源说明）；` +
        '请拆出仅真实数据的文件再补导',
      syntheticRows,
    };
  }
  if (rows.length) {
    return {
      evidence: 'business',
      reason: '未发现显式虚构/测试来源标记；完整性仍需按来源人工核对',
      syntheticRows: 0,
    };
  }
  return {
    evidence: 'unknown',
    reason: '本批没有可识别的商品行',
    syntheticRows: 0,
  };
}

export interface HistoryDataInspection {
  datasetName: string;
  rowCount: number;
  rawCount: number;
  productCount: number;
  observations: HistoryObservation[];
  windowKeys: CollectorWindow[];
  businessDates: string[];
  evidence: HistorySourceEvidence;
  evidenceReason: string;
  syntheticRows: number;
  /** Non-empty means the batch cannot be archived as-is. */
  blockers: string[];
}

export function inspectHistoryData(data: unknown): HistoryDataInspection {
  const dataset = isRecord(data) ? data : null;
  const rows = Array.isArray(dataset?.rows) ? dataset.rows.filter(isRecord) : [];
  const collection = isRecord(dataset?.collection) ? dataset.collection : null;
  const evidence = evidenceOf(dataset, rows);
  const observations = buildObservations(rows, collection);
  const declared = dataset?.rawCount;
  const rawCount =
    typeof declared === 'number' &&
    Number.isFinite(declared) &&
    declared >= 0 &&
    Number.isInteger(declared)
      ? declared
      : rows.length;
  const windows = historyWindowKeys(observations);
  const blockers: string[] = [];
  if (evidence.evidence === 'synthetic') blockers.push(evidence.reason);
  if (!observations.length) {
    blockers.push(
      '本批没有罗盘窗口数据（compassWindows），没有真实统计窗口就不生成历史观测',
    );
  }
  return {
    datasetName: text(dataset?.name),
    rowCount: rows.length,
    rawCount,
    productCount:
      unique(observations.map((item) => item.productId)).length ||
      unique(rows.map((row) => text(row.productId))).length,
    observations,
    windowKeys: windows,
    businessDates: unique(
      observations.map((item) => item.businessDate),
    ).sort(),
    evidence: evidence.evidence,
    evidenceReason: evidence.reason,
    syntheticRows: evidence.syntheticRows,
    blockers,
  };
}

export function historyWindowKeys(
  observations: readonly HistoryObservation[],
): CollectorWindow[] {
  return HISTORY_WINDOWS.filter((window) =>
    observations.some((item) => item.scope.windowKey === window),
  );
}

export function buildHistoryObservations(data: unknown): HistoryObservation[] {
  return inspectHistoryData(data).observations;
}

function completenessOf(
  data: unknown,
  provenance: 'current' | 'history',
): string {
  if (provenance === 'history') {
    return '待核：历史 CSV 补导（推荐大盘导出可能已筛选），不代表完整官方榜单';
  }
  const dataset = isRecord(data) ? data : null;
  const collection = isRecord(dataset?.collection) ? dataset.collection : null;
  const reports = Array.isArray(collection?.reports)
    ? collection.reports.filter(isRecord)
    : [];
  if (collection?.complete !== true) return '待核：本批采集未标记为完整完成';
  if (
    collection?.bounded === true ||
    reports.some((report) => report.truncated === true)
  ) {
    return '有限范围：本次采集未覆盖完整榜单';
  }
  const covered =
    reports.length > 0 &&
    reports.every(
      (report) =>
        report.fullRankCovered === true ||
        (report.stopReason === 'rank_exhausted' && report.startPage === 1),
    );
  return covered
    ? '较完整：所选类目与统计窗口已覆盖（仍非罗盘全量）'
    : '待核：完整榜单覆盖情况未确认';
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (isRecord(value)) {
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      output[key] = canonicalValue(value[key]);
    }
    return output;
  }
  return value;
}

function valueTuple(value: HistoryValue): Array<number | null | string> {
  return [value.lo, value.hi, value.raw];
}

/**
 * Canonical business content only: row ordinals, batch ids, receive times and
 * the file name never enter the digest, so re-downloading the same content
 * produces the same stable key.
 */
function canonicalObservation(item: HistoryObservation): Record<string, unknown> {
  const metrics: Record<string, unknown> = {};
  for (const key of METRIC_KEYS) metrics[key] = valueTuple(item.metrics[key]);
  return {
    productId: item.productId,
    name: item.name,
    shopName: item.shopName,
    businessDate: item.businessDate,
    scope: {
      source: item.scope.source,
      windowKey: item.scope.windowKey,
      windowLabel: item.scope.windowLabel,
      windowBegin: item.scope.windowBegin,
      windowEnd: item.scope.windowEnd,
      category: item.scope.category,
      boardScope: item.scope.boardScope,
      definition: item.scope.definition,
      currency: item.scope.currency,
      timeZone: item.scope.timeZone,
    },
    metrics,
  };
}

async function sha256Hex(input: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('当前浏览器环境不支持 SHA-256 指纹计算，无法生成稳定批次键。');
  }
  const bytes = new TextEncoder().encode(input);
  const digest = await subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function historyFingerprint(
  observations: readonly HistoryObservation[],
): Promise<string> {
  const canonical = observations
    .map((item) => JSON.stringify(canonicalValue(canonicalObservation(item))))
    .sort((a, b) => a.localeCompare(b));
  return sha256Hex(canonical.join('\n'));
}

export async function buildHistoryArchive(
  data: unknown,
  provenance: 'current' | 'history',
): Promise<ArchiveHistoryRequest> {
  const inspection = inspectHistoryData(data);
  if (inspection.evidence === 'synthetic') {
    throw new Error(
      `本批来源为明确虚构/测试数据（${inspection.evidenceReason}），已跳过，不会写入业务历史。`,
    );
  }
  if (!inspection.observations.length) {
    throw new Error(
      '本批没有可归档的统计窗口观测（缺少罗盘窗口数据），未写入本机历史。',
    );
  }
  return {
    fileName:
      inspection.datasetName ||
      (provenance === 'current' ? '当前载入批次' : '历史补导'),
    fingerprint: await historyFingerprint(inspection.observations),
    rawCount: inspection.rawCount,
    provenance,
    sourceEvidence: inspection.evidence,
    completeness: completenessOf(data, provenance),
    observations: inspection.observations,
  };
}

export interface HistoryArchiveOverride {
  source?: string;
  category?: string;
  boardScope?: string;
  definition?: string;
  timeZone?: string;
  currency?: string;
  /** Only an explicitly typed business date; never derived from a file name. */
  businessDate?: string;
  /** The operator reviewed the source, board scope and definition. */
  confirmScope?: boolean;
}

/**
 * Applies operator-entered scope values. A scope becomes `verified` only when
 * the operator confirmed it and the three comparability fields are present;
 * an empty/unknown value stays pending.
 */
export async function applyHistoryOverrides(
  request: ArchiveHistoryRequest,
  override: HistoryArchiveOverride,
): Promise<ArchiveHistoryRequest> {
  const businessDate = text(override.businessDate);
  if (businessDate && !isDate(businessDate)) {
    throw new Error(`业务日期「${businessDate}」不是有效日期，未写入历史。`);
  }
  const overlay = {
    source: text(override.source),
    category: text(override.category),
    boardScope: text(override.boardScope),
    definition: text(override.definition),
    timeZone: text(override.timeZone),
    currency: text(override.currency),
  };
  const confirmed = override.confirmScope === true;
  const observations = request.observations.map((item) => {
    const scope: HistoryScope = {
      ...item.scope,
      source: overlay.source || item.scope.source,
      category: overlay.category || item.scope.category,
      boardScope: overlay.boardScope || item.scope.boardScope,
      definition: overlay.definition || item.scope.definition,
      timeZone: overlay.timeZone || item.scope.timeZone,
      currency: overlay.currency || item.scope.currency,
    };
    const comparable =
      !!scope.source && !!scope.boardScope && !!scope.definition;
    scope.verification = confirmed && comparable ? 'verified' : 'pending';
    return {
      ...item,
      businessDate: businessDate || item.businessDate,
      timePrecision:
        (businessDate ? 'date' : item.timePrecision) as
          | 'minute'
          | 'date'
          | 'unknown',
      scope,
    };
  });
  return {
    ...request,
    fingerprint: await historyFingerprint(observations),
    observations,
  };
}

export interface HistoryScopeHints {
  source: string;
  category: string;
  boardScope: string;
  definition: string;
  timeZone: string;
  currency: string;
  windowLabel: string;
  businessDate: string;
}

const SCOPE_COLUMNS: Record<
  Exclude<keyof HistoryScopeHints, 'windowLabel' | 'businessDate'>,
  readonly string[]
> = {
  source: ['选品来源', '数据来源', '来源', 'source'],
  category: ['产品所属类目', '统计类目', '榜单类目', '所属类目', '类目', 'category'],
  boardScope: ['榜单范围', '榜单名称', '榜单', 'board_scope'],
  definition: ['统计定义', '指标口径', '统计口径', 'definition'],
  timeZone: ['统计时区', '时区', 'timezone'],
  currency: ['币种', '货币', 'currency'],
};
const WINDOW_COLUMNS = ['统计窗口', '榜单窗口', '窗口', 'window'];
const DATE_COLUMNS = ['统计结束时间', '统计结束日期', '统计截止时间'];

const headerKey = (value: string): string =>
  value.normalize('NFKC').replace(/\s/g, '').toLowerCase();

/**
 * Reads scope columns that the loader does not keep (definition, board scope…)
 * so a real export can prefill the preview. Values stay user-confirmable and
 * are never treated as verified on their own.
 */
export function readCsvScopeHints(csv: string): HistoryScopeHints {
  const hints: HistoryScopeHints = {
    source: '',
    category: '',
    boardScope: '',
    definition: '',
    timeZone: '',
    currency: '',
    windowLabel: '',
    businessDate: '',
  };
  let rows: string[][];
  try {
    rows = Engine.csvRows(String(csv ?? ''));
  } catch {
    // 格式异常时只放弃预填，由正式解析给出可读错误。
    return hints;
  }
  const header = rows[0];
  const sample = rows[1];
  if (!header || !sample) return hints;
  const keys = header.map((value) => headerKey(String(value ?? '')));
  const read = (aliases: readonly string[]): string => {
    for (const alias of aliases) {
      const index = keys.indexOf(headerKey(alias));
      if (index >= 0) {
        const value = text(sample[index]);
        if (value) return value;
      }
    }
    return '';
  };
  for (const column of Object.keys(SCOPE_COLUMNS) as Array<
    keyof typeof SCOPE_COLUMNS
  >) {
    hints[column] = read(SCOPE_COLUMNS[column]);
  }
  hints.windowLabel = read(WINDOW_COLUMNS);
  const rawDate = read(DATE_COLUMNS);
  hints.businessDate = datePrefix(rawDate);
  return hints;
}
