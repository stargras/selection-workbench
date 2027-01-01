import { Engine } from './engine.ts';
import { metricValue, WINDOW_OPTIONS, type Candidate, type MetricWindow } from './recommendation-model.ts';
import type { RankBand } from './rank-product.ts';
export type SalesMetric = 'gmv' | 'qty';
export type Period = {
  begin: string;
  end: string;
};
export type HistoryQuestion = {
  when: 'sameLastYear' | 'current' | 'dates';
  begin?: string;
  end?: string;
  metric: SalesMetric;
};
export interface Observation extends Period {
  key: string;
  id: string;
  category: string;
  source: string;
  zone: string;
  window: MetricWindow;
  gmv: RankBand | null;
  qty: RankBand | null;
  cutoff: string;
  /** 云端读侧的精确口径键；本地归档记录不带该字段。 */
  scopeKey?: string;
  /** 该时点的缺采或缺指标原文；有值时代表这次没取到，不是 0，也不等于下榜。 */
  gap?: string;
  /** 末批未确认的日终状态，不能当成官方日终完整。 */
  dayEndPending?: boolean;
}
export interface CategoryTotal {
  category: string;
  lo: number;
  hi: number;
  count: number;
  missing: number;
  days: number;
}
export interface HistoryGroup {
  source: string;
  zone: string;
  categories: CategoryTotal[];
  days: number;
  complete: boolean;
}
/** 云端多日实时历史的真实观测展示单元，只读。 */
export interface HistoryObservationView {
  id: string;
  date: string;
  scopeKey: string;
  /** 原始区间文字；缺采时为空。 */
  valueText: string;
  /** 短状态：观测、日终待核或缺采原文。 */
  status: string;
}

export interface HistoryCoverage {
  scopeKey: string;
  window: MetricWindow;
  /** 已取得真实观测的自然日数。 */
  days: number;
  /** 请求的原区间自然日数。 */
  span: number;
  /** 缺采或缺指标的自然日数。 */
  gapDays: number;
  dayEndPending: boolean;
}

