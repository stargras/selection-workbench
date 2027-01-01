// Pure history-trend math for the recommendation cards.
//
// No React, DOM, storage or network access. It only reads the shared history
// contract projected by `buildHistoryObservations` and never invents values:
// a missing band stays missing (no 0, no forward fill, no interpolation).
import type {
  HistoryMetric,
  HistoryObservation,
  HistoryPoint,
  HistoryRange,
  HistoryScope,
  HistorySignal,
  HistoryValue,
  ProductHistory,
} from '@shared/history.interface';

export const HISTORY_TIME_ZONE = 'Asia/Shanghai';

export const HISTORY_NO_INFERENCE_NOTE =
  '缺采、未见商品或指标缺失只表示这次没取到，不等于下榜；不补零、不前值填充、不插值。';

const DAY_MS = 86_400_000;
const DEFAULT_CHUNK_SIZE = 100;

/** Chinese wall-clock date (Asia/Shanghai) for a real instant. */
export function shanghaiToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: HISTORY_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function isHistoryDate(value: string): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = Date.parse(`${value}T00:00:00+08:00`);
  if (!Number.isFinite(parsed)) return false;
  return shanghaiToday(new Date(parsed)) === value;
}

export function shiftHistoryDate(date: string, days: number): string {
  if (!isHistoryDate(date) || !Number.isFinite(days)) return '';
  const base = Date.parse(`${date}T00:00:00+08:00`);
  return shanghaiToday(new Date(base + Math.round(days) * DAY_MS));
}

export interface HistoryRangeValue {
  range: HistoryRange;
  start: string;
  end: string;
}

/** Default range: seven natural days in Shanghai, ending today (inclusive). */
export function defaultHistoryRange(now: Date = new Date()): HistoryRangeValue {
  const end = shanghaiToday(now);
  return { range: 'seven-days', start: shiftHistoryDate(end, -6), end };
}

export function normalizeHistoryRange(
  value: HistoryRangeValue,
  now: Date = new Date(),
): HistoryRangeValue {
  const today = shanghaiToday(now);
  const end = isHistoryDate(value.end) ? value.end : today;
  if (value.range === 'intraday') {
    return { range: 'intraday', start: end, end };
  }
  if (value.range === 'seven-days') {
    return { range: 'seven-days', start: shiftHistoryDate(end, -6), end };
  }
  const start = isHistoryDate(value.start) ? value.start : end;
  return { range: 'custom', start, end };
}

export function historyDayCount(value: HistoryRangeValue): number {
  if (!isHistoryDate(value.start) || !isHistoryDate(value.end)) return 0;
  const start = Date.parse(`${value.start}T00:00:00+08:00`);
  const end = Date.parse(`${value.end}T00:00:00+08:00`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.round((end - start) / DAY_MS) + 1;
}

export function historyRangeIssues(
  value: HistoryRangeValue,
  now: Date = new Date(),
): string[] {
  const issues: string[] = [];
  const today = shanghaiToday(now);
  if (!isHistoryDate(value.start) || !isHistoryDate(value.end)) {
    issues.push('请选择有效的起始日期与截止日期（中国时区）。');
    return issues;
  }
  if (value.range === 'custom' && value.start > value.end) {
    issues.push('起始日期不能晚于截止日期。');
  }
  if (value.end > today) {
    issues.push(`截止日期不能晚于中国时区今天（${today}）。`);
  }
  if (value.range === 'intraday' && value.start !== value.end) {
    issues.push('日内范围只包含截止日期当天。');
  }
  return issues;
}

export function rangeSummary(value: HistoryRangeValue): string {
  if (!isHistoryDate(value.start) || !isHistoryDate(value.end)) {
    return '历史范围待核';
  }
  if (value.range === 'intraday') {
    return `${value.end} 当天 · 只有明确到分钟的采集时点才连线`;
  }
  return `${value.start} 至 ${value.end} · 共 ${historyDayCount(value)} 个自然日`;
}

/** Request chunks: the query carries every matched product id, never only six. */
export function chunkHistoryIds(
  ids: readonly string[],
  size: number = DEFAULT_CHUNK_SIZE,
): string[][] {
  const limit = Number.isFinite(size) && size > 0 ? Math.floor(size) : DEFAULT_CHUNK_SIZE;
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of ids) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  const chunks: string[][] = [];
  for (let index = 0; index < unique.length; index += limit) {
    chunks.push(unique.slice(index, index + limit));
  }
  return chunks;
}

