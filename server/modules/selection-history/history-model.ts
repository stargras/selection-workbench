import { createHash } from 'node:crypto';
import {
  HISTORY_METRIC_LABELS,
  HISTORY_METRIC_UNITS,
  HISTORY_RAW_FIELD_KEYS,
  type FollowupStatus,
  type HistoryBatch,
  type HistoryMetric,
  type HistoryObservation,
  type HistoryPoint,
  type HistoryRange,
  type HistoryScope,
  type HistorySignal,
  type HistorySnapshot,
  type HistoryValue,
  type ProductHistory,
} from '../../../shared/history.interface';

/** 纯模型层：时间/稳定键/口径/日代表/断点/信号。不依赖 Nest、Base 与前端。 */

export const SIGNAL_VERSION = 'history-signal-v1';
export const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
export const MAX_WINDOW_DAYS = 62;
export const SEVEN_DAYS = 7;

export const EMPTY_VALUE: HistoryValue = { lo: null, hi: null, raw: '' };

export type TimePrecision = 'minute' | 'date' | 'unknown';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PRODUCT_ID_PATTERN = /^\d{1,64}$/;

/**
 * rawFields 业务字段白名单：与客户端共用 shared 的固定键集；
 * 新增键必须先改 shared，不在服务端单侧放宽。
 */
export const RAW_FIELD_ALLOWED_KEYS: readonly string[] = HISTORY_RAW_FIELD_KEYS;

/** 疑似凭据的键名，白名单之外一律拒绝；命中时给出明确原因。 */
const SECRET_KEY_PATTERN = /token|secret|cookie|authorization|password|nonce|credential/i;

export function stableHash(parts: readonly (string | number | null | undefined)[]): string {
  const payload = parts.map((part) => (part === null || part === undefined ? '' : String(part))).join('\u0001');
  return createHash('sha256').update(payload).digest('hex');
}

/** 与既有数据一致：批次 ID 为 `csv-<业务内容指纹>`。 */
export function csvBatchId(fingerprint: string): string {
  const clean = fingerprint.trim().toLowerCase();
  if (/^[0-9a-f]{16,128}$/.test(clean)) return `csv-${clean}`;
  return `csv-${stableHash(['fingerprint', clean])}`;
}

export function snapshotStableId(batchId: string, productId: string, scopeKey: string): string {
  const digest = stableHash(['snapshot', batchId, productId, scopeKey]);
  return `hs_${digest.slice(0, 24)}`;
}

export function signalStableId(input: {
  productId: string;
  metric: HistoryMetric;
  scopeKey: string;
  start: string;
  end: string;
}): string {
  const digest = stableHash([
    'signal',
    input.productId,
    input.metric,
    input.scopeKey,
    input.start,
    input.end,
    SIGNAL_VERSION,
  ]);
  return `hg_${digest.slice(0, 24)}`;
}

export function followupStableId(productId: string): string {
  const digest = stableHash(['followup', productId]);
  return `hf_${digest.slice(0, 24)}`;
}

/**
 * 确定性 UUIDv4：同一种子在短时重试时复用同一 clientToken，
 * 不声称 Base 有唯一约束，长期去重仍靠稳定键。
 */