export interface HistoryAnswer {
  period: Period;
  metric: SalesMetric;
  groups: HistoryGroup[];
  leading: string[];
  summary: string;
  /** 云端多日实时历史的真实时点观测；不由这些时点相加出期间成交。 */
  observations?: HistoryObservationView[];
  coverage?: HistoryCoverage;
  mode?: 'archive' | 'cloud';
}
const DAY = 86400000;
const norm = (v: unknown) => String(v ?? '').trim();
export function dateOnly(value: unknown): string {
  const m = norm(value).match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})(?:日)?(?:$|[ T])/);
  if (!m)
    return '';
  const iso = m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === iso ? iso : '';
}
function shifted(date: string, days: number) { return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10); }
function lastYear(date: string) {
  const candidate = String(Number(date.slice(0, 4)) - 1) + date.slice(4);
  return dateOnly(candidate) || candidate.slice(0, 8) + '28';
}
export function businessDate() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (key: string) => parts.find(p => p.type === key)!.value;
  return [part('year'), part('month'), part('day')].join('-');
}
export function referencePeriod(items: Candidate[], window: MetricWindow, today: string): Period {
  const periods = items.map(i => i.row?.compassWindows?.[window]?.window)
    .map(p => ({ begin: dateOnly(p?.begin), end: dateOnly(p?.end) }))
    .filter(p => p.begin && p.end && p.begin <= p.end).sort((a, b) => b.end.localeCompare(a.end));
  if (periods.length)
    return periods[0];
  if (!dateOnly(today)) return { begin: '', end: '' };
  const end = window === 'realtime' ? today : shifted(today, -1);
  return { begin: shifted(end, window === 'week' ? -6 : window === 'month' ? -29 : 0), end };
}
export function queryPeriod(question: HistoryQuestion, reference: Period): Period {
  if (question.when === 'sameLastYear')
    return { begin: lastYear(reference.begin), end: lastYear(reference.end) };
  if (question.when === 'current')
    return reference;
  const begin = dateOnly(question.begin), end = dateOnly(question.end);
  if (!begin || !end || begin > end)
    throw new Error('请提供要比较的起止日期。');
  return { begin, end };
}
function observedRange(row: any, metric: SalesMetric, window: MetricWindow): RankBand | null {
  const v = metricValue(row, metric, window);
  return v && v.source === 'window' && v.lo >= 0 && v.hi >= v.lo ? { lo: v.lo, hi: v.hi } : null;
}
export function observations(rows: readonly any[], fallbackSource = '导入榜单'): Observation[] {
  const records: Observation[] = [];
  for (const row of rows) {
    const id = norm(row.productId), category = norm(row.category);
    if (!id || !category)
      continue;
    const source = norm(row.sourceKey) || norm(row.source) || fallbackSource;
    if (/虚构演示/.test(source + norm(row.source)))
      continue;
    for (const { value: window } of WINDOW_OPTIONS) {
      const raw = row.compassWindows?.[window]?.window;
      const begin = dateOnly(raw?.begin), end = dateOnly(raw?.end);
      if (!begin || !end || begin > end)
        continue;
      const gmv = observedRange(row, 'gmv', window), qty = observedRange(row, 'qty', window);
      if (!gmv && !qty)
        continue;
      const zone = norm(raw.timezone) || '未提供时区';
      const cutoff = norm(row.statsEnd).replace('T', ' ');
      records.push({
        key: JSON.stringify([source, zone, window, begin, end, id]), source, zone, id, category, window, begin, end, gmv, qty,
        cutoff: dateOnly(cutoff) ? cutoff : ''
      });
    }
  }
  return records;
}
export function observationsFromCsv(csv: string, name: string) {
  const data = Engine.parseCSV(csv, name, true);
  const records = observations(data.rows);
  if (!records.length)
    throw new Error('历史 CSV 需要商品ID、名称、类目、统计窗口、起止日期，以及短视频支付金额或成交件数。可导入工作台导出的大盘 CSV。');
  return records;
}
function latest(a: Observation | undefined, b: Observation) {
  if (!a)
    return b;
  return a.cutoff > b.cutoff ? a : b;
}
export function summarizeHistory(records: Observation[], period: Period, metric: SalesMetric, window: MetricWindow, categories: string[] = []): HistoryAnswer {
  const span = (Date.parse(period.end) - Date.parse(period.begin)) / DAY + 1;
  const venues = new Map<string, Observation[]>();
  const unique = new Map<string, Observation>();
  for (const r of records)
    unique.set(r.key, latest(unique.get(r.key), r));
  for (const r of unique.values()) {
    if (r.begin < period.begin || r.end > period.end || (categories.length && !categories.includes(r.category)))
      continue;
    const key = JSON.stringify([r.source, r.zone]);
    const list = venues.get(key) ?? [];
    list.push(r);
    venues.set(key, list);
  }
  const groups: HistoryGroup[] = [];
  for (const rows of venues.values()) {
    const exact = rows.filter(r => r.begin === period.begin && r.end === period.end);
    // A single period total or a sequence of full natural days may be used, never both.
    let usable = exact.filter(r => r.window === window);
    if (!usable.length) {
      const kind = exact.find(r => r.window !== 'realtime')?.window;
      usable = kind ? exact.filter(r => r.window === kind) : [];
    }
    if (!usable.length)
      usable = rows.filter(r => r.window === 'day' && r.begin === r.end);
    if (!usable.length)
      continue;
    const daily = usable.every(r => r.begin === r.end);
    const byCategory = new Map<string, Observation[]>();
    for (const r of usable) {
      const group = byCategory.get(r.category) ?? [];
      group.push(r);
      byCategory.set(r.category, group);
    }
    const days = daily ? new Set(usable.map(r => r.begin)).size : span;
    const totals: CategoryTotal[] = [];
    for (const [category, group] of byCategory) {
      const values = group.filter(r => r[metric]);
      if (!values.length)
        continue;
      totals.push({
        category, lo: values.reduce((n, r) => n + r[metric]!.lo, 0), hi: values.reduce((n, r) => n + r[metric]!.hi, 0),
        count: new Set(values.map(r => r.id)).size, missing: group.length - values.length, days: daily ? new Set(values.map(r => r.begin)).size : span
      });
    }
    if (!totals.length)
      continue;
    totals.sort((a, b) => b.lo - a.lo || b.hi - a.hi || a.category.localeCompare(b.category));
    groups.push({
      source: usable[0].source, zone: usable[0].zone, days, categories: totals,
      complete: days === span && totals.length === byCategory.size && totals.every(c => c.days === span && !c.missing)
    });
  }
  const label = metric === 'gmv' ? '短视频支付金额' : '短视频成交件数';
  const leading = new Set<string>();
  for (const g of groups) {
    if (!g.complete)
      continue;
    for (const c of g.categories)
      if (c.hi >= g.categories[0].lo)
        leading.add(c.category);
  }
  const summary = !groups.length ? '未找到这段日期、所选类目和指标的可比记录。可导入该时段的历史 CSV。' :
    groups.some(g => !g.complete) ? '部分日期或指标缺失，只列已观察值。' :
      groups.map(g => { const top = g.categories.filter(c => c.hi >= g.categories[0].lo).map(c => c.category); return g.source + '中，' + (top.length === 1 ? '「' + top[0] + '」的' + label + '在已收录类目中最高。' : top.join('、') + '位于前列，区间重叠，无法确定先后。'); }).join(' ');
  return { period, metric, groups, leading: [...leading], summary };
}
function bandText(band: RankBand | null): string {
  if (!band)
    return '';
  return band.lo === band.hi ? String(band.lo) : band.lo + '–' + band.hi;
}
/**
 * 云端多日实时历史回答：按真实 scopeKey、统计窗口、日期与商品输出原始时点观测。
 * 不同日期、不同口径各自独立，不做区间相加、不取中点，也不把时点累计当期间成交；
 * 因为时点档位无法证明期间领先，leading 保持为空。
 */