/** Comparable-scope signature; the server key uses the same field order. */
export function scopeSignature(scope: HistoryScope): string {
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

/**
 * Scopes come from the projected observations of the loaded batch, filtered by
 * the selected statistical window. Nothing is marked verified here.
 */
export function uniqueHistoryScopes(
  observations: readonly HistoryObservation[],
  windowKey: string,
): HistoryScope[] {
  const seen = new Set<string>();
  const scopes: HistoryScope[] = [];
  for (const observation of observations) {
    const scope = observation?.scope;
    if (!scope || !scope.source) continue;
    if (windowKey && scope.windowKey !== windowKey) continue;
    const signature = scopeSignature(scope);
    if (seen.has(signature)) continue;
    seen.add(signature);
    scopes.push(scope);
  }
  return scopes;
}

export function scopeText(scope: HistoryScope | null): string {
  if (!scope) return '口径待核（未识别到可比口径）';
  const parts = [
    scope.source,
    scope.windowLabel || scope.windowKey,
    scope.definition,
    scope.category,
    scope.boardScope,
    [scope.currency, scope.timeZone].filter(Boolean).join('/'),
  ].filter((part) => !!part);
  const suffix = scope.verification === 'verified' ? '' : '（口径待核）';
  return `${parts.join(' · ')}${suffix}`;
}

/**
 * Only a verified current scope may be compared with the currently loaded
 * batch. Stored history with a pending scope is viewable, never comparable,
 * and nothing is upgraded to verified on the client.
 */
export function verifiedScopeSignatures(scopes: readonly HistoryScope[]): string[] {
  return scopes
    .filter((scope) => scope.verification === 'verified')
    .map((scope) => scopeSignature(scope));
}

export function isScopeComparable(
  scope: HistoryScope | null | undefined,
  verifiedSignatures: readonly string[],
): boolean {
  if (!scope) return false;
  if (scope.verification !== 'verified') return false;
  return verifiedSignatures.includes(scopeSignature(scope));
}

/** Short, complete enough label for the per-card scope selector. */
export function scopeOptionLabel(scope: HistoryScope): string {
  const parts = [
    scope.source,
    scope.windowLabel || scope.windowKey,
    scope.category || '类目未提供',
    scope.definition || '定义未提供',
    scope.verification === 'verified' ? '已核口径' : '待核口径',
  ].filter((part) => !!part);
  return parts.join(' · ');
}

/**
 * A stored scope has real observations when at least one point comes from a real
 * snapshot, carries an original event text (首次上榜/持平) or is marked as a
 * per-batch metric gap. A numeric-only check would drop snapshots whose 客单价 is
 * missing, and an empty Cartesian scope would look like real history.
 */
export function hasRealObservations(
  history: ProductHistory | null | undefined,
): boolean {
  if (!history || !Array.isArray(history.points)) return false;
  return history.points.some((point) => {
    if (!point) return false;
    if (point.snapshotId) return true;
    const raw = typeof point.value?.raw === 'string' ? point.value.raw.trim() : '';
    if (raw) return true;
    return point.missingReason.startsWith('该批次');
  });
}

/**
 * One stored scope at a time: never merges two scopes into one curve, and never
 * adopts the first response silently when the first is a pending empty-category
 * scope. `preferredScopeKey` is what the operator picked and always wins while
 * it still exists.
 */
export function chooseHistoryScope(
  histories: readonly ProductHistory[],
  verifiedSignatures: readonly string[],
  preferredScopeKey: string,
): ProductHistory | null {
  if (!histories.length) return null;
  if (preferredScopeKey) {
    const preferred = histories.find((entry) => entry.scopeKey === preferredScopeKey);
    if (preferred) return preferred;
  }
  // 1) 精确匹配当前实际口径（已核且与本批一致）优先。
  const comparable = histories.find((entry) =>
    isScopeComparable(entry.scope, verifiedSignatures),
  );
  if (comparable) return comparable;
  // 2) 否则优先有该商品真实观测的已存口径；空笛卡尔口径不能当默认历史结果。
  const observed = histories.find((entry) => hasRealObservations(entry));
  if (observed) return observed;
  return histories[0];
}

export interface MetricBand {
  lo: number | null;
  hi: number | null;
  has: boolean;
  raw: string;
}

export function valueBand(value: HistoryValue | null | undefined): MetricBand {
  const raw = value && typeof value.raw === 'string' ? value.raw : '';
  const lo = typeof value?.lo === 'number' && Number.isFinite(value.lo) ? value.lo : null;
  const hi = typeof value?.hi === 'number' && Number.isFinite(value.hi) ? value.hi : null;
  return {
    lo: lo === null ? hi : lo,
    hi: hi === null ? lo : hi,
    has: lo !== null || hi !== null,
    raw,
  };
}

const numberText = (value: number): string =>
  new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value);