export function deterministicUuidV4(seed: string): string {
  const hex = stableHash(['uuid', seed]);
  const variant = ((parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/** 与既有数据一致的顺序：来源、统计定义、窗口键、类目、榜单范围、币种、时区。 */
export const SCOPE_KEY_ORDER = [
  'source',
  'definition',
  'windowKey',
  'category',
  'boardScope',
  'currency',
  'timeZone',
] as const;

export function scopeKeyOf(scope: HistoryScope): string {
  return JSON.stringify([
    scope.source,
    scope.definition,
    scope.windowKey,
    scope.category,
    scope.boardScope,
    scope.currency,
    scope.timeZone,
  ]);
}

export function parseScopeKey(text: string): string[] | null {
  if (!text.trim().startsWith('[')) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return null;
    return parsed.map((item) => (typeof item === 'string' ? item : String(item ?? '')));
  } catch {
    return null;
  }
}

export type ArchiveStatus = HistoryBatch['archiveStatus'];
export type DayEndStatus = HistoryBatch['dayEndStatus'];

/** 既有数据为中文状态文本（已入库/待核），读取需双向兼容。 */
export function parseArchiveStatus(text: string): ArchiveStatus {
  if (text.includes('已入库') || text.includes('完成') || text === 'complete') return 'complete';
  if (text.includes('失败') || text === 'failed') return 'failed';
  return 'pending';
}

export function archiveStatusText(status: ArchiveStatus): string {
  if (status === 'complete') return '已入库';
  if (status === 'failed') return '写入失败';
  return '待入库';
}

export function parseDayEndStatus(text: string): DayEndStatus {
  if (text.includes('不代表')) return 'not-representative';
  if (text.includes('已确认') || text === 'confirmed') return 'confirmed';
  return 'pending';
}

export function dayEndStatusText(status: DayEndStatus): string {
  if (status === 'confirmed') return '已确认';
  if (status === 'not-representative') return '不代表当日';
  return '待核';
}

export function parseVerification(text: string): 'verified' | 'pending' {
  if (text === 'verified' || text.includes('已核')) return 'verified';
  return 'pending';
}

export function verificationText(value: 'verified' | 'pending'): string {
  return value === 'verified' ? '已核统计口径' : '待核统计口径';
}

export function isDateString(value: string): boolean {
  return DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function isProductIdString(value: unknown): boolean {
  return typeof value === 'string' && PRODUCT_ID_PATTERN.test(value);
}

export function shanghaiDateOf(instant: string | null): string {
  if (!instant) return '';
  const parsed = Date.parse(instant);
  if (Number.isNaN(parsed)) return '';
  return new Date(parsed + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
}

export function todayInShanghai(now: Date = new Date()): string {
  return shanghaiDateOf(now.toISOString());
}

export function shanghaiDayStartMs(date: string): number {
  if (!isDateString(date)) return 0;
  return Date.parse(`${date}T00:00:00+08:00`);
}

export function addDaysToDate(date: string, days: number): string {
  const start = shanghaiDayStartMs(date);
  if (!start) return '';
  return shanghaiDateOf(new Date(start + days * 24 * 60 * 60 * 1000).toISOString());
}

/** 含截止日的七日窗口，共 7 个中国时区自然日。 */
export function sevenDayDates(endDate: string): string[] {
  if (!isDateString(endDate)) return [];
  const dates: string[] = [];
  for (let offset = SEVEN_DAYS - 1; offset >= 0; offset -= 1) {
    dates.push(addDaysToDate(endDate, -offset));
  }
  return dates;
}

export function enumerateDates(start: string, end: string): string[] {
  if (!isDateString(start) || !isDateString(end)) return [];
  if (Date.parse(`${start}T00:00:00Z`) > Date.parse(`${end}T00:00:00Z`)) return [];
  const dates: string[] = [];
  let cursor = start;
  while (dates.length < MAX_WINDOW_DAYS) {
    dates.push(cursor);
    if (cursor === end) break;
    const next = addDaysToDate(cursor, 1);
    if (!next || next === cursor) break;
    cursor = next;
  }
  return dates;
}

export function isEmptyValue(value: HistoryValue): boolean {
  return value.lo === null && value.hi === null && value.raw.trim() === '';
}

/** 数字值是否存在；原文（首次上榜/持平）不算数字，但需保留供事件展示。 */
export function hasNumericValue(value: HistoryValue): boolean {
  return value.lo !== null || value.hi !== null;
}

export function normalizeMetricValue(input: unknown): HistoryValue {
  if (!input || typeof input !== 'object') return { ...EMPTY_VALUE };
  const record = input as Record<string, unknown>;
  const rawLo = record.lo;
  const rawHi = record.hi;
  const lo = typeof rawLo === 'number' && Number.isFinite(rawLo) ? rawLo : null;
  const hi = typeof rawHi === 'number' && Number.isFinite(rawHi) ? rawHi : null;
  const raw = typeof record.raw === 'string' ? record.raw : '';
  return { lo, hi, raw };
}

/** 只看所选指标是否存在同一组真实数字值；原文写法、批次与快照 ID、其他指标都不参与比较。 */
export function metricSignature(metric: HistoryMetric, value: HistoryValue | undefined): string {
  if (!value || !hasNumericValue(value)) return `${metric}:无数字值`;
  return `${metric}:${value.lo ?? ''}-${value.hi ?? ''}`;
}

export interface RawFieldSanitizeResult {
  fields: Record<string, unknown>;
  rejected: string[];
}

/** 只保留白名单业务字段；未知键与疑似凭据键一律拒绝并回传原因。 */
export function sanitizeRawFields(raw: Record<string, unknown> | undefined): RawFieldSanitizeResult {
  const fields: Record<string, unknown> = {};
  const rejected: string[] = [];
  if (!raw) return { fields, rejected };
  for (const key of Object.keys(raw)) {
    if (SECRET_KEY_PATTERN.test(key) || !RAW_FIELD_ALLOWED_KEYS.includes(key)) {
      rejected.push(key);
      continue;
    }
    const value = raw[key];
    if (value === null || value === undefined) continue;
    if (typeof value === 'string') {
      fields[key] = value.slice(0, 500);
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      fields[key] = value;
    } else {
      rejected.push(key);
    }
  }
  return { fields, rejected };
}

export interface NormalizedObservation extends HistoryObservation {
  scopeKey: string;
}

export interface ObservationGroup {
  scopeKey: string;
  scope: HistoryScope;
  businessDate: string;
  collectedAt: string | null;
  timePrecision: TimePrecision;
  observations: NormalizedObservation[];
}

export interface GroupObservationsResult {
  groups: ObservationGroup[];
  invalid: string[];
}

/** 既有值示例：仅日期；采集时点待核 / 分钟。 */
export function parseTimePrecision(value: string): TimePrecision {
  if (!value) return 'unknown';
  if (value.includes('仅日期') || value.includes('日期')) return 'date';
  if (value.includes('分') || value.includes('minute')) return 'minute';
  return 'unknown';
}

function normalizePrecision(value: string): TimePrecision {
  if (value === 'minute' || value === 'date') return value;
  return parseTimePrecision(value);
}

/** 真实采集时点与业务日期分开；date/unknown 精度不得挂造时分。 */
export function resolveCollectedAt(
  precision: TimePrecision,
  collectedAt: string | null,
  businessDate: string,
): string | null {
  if (precision !== 'minute' || !collectedAt) return null;
  const parsed = Date.parse(collectedAt);
  if (Number.isNaN(parsed)) return null;
  if (shanghaiDateOf(collectedAt) !== businessDate) return null;
  return collectedAt;
}

export function groupObservations(
  observations: readonly HistoryObservation[],
): GroupObservationsResult {
  const invalid: string[] = [];
  const groups = new Map<string, ObservationGroup>();
  for (const observation of observations) {
    const productId = typeof observation.productId === 'string' ? observation.productId : '';
    if (!isProductIdString(productId)) {
      invalid.push(`商品ID 非字符串数字：${productId.slice(0, 32)}`);
      continue;
    }
    if (!isDateString(observation.businessDate)) {
      invalid.push(`业务日期无效：${observation.businessDate}`);
      continue;
    }
    const precision = normalizePrecision(observation.timePrecision);
    const collectedAt = resolveCollectedAt(precision, observation.collectedAt, observation.businessDate);
    const scopeKey = scopeKeyOf(observation.scope);
    const groupKey = [scopeKey, observation.businessDate, collectedAt ?? 'none'].join('|');
    const existing = groups.get(groupKey);
    const normalized: NormalizedObservation = {
      ...observation,
      collectedAt,
      timePrecision: precision,
      scopeKey,
    };
    if (existing) {
      existing.observations.push(normalized);
      continue;
    }
    groups.set(groupKey, {
      scopeKey,
      scope: observation.scope,
      businessDate: observation.businessDate,
      collectedAt,
      timePrecision: precision,
      observations: [normalized],
    });
  }
  return { groups: [...groups.values()], invalid };
}

/** 同一文件单一口径即沿用既有批次 ID；多口径同文件时才追加确定性后缀。 */
export function batchIdOfGroup(
  fingerprint: string,
  group: ObservationGroup,
  totalGroups: number,
): string {
  const base = csvBatchId(fingerprint);
  if (totalGroups <= 1) return base;
  const suffix = stableHash([
    'group',
    group.scopeKey,
    group.businessDate,
    group.collectedAt ?? '',
  ]).slice(0, 8);
  return `${base}-${suffix}`;
}

export interface DaySelection {
  date: string;
  snapshot: HistorySnapshot | null;
  pending: boolean;
  reason: string;
}

function lastByCollected(list: readonly HistorySnapshot[]): HistorySnapshot {
  return [...list].sort((left, right) => {
    const leftAt = left.collectedAt ? Date.parse(left.collectedAt) : 0;
    const rightAt = right.collectedAt ? Date.parse(right.collectedAt) : 0;
    if (leftAt !== rightAt) return rightAt - leftAt;
    return left.snapshotId.localeCompare(right.snapshotId);
  })[0];
}

/** 同值代表按稳定快照 ID 取，与到达顺序无关，也不声称是最后一批。 */
function stableDaySnapshot(list: readonly HistorySnapshot[]): HistorySnapshot {
  return [...list].sort((left, right) => left.snapshotId.localeCompare(right.snapshotId))[0];
}

/**
 * 同日代表：confirmed 优先；否则只按所选指标真实数字值判断——同值取稳定快照并标
 * 「日终待核（同指标一致）」，不称末批；所选指标确实不同才进入末批待确认。
 * metric 省略时按 GMV 兜底以兼容旧调用，生产路径必须传实际所选指标。
 */
export function selectDayRepresentative(
  snapshots: readonly HistorySnapshot[],
  date: string,
  confirmedBatchIds: ReadonlySet<string>,
  metric: HistoryMetric = 'gmv',
): DaySelection {
  const day = snapshots.filter((snapshot) => snapshot.businessDate === date);
  if (day.length === 0) {
    return { date, snapshot: null, pending: true, reason: '该日无采集' };
  }
  const confirmed = day.filter((snapshot) => confirmedBatchIds.has(snapshot.batchId));
  if (confirmed.length > 0) {
    return { date, snapshot: lastByCollected(confirmed), pending: false, reason: '' };
  }
  const signatures = new Set(
    day.map((snapshot) => metricSignature(metric, snapshot.metrics[metric])),
  );
  if (signatures.size === 1) {
    return {
      date,
      snapshot: stableDaySnapshot(day),
      pending: true,
      reason: '日终待核（同指标一致）',
    };
  }
  const minute = day.filter(
    (snapshot) => snapshot.timePrecision === 'minute' && snapshot.collectedAt !== null,
  );
  if (minute.length > 0) {
    return {
      date,
      snapshot: lastByCollected(minute),
      pending: true,
      reason: '末批待核（未做日终确认）',
    };
  }
  return {
    date,
    snapshot: null,
    pending: true,
    reason: '当日多个不同批次且该指标真实取值不同，末批待确认',
  };
}

export function buildHistoryPoint(selection: DaySelection, metric: HistoryMetric): HistoryPoint {
  const base: HistoryPoint = {
    date: selection.date,
    at: selection.snapshot?.collectedAt ?? null,
    snapshotId: selection.snapshot?.snapshotId ?? null,
    batchId: selection.snapshot?.batchId ?? null,
    value: { ...EMPTY_VALUE },
    missingReason: selection.reason,
    dayEndPending: selection.pending,
  };
  if (!selection.snapshot) return base;
  if (selection.snapshot.scope.verification !== 'verified') {
    return { ...base, snapshotId: null, missingReason: '口径待核，断点' };
  }
  const value = selection.snapshot.metrics[metric] ?? EMPTY_VALUE;
  if (!hasNumericValue(value)) {
    // 缺值先说明缺哪个指标或仅有事件原文，不被日代表原因掩盖，也不填 0。
    const raw = value.raw.trim();
    const label = HISTORY_METRIC_LABELS[metric];
    return {
      ...base,
      snapshotId: null,
      value: { lo: null, hi: null, raw },
      missingReason:
        raw === ''
          ? `该批次无此指标（${label}数字值缺失），不填 0、断点`
          : `仅有原文「${raw}」，无${label}数字值，断点`,
    };
  }
  return { ...base, value };
}

export interface HistoryBuildInput {
  productId: string;
  scope: HistoryScope;
  scopeKey: string;
  metric: HistoryMetric;
  range: HistoryRange;
  dates: readonly string[];
  collectedDates: readonly string[];
  snapshots: readonly HistorySnapshot[];
  confirmedBatchIds: ReadonlySet<string>;
  today: string;
  /** 同商品 + 同窗口 + 同日期内其他口径的真实观测（date -> 口径标签），只用于说明。 */
  otherScopeEvidence?: Readonly<Record<string, string>>;
}

function comparablePoints(points: readonly HistoryPoint[]): HistoryPoint[] {
  return points.filter(
    (point) => point.snapshotId !== null && hasNumericValue(point.value),
  );
}

/** 严格可比：只算已确认日终、且不含今日未完结的日期；pending 阶段点不计入覆盖。 */
function strictPoints(points: readonly HistoryPoint[], today: string): HistoryPoint[] {
  return comparablePoints(points).filter(
    (point) => !point.dayEndPending && point.date !== today,
  );
}

function distinctMinuteTimes(
  snapshots: readonly HistorySnapshot[],
  dates: readonly string[],
): string[] {
  const times = new Set<string>();
  for (const snapshot of snapshots) {
    if (!dates.includes(snapshot.businessDate)) continue;
    if (snapshot.timePrecision !== 'minute' || !snapshot.collectedAt) continue;
    times.add(snapshot.collectedAt);
  }
  return [...times].sort();
}

/** 日内逐真实时点出点，不按日聚合；不足两个真时点则退回日代表。 */
function buildIntradayPoints(
  snapshots: readonly HistorySnapshot[],
  dates: readonly string[],
  metric: HistoryMetric,
  confirmedBatchIds: ReadonlySet<string>,
): HistoryPoint[] | null {
  const minute = snapshots
    .filter((snapshot) => dates.includes(snapshot.businessDate))
    .filter((snapshot) => snapshot.timePrecision === 'minute' && snapshot.collectedAt !== null)
    .sort((left, right) => {
      const delta = Date.parse(left.collectedAt ?? '') - Date.parse(right.collectedAt ?? '');
      if (delta !== 0) return delta;
      return left.snapshotId.localeCompare(right.snapshotId);
    });
  if (minute.length < 2) return null;
  return minute.map((snapshot) => {
    const confirmed = confirmedBatchIds.has(snapshot.batchId);
    return buildHistoryPoint(
      {
        date: snapshot.businessDate,
        snapshot,
        pending: !confirmed,
        reason: confirmed ? '' : '阶段点（未做日终确认）',
      },
      metric,
    );
  });
}

function explanationList(input: HistoryBuildInput, points: readonly HistoryPoint[]): string[] {
  const list: string[] = [];
  const collected = new Set(input.collectedDates);
  const otherScopes = input.otherScopeEvidence ?? {};
  const missingDays = input.dates.filter((date) => !collected.has(date));
  // 异口径存在证据只作说明：既不补进本口径曲线，也不把「有观测但口径不同」说成无采集。
  const otherScopeDays = missingDays.filter((date) => !!otherScopes[date]);
  const trueMissingDays = missingDays.filter((date) => !otherScopes[date]);
  if (trueMissingDays.length > 0) {
    list.push(`缺采日期：${trueMissingDays.join('、')}（断线，不补零）`);
  }
  if (otherScopeDays.length > 0) {
    const detail = otherScopeDays
      .map((date) => `${date}（${otherScopes[date]}）`)
      .join('、');
    list.push(
      `异口径日期：${detail} 有其他口径观测，按不同口径单独说明，不并入本口径曲线、也不等于无采集`,
    );
  }
  const unseen = input.dates.filter((date) => {
    if (!collected.has(date)) return false;
    return !input.snapshots.some(
      (snapshot) => snapshot.businessDate === date && snapshot.productId === input.productId,
    );
  });
  if (unseen.length > 0) {
    list.push(`未见商品：${unseen.join('、')}（不等于下榜）`);
  }
  const pendingScope = points.some((point) => point.missingReason === '口径待核，断点');
  if (pendingScope) list.push('口径待核，已断点');
  const missingMetric = points.filter(
    (point) =>
      point.snapshotId === null &&
      point.missingReason !== '' &&
      !point.missingReason.includes('口径待核'),
  );
  if (missingMetric.length > 0) list.push('部分日期缺该指标或批次待确认，已断点');
  const rawOnly = points.filter(
    (point) => point.snapshotId === null && point.value.raw !== '' && !hasNumericValue(point.value),
  );
  if (rawOnly.length > 0) list.push('存在无数字值的事件原文（如首次上榜/持平），不连线、不转 0');
  if (input.dates.includes(input.today)) list.push('今日未完结，仅阶段线索');
  if (points.some((point) => point.dayEndPending)) list.push('存在日终待核批次');
  const usable = comparablePoints(points);
  if (usable.length < 2) list.push('可核时点不足 2 个，暂不连线');
  if (usable.length > 0 && usable.every((point) => point.at === null)) {
    list.push('仅有日期精度，不绘小时点');
  }
  if (input.metric === 'newOnRank') list.push('新上榜为 0/1 状态阶梯，未知为断点');
  const collectedCount = input.dates.filter((date) => collected.has(date)).length;
  const strict = strictPoints(points, input.today);
  list.push(`已采 ${collectedCount}/${input.dates.length} 日，严格可比 ${strict.length} 日`);
  return list;
}

function overlap(left: HistoryValue, right: HistoryValue): boolean {
  const leftLo = left.lo ?? left.hi;
  const leftHi = left.hi ?? left.lo;
  const rightLo = right.lo ?? right.hi;
  const rightHi = right.hi ?? right.lo;
  if (leftLo === null || leftHi === null || rightLo === null || rightHi === null) return true;
  return leftHi >= rightLo && rightHi >= leftLo;
}

function scalarValue(value: HistoryValue): number {
  return value.hi ?? value.lo ?? 0;
}

function directionOf(
  metric: HistoryMetric,
  first: HistoryPoint,
  last: HistoryPoint,
): { direction: string; stageClue: string } {
  if (metric === 'newOnRank') {
    const from = first.value.raw || (first.value.lo === 1 ? '新上榜' : '非新上榜');
    const to = last.value.raw || (last.value.lo === 1 ? '新上榜' : '非新上榜');
    return { direction: `新上榜状态 ${from} → ${to}`, stageClue: '新上榜阶梯变化' };
  }
  if (metric === 'rank') {
    const from = scalarValue(first.value);
    const to = scalarValue(last.value);
    if (from === to) return { direction: '名次未变', stageClue: '按数字比较名次' };
    return to < from
      ? { direction: '排名前移（数字越小越靠前）', stageClue: '排名方向反向判断' }
      : { direction: '排名后移（数字越小越靠前）', stageClue: '排名方向反向判断' };
  }
  if (metric === 'rankChange') {
    const from = scalarValue(first.value);
    const to = scalarValue(last.value);
    const trend = to === from ? '变化原值持平' : to > from ? '变化原值上升' : '变化原值下降';
    return {
      direction: `${trend}（按来源符号保留，未推断排名方向）`,
      stageClue: '排名变化原值不反向判断',
    };
  }
  if (overlap(first.value, last.value)) {
    return { direction: '区间重叠，未确认变化', stageClue: '区间重叠，保守判断' };
  }
  const from = scalarValue(first.value);
  const to = scalarValue(last.value);
  return to >= from
    ? { direction: '档位上升', stageClue: '档位变化，不代表新增量' }
    : { direction: '档位下降', stageClue: '档位变化，不代表新增量' };
}

function formatMetricValue(value: HistoryValue, unit: string): string {
  const { lo, hi } = value;
  if (lo !== null && hi !== null && lo !== hi) return `${lo}-${hi}${unit}`;
  return `${lo ?? hi ?? '—'}${unit}`;
}

function findSnapshotById(
  snapshots: readonly HistorySnapshot[],
  snapshotId: string | null,
): HistorySnapshot | null {
  if (!snapshotId) return null;
  return snapshots.find((snapshot) => snapshot.snapshotId === snapshotId) ?? null;
}

/** 交量/排名/视频证据各自取同起终快照上的对应指标，不拿当前指标冒充。 */
function evidenceText(
  metric: HistoryMetric,
  startSnapshot: HistorySnapshot | null,
  endSnapshot: HistorySnapshot | null,
): string {
  const label = HISTORY_METRIC_LABELS[metric];
  const unit = HISTORY_METRIC_UNITS[metric];
  const startValue = startSnapshot?.metrics[metric];
  const endValue = endSnapshot?.metrics[metric];
  if (
    !startValue ||
    !endValue ||
    !hasNumericValue(startValue) ||
    !hasNumericValue(endValue)
  ) {
    return `${label}证据不足`;
  }
  const startText = `${startSnapshot?.businessDate ?? ''} ${formatMetricValue(startValue, unit)}`;
  const endText = `${endSnapshot?.businessDate ?? ''} ${formatMetricValue(endValue, unit)}`;
  return `${startText} → ${endText}`;
}

function buildSignalEvidence(
  input: HistoryBuildInput,
  points: readonly HistoryPoint[],
): HistorySignal['evidence'] {
  const usable = comparablePoints(points);
  return {
    metric: input.metric,
    range: input.range,
    dates: input.dates,
    points: usable.map((point) => ({
      date: point.date,
      lo: point.value.lo,
      hi: point.value.hi,
      raw: point.value.raw,
      snapshotId: point.snapshotId,
    })),
  };
}

export function buildHistorySignal(
  input: HistoryBuildInput,
  points: readonly HistoryPoint[],
  productSnapshots: readonly HistorySnapshot[],
): HistorySignal {
  const usable = comparablePoints(points);
  const strict = strictPoints(points, input.today);
  const collectedCount = input.dates.filter((date) => input.collectedDates.includes(date)).length;
  const coverage = `已采 ${collectedCount}/${input.dates.length} 日，严格可比 ${strict.length} 日`;
  const start = input.dates[0] ?? '';
  const end = input.dates[input.dates.length - 1] ?? '';
  const base: HistorySignal = {
    signalId: signalStableId({
      productId: input.productId,
      metric: input.metric,
      scopeKey: input.scopeKey,
      start,
      end,
    }),
    productId: input.productId,
    metric: input.metric,
    start,
    end,
    startSnapshotId: usable[0]?.snapshotId ?? null,
    endSnapshotId: usable[usable.length - 1]?.snapshotId ?? null,
    scopeKey: input.scopeKey,
    collectedDays: collectedCount,
    comparableDays: strict.length,
    coverage,
    direction: '无法判断（覆盖不足）',
    stageClue: '阶段线索：可核时点不足',
    amountEvidence: '成交证据不足',
    rankEvidence: '排名证据不足',
    videoEvidence: '视频供给证据不足',
    suggestedAction: '继续观察',
    version: SIGNAL_VERSION,
    evidence: buildSignalEvidence(input, points),
  };
  if (usable.length < 2) return base;
  const first = usable[0];
  const last = usable[usable.length - 1];
  const startSnapshot = findSnapshotById(productSnapshots, first.snapshotId);
  const endSnapshot = findSnapshotById(productSnapshots, last.snapshotId);
  const { direction, stageClue } = directionOf(input.metric, first, last);
  const stagePending =
    strict.length < SEVEN_DAYS ||
    points.some((point) => point.dayEndPending) ||
    input.dates.includes(input.today);
  const suggested: FollowupStatus =
    direction.startsWith('档位上升') || direction.startsWith('排名前移')
      ? '优先复看'
      : direction.startsWith('档位下降') && input.metric === 'videos'
        ? '排查内容供给'
        : '继续观察';
  return {
    ...base,
    direction,
    stageClue: stagePending ? `阶段线索：${stageClue}` : stageClue,
    amountEvidence: evidenceText('gmv', startSnapshot, endSnapshot),
    rankEvidence: evidenceText('rank', startSnapshot, endSnapshot),
    videoEvidence: evidenceText('videos', startSnapshot, endSnapshot),
    suggestedAction: suggested,
  };
}

export function buildProductHistory(input: HistoryBuildInput): ProductHistory {
  const productSnapshots = input.snapshots.filter(
    (snapshot) => snapshot.productId === input.productId && snapshot.scopeKey === input.scopeKey,
  );
  const intradayPoints =
    input.range === 'intraday'
      ? buildIntradayPoints(
          productSnapshots,
          input.dates,
          input.metric,
          input.confirmedBatchIds,
        )
      : null;
  const daySelections = input.dates.map((date) =>
    selectDayRepresentative(productSnapshots, date, input.confirmedBatchIds, input.metric),
  );
  const otherScopes = input.otherScopeEvidence ?? {};
  const ownCollected = new Set(input.collectedDates);
  const points = (
    intradayPoints ?? daySelections.map((selection) => buildHistoryPoint(selection, input.metric))
  ).map((point) => {
    // 只有「本口径当天没有任何批次」才改用异口径说明；
    // 本口径有快照只缺指标、或已采未见商品时保留原原因。
    if (point.snapshotId !== null) return point;
    const label = otherScopes[point.date];
    if (!label || point.missingReason !== '该日无采集') return point;
    if (ownCollected.has(point.date)) return point;
    return {
      ...point,
      missingReason: `该日仅有其他口径观测（${label}），本口径未采；不计入本口径曲线，也不等于无采集`,
    };
  });
  const usable = comparablePoints(points);
  const lineAllowed =
    input.range === 'intraday'
      ? distinctMinuteTimes(productSnapshots, input.dates).length >= 2
      : usable.length >= 2;
  return {
    productId: input.productId,
    scopeKey: input.scopeKey,
    scope: input.scope,
    points,
    signal: buildHistorySignal(input, points, productSnapshots),
    lineAllowed,
    explanations: explanationList(input, points),
  };
}

/** 分页游标循环防护：已见过的 token 不允许再发起请求。 */
export function isFreshPageToken(seen: ReadonlySet<string>, token: string | undefined): boolean {
  if (!token) return false;
  return !seen.has(token);
}