export function summarizeCloudHistory(records: Observation[], period: Period, metric: SalesMetric, window: MetricWindow, categories: string[] = []): HistoryAnswer {
  const begin = dateOnly(period.begin), end = dateOnly(period.end);
  const span = begin && end && begin <= end ? Math.round((Date.parse(end) - Date.parse(begin)) / DAY) + 1 : 0;
  const windowLabel = WINDOW_OPTIONS.find(option => option.value === window)?.label ?? window;
  const label = metric === 'gmv' ? '短视频支付金额' : '短视频成交件数';
  const unique = new Map<string, Observation>();
  if (begin && end) {
    for (const r of records) {
      if (!r || r.window !== window || (categories.length && !categories.includes(r.category)))
        continue;
      const from = dateOnly(r.begin), to = dateOnly(r.end);
      if (!from || !to || from > to || from < begin || to > end)
        continue;
      const key = [r.scopeKey ?? '', r.source, r.zone, r.id, from, to, r.cutoff].join('|');
      unique.set(key, latest(unique.get(key), r));
    }
  }
  const views: HistoryObservationView[] = [];
  const dates = new Set<string>(), gapDates = new Set<string>(), scopeKeys = new Set<string>();
  let dayEndPending = false;
  for (const r of unique.values()) {
    const date = dateOnly(r.end);
    if (r[metric]) dates.add(date);
    if (r.scopeKey)
      scopeKeys.add(r.scopeKey);
    if (r.dayEndPending)
      dayEndPending = true;
    const band = r[metric];
    if (!band)
      gapDates.add(date);
    views.push({
      id: r.id, date, scopeKey: r.scopeKey ?? '', valueText: bandText(band),
      status: band
        ? [norm(r.gap), r.dayEndPending ? '观测 · 日终待核' : '观测'].filter(Boolean).join(' · ')
        : norm(r.gap) || '该时点无该指标'
    });
  }
  views.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const summary = !views.length
    ? '这段日期没有同口径' + windowLabel + label + '观测。'
    : begin + ' 至 ' + end + ' 共 ' + span + ' 个自然日，已取得 ' + dates.size + ' 天的同口径原始观测' +
      (gapDates.size ? '，' + gapDates.size + ' 天缺采或缺指标' : '') +
      '；数值为各时点原始档位，不作期间累计成交。' +
      (dayEndPending ? '末批未确认，日终待核。' : '');
  return {
    period, metric, groups: [], leading: [], summary, observations: views, mode: 'cloud',
    coverage: {
      scopeKey: scopeKeys.size === 1 ? [...scopeKeys][0] : '', window, days: dates.size, span,
      gapDays: gapDates.size, dayEndPending
    }
  };
}
const STORE = 'observations';
let opening: Promise<IDBDatabase> | undefined;
function openArchive(): Promise<IDBDatabase> {
  if (!opening)
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('selection-workbench-rank-history', 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'key' }).createIndex('end', 'end');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { const db = request.result; db.onversionchange = () => { db.close(); opening = undefined; }; resolve(db); };
    }).catch(error => { opening = undefined; throw error; });
  return opening;
}
type ArchiveChange = {
  key: string;
  previous?: Observation;
};
export async function saveHistory(records: Observation[], reversible = false): Promise<null | (() => Promise<void>)> {
  if (!records.length)
    return null;
  const tag = crypto.randomUUID();
  const changes: ArchiveChange[] = [];
  const db = await openArchive();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
    const merged = new Map<string, Observation>();
    for (const r of records)
      merged.set(r.key, latest(merged.get(r.key), r));
    for (const r of merged.values()) {
      const req = store.get(r.key);
      req.onsuccess = () => {
        if (latest(req.result, r) !== r)
          return; if (reversible)
          changes.push({ key: r.key, previous: req.result }); store.put({ ...r, writeTag: tag });
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('本地历史保存失败'));
  });
  if (!reversible || !changes.length)
    return null;
  return async () => {
    const db = await openArchive();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
      for (const change of changes) {
        const read = store.get(change.key);
        read.onsuccess = () => {
          if (read.result?.writeTag !== tag)
            return; if (change.previous)
            store.put(change.previous);
          else
            store.delete(change.key);
        };
      }
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  };
}
export async function loadHistory(period: Period): Promise<Observation[]> {
  const db = await openArchive();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).index('end').getAll(IDBKeyRange.bound(period.begin, period.end));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