/** Real lower/upper band text; a midpoint is never presented as the value. */
export function formatHistoryBand(
  band: MetricBand,
  metric: HistoryMetric,
  unit: string,
): string {
  if (!band.has) return '未提供';
  const lo = band.lo;
  const hi = band.hi;
  if (metric === 'newOnRank') {
    if (lo === 1) return '明确新上榜';
    if (lo === 0) return '明确非新上榜';
    return '新上榜状态待核';
  }
  if (lo === null && hi === null) return '未提供';
  if (lo === null) return `${numberText(hi ?? 0)}${unit}（上界，下界缺）`;
  if (hi === null) return `${numberText(lo)}${unit}（下界，上界缺）`;
  if (lo === hi) return `${numberText(lo)}${unit}`;
  return `${numberText(lo)}–${numberText(hi)}${unit}`;
}

export function formatHistoryValue(
  value: HistoryValue | null | undefined,
  metric: HistoryMetric,
  unit: string,
): string {
  return formatHistoryBand(valueBand(value), metric, unit);
}

/**
 * Real instant of a point. A date-only observation stays at Chinese midnight
 * (its real date), and a minute value is parsed as Chinese wall time, so no
 * browser UTC offset can shift the x position.
 */
export function pointTimestamp(date: string, at: string | null): number | null {
  const wall = wallClock(at);
  if (wall !== null) return wall;
  if (!isHistoryDate(date)) return null;
  const day = Date.parse(`${date}T00:00:00+08:00`);
  return Number.isFinite(day) ? day : null;
}

function wallClock(at: string | null): number | null {
  if (!at || typeof at !== 'string') return null;
  const text = at.trim().replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return null;
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(text);
  const parsed = Date.parse(hasZone ? text : `${text.slice(0, 16)}:00+08:00`);
  return Number.isFinite(parsed) ? parsed : null;
}

export function historyTimeLabel(timestamp: number, withTime: boolean = false): string {
  const options: Intl.DateTimeFormatOptions = {
    timeZone: HISTORY_TIME_ZONE,
    month: '2-digit',
    day: '2-digit',
  };
  if (withTime) {
    options.hour = '2-digit';
    options.minute = '2-digit';
    options.hour12 = false;
  }
  return new Intl.DateTimeFormat('zh-CN', options).format(new Date(timestamp));
}

export interface HistoryDomain {
  from: number;
  to: number;
}

export function historyDomain(
  stamps: readonly number[],
  options: { start: string; end: string; range: HistoryRange },
): HistoryDomain {
  const valid = stamps.filter((value) => Number.isFinite(value));
  const dayStart = isHistoryDate(options.start)
    ? Date.parse(`${options.start}T00:00:00+08:00`)
    : NaN;
  const dayEnd = isHistoryDate(options.end)
    ? Date.parse(`${options.end}T00:00:00+08:00`) + DAY_MS
    : NaN;
  if (options.range === 'intraday' && valid.length) {
    const from = Math.min(...valid);
    const to = Math.max(...valid);
    if (to - from >= 60_000) return { from, to };
    return { from: from - 1_800_000, to: to + 1_800_000 };
  }
  if (Number.isFinite(dayStart) && Number.isFinite(dayEnd) && dayEnd > dayStart) {
    return { from: dayStart, to: dayEnd };
  }
  if (valid.length) {
    const from = Math.min(...valid);
    const to = Math.max(...valid);
    if (to > from) return { from, to };
    return { from: from - DAY_MS, to: to + DAY_MS };
  }
  const now = Date.now();
  return { from: now - DAY_MS, to: now };
}

export interface SparkSlot {
  index: number;
  ts: number;
  /** Normalized 0..1 position on the real time axis (unequal intervals kept). */
  x: number;
  lo: number | null;
  hi: number | null;
  point: HistoryPoint;
}

export interface SparkSeries {
  slots: SparkSlot[];
  yMin: number;
  yMax: number;
  hasValue: boolean;
  missing: number;
  from: number;
  to: number;
}

const clamp01 = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
};

export function sparkSeries(
  points: readonly HistoryPoint[],
  options: { start: string; end: string; range: HistoryRange },
): SparkSeries {
  const slots: SparkSlot[] = [];
  const stamps: number[] = [];
  for (const point of points) {
    const ts = pointTimestamp(point.date, point.at);
    if (ts === null) continue;
    stamps.push(ts);
    const band = valueBand(point.value ?? null);
    slots.push({ index: slots.length, ts, x: 0, lo: band.lo, hi: band.hi, point });
  }
  slots.sort((a, b) => a.ts - b.ts);
  slots.forEach((slot, index) => {
    slot.index = index;
  });
  const domain = historyDomain(stamps, options);
  const span = domain.to - domain.from;
  for (const slot of slots) {
    slot.x = span > 0 ? clamp01((slot.ts - domain.from) / span) : 0;
  }
  let yMin = Number.POSITIVE_INFINITY;
  let yMax = Number.NEGATIVE_INFINITY;
  let missing = 0;
  for (const slot of slots) {
    if (slot.lo === null && slot.hi === null) missing += 1;
    for (const value of [slot.lo, slot.hi]) {
      if (value === null) continue;
      yMin = Math.min(yMin, value);
      yMax = Math.max(yMax, value);
    }
  }
  const hasValue = yMin !== Number.POSITIVE_INFINITY;
  return {
    slots,
    yMin: hasValue ? yMin : 0,
    yMax: hasValue ? yMax : 1,
    hasValue,
    missing,
    from: domain.from,
    to: domain.to,
  };
}

export interface TierChange {
  text: string;
  tone: 'up' | 'down' | 'flat' | 'overlap' | 'unknown';
}

const unknownTier = (text: string): TierChange => ({ text, tone: 'unknown' });

/**
 * Tier change between the start of the window and the currently loaded batch.
 * Interval overlap is reported as overlap, never as a growth rate.
 */
export function describeTierChange(input: {
  metric: HistoryMetric;
  label: string;
  unit: string;
  current: { lo: number; hi: number } | null;
  currentRaw: string;
  earliest: HistoryPoint | null;
}): TierChange {
  const current = input.current;
  const startBand = valueBand(input.earliest?.value ?? null);
  if (!current) {
    return unknownTier(`当前批次缺少${input.label}，档位变化待核（不按 0 计算）。`);
  }
  if (!startBand.has) {
    const when = input.earliest ? `（${input.earliest.date}）` : '';
    const reason = input.earliest?.missingReason ? `：${input.earliest.missingReason}` : '';
    return unknownTier(`起点快照${when}缺少${input.label}${reason}，档位变化待核。`);
  }
  const startLo = startBand.lo === null ? NaN : startBand.lo;
  const startHi = startBand.hi === null ? NaN : startBand.hi;
  const currentLo = Math.min(current.lo, current.hi);
  const currentHi = Math.max(current.lo, current.hi);
  const startText = formatHistoryBand(startBand, input.metric, input.unit);
  const currentText = formatHistoryBand(
    { lo: currentLo, hi: currentHi, has: true, raw: input.currentRaw },
    input.metric,
    input.unit,
  );
  const prefix = `较起点${input.earliest ? `（${input.earliest.date}）` : ''} ${startText} → ${currentText}`;
  if (input.metric === 'newOnRank') {
    if (startLo === currentLo) {
      return { text: `${prefix}：阶梯状态未变。`, tone: 'flat' };
    }
    return {
      text: `${prefix}：阶梯状态发生变化（明确标记，不是增长幅度）。`,
      tone: currentLo === 1 ? 'up' : 'down',
    };
  }
  if (input.metric === 'rankChange') {
    if (startLo === currentLo) {
      return {
        text: `${prefix}：排名变化原值持平。原文${input.currentRaw ? `「${input.currentRaw}」` : '未提供'}。`,
        tone: 'flat',
      };
    }
    return {
      text: `${prefix}：排名变化原值为事件记录，原文${input.currentRaw ? `「${input.currentRaw}」` : '未提供'}，不当作连续增长。`,
      tone: currentLo > startLo ? 'up' : 'down',
    };
  }
  if (input.metric === 'rank') {
    if (currentHi < startLo) {
      return { text: `${prefix}：排名上移（数字更小，更靠前）。`, tone: 'up' };
    }
    if (currentLo > startHi) {
      return { text: `${prefix}：排名下移（数字更大，更靠后）。`, tone: 'down' };
    }
    return { text: `${prefix}：排名区间重叠，方向待核。`, tone: 'overlap' };
  }
  if (currentLo > startHi) {
    return { text: `${prefix}：档位上移。`, tone: 'up' };
  }
  if (currentHi < startLo) {
    return { text: `${prefix}：档位下移。`, tone: 'down' };
  }
  return { text: `${prefix}：区间重叠，未形成明确档位变化。`, tone: 'overlap' };
}

/**
 * Intraday lines need two real minute-precision observations of one scope.
 * Takes only the points and the selected range: the metric never relaxes it.
 */
export function intradayLineNote(
  points: readonly HistoryPoint[],
  range: HistoryRange,
): string {
  if (range !== 'intraday') return '';
  const minute = points.filter(
    (point) => !!point.at && valueBand(point.value ?? null).has,
  ).length;
  const dateOnly = points.filter((point) => !point.at).length;
  if (points.length === 0) {
    return '本区间没有取到该商品的快照；未见商品不等于下榜。';
  }
  if (minute < 2) {
    return `日内只有 ${minute} 个明确到分钟的采集时点，不足以连线；仅有日期的观测按日期显示，不生成小时曲线。`;
  }
  return dateOnly
    ? `其中 ${dateOnly} 个观测只有日期，按日期显示，不当作小时点。`
    : '';
}

export function coverageNote(signal: HistorySignal | null): string {
  if (!signal) return '覆盖情况待核';
  const parts = [
    `已采 ${signal.collectedDays} 天`,
    `严格可比 ${signal.comparableDays} 天`,
  ];
  if (signal.coverage) parts.push(signal.coverage);
  return parts.join(' · ');
}

export function formatPointTitle(
  point: HistoryPoint,
  metric: HistoryMetric,
  unit: string,
  scope: HistoryScope | null,
): string {
  const band = valueBand(point.value ?? null);
  const lines = [
    `${point.date}${point.at ? ` ${point.at}` : '（仅日期，无采集时点）'}`,
    `下界/上界：${formatHistoryBand(band, metric, unit)}${band.raw ? `（原文「${band.raw}」）` : ''}`,
    `来源批次：${point.batchId || '未提供'}`,
    `口径：${scopeText(scope)}`,
    point.dayEndPending ? '日终：末批待核' : '日终：已核',
  ];
  if (point.missingReason) lines.push(`缺失原因：${point.missingReason}`);
  return lines.join('\n');
}

export function escapeHistoryHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
