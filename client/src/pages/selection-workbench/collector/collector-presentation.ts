import { Engine } from '../engine.ts';
import { COLLECTOR_MAX_PAGE, isCollectorWindow, type CategoryItem, type CollectorMetadata, type CollectorWindow } from './collector-types.ts';

export interface CollectionSource {
  source: 'compass';
  categoryKey: string;
  categoryLabel: string;
  windows: CollectorWindow[];
  date: string;
  finishedAt: string;
  scopeNote: string;
  // 真实采集元数据白名单（不含凭据、端点或任意响应字段）；旧适配器可省略。
  metadata?: CollectionMetadataScope;
}

export interface CollectionReportScope {
  windowKey: string;
  categoryName: string;
  begin: string;
  end: string;
  window: { begin: string; end: string };
  truncated: boolean | null;
  fullRankCovered: boolean | null;
  stopReason: string;
  startPage: number | null;
}

export interface CollectionMetadataScope {
  shopName: string;
  complete: boolean | null;
  bounded: boolean | null;
  warnings: string[];
  reports: CollectionReportScope[];
  date: string;
  finishedAt: string;
}

const isScopeRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const scopeRecord = (value: unknown): Record<string, unknown> | null =>
  isScopeRecord(value) ? value : null;
const scopeText = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';
const scopeBool = (value: unknown): boolean | null =>
  typeof value === 'boolean' ? value : null;
const scopePage = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1
    ? value
    : null;

function projectCollectionReport(value: unknown): CollectionReportScope | null {
  const report = scopeRecord(value);
  if (!report) return null;
  const window = scopeRecord(report.window);
  const windowKey = [report.windowKey, report.window].find(
    (candidate): candidate is CollectorWindow => typeof candidate === 'string' && isCollectorWindow(candidate),
  );
  return {
    // 真实采集器报告用 window（字符串窗口键），旧投影用 windowKey；两者只读其一。
    windowKey: windowKey ?? '',
    categoryName: scopeText(report.categoryName, 120),
    begin: scopeText(report.begin, 40),
    end: scopeText(report.end, 40),
    window: {
      begin: scopeText(window?.begin, 40),
      end: scopeText(window?.end, 40),
    },
    truncated: scopeBool(report.truncated),
    fullRankCovered: scopeBool(report.fullRankCovered),
    stopReason: scopeText(report.stopReason, 60),
    startPage: scopePage(report.startPage),
  };
}

/** 逐字段白名单投影：不带凭据、端点、请求头或 unknown spread。 */
export function projectCollectionMetadata(
  value: unknown,
): CollectionMetadataScope {
  const source = scopeRecord(value);
  const warnings = Array.isArray(source?.warnings) ? source.warnings : [];
  const reports = Array.isArray(source?.reports) ? source.reports : [];
  return {
    shopName: scopeText(source?.shopName, 120),
    complete: scopeBool(source?.complete),
    bounded: scopeBool(source?.bounded),
    warnings: warnings
      .filter((item): item is string => typeof item === 'string' && !!item.trim())
      .slice(0, 20)
      .map((item) => item.trim().slice(0, 240)),
    reports: reports
      .map(projectCollectionReport)
      .filter((item): item is CollectionReportScope => item !== null)
      .slice(0, 20),
    date: scopeText(source?.date, 40),
    finishedAt: scopeText(source?.finishedAt, 40),
  };
}

export interface CategoryGroup { key: string; label: string; count: number }

function validCategories(items: readonly CategoryItem[]): CategoryItem[] {
  const seen = new Set<string>();
  return items.filter(item => {
    if (!item || typeof item.key !== 'string' || !item.key.trim() || typeof item.label !== 'string' || !item.label.trim() || seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
}

function groupKey(item: CategoryItem): string {
  return typeof item.industryId === 'string' && item.industryId ? item.industryId : item.key.split('/')[0];
}

function rootLabel(item: CategoryItem): string {
  return typeof item.name === 'string' && item.name.trim() ? item.name : item.label.replace(/\s+\/\s+全部$/, '');
}

export function categoryGroups(items: readonly CategoryItem[]): CategoryGroup[] {
  const valid = validCategories(items), groups = new Map<string, CategoryGroup>();
  for (const item of valid) {
    const key = groupKey(item);
    if (!groups.has(key)) {
      const root = valid.find(candidate => candidate.key === key);
      groups.set(key, { key, label: root ? rootLabel(root) : `类目组 ${key}`, count: 0 });
    }
    groups.get(key)!.count++;
  }
  return [...groups.values()];
}

/** Identity and hierarchy come from platform keys/path; '/' may be part of a name. */
export function categoryChoices(items: readonly CategoryItem[], group: string, query: string, previous = '') {
  const valid = validCategories(items), search = query.trim().toLocaleLowerCase();
  const roots = new Map(valid.filter(item => item.key === groupKey(item)).map(item => [item.key, rootLabel(item)]));
  const choices = !group && !search ? [] : valid
    .filter(item => (!group || groupKey(item) === group) && (!search || item.label.toLocaleLowerCase().includes(search)))
    .map(item => {
      const root = roots.get(groupKey(item));
      const parts = Array.isArray(item.path) && item.path.every(value => typeof value === 'string') ? item.path as string[] : null;
      const label = root && item.key === groupKey(item) ? `${root} › 全部`
        : root && parts?.length ? [root, ...parts].join(' › ') : item.label;
      return { key: item.key, label, groupKey: groupKey(item) };
    });
  return { choices, selected: choices.some(item => item.key === previous) ? previous : '' };
}

/** The old service contract also accepts maxPages and always starts at the first result. */
export function automaticCollectionRange() { return { maxPages: COLLECTOR_MAX_PAGE }; }

export function collectionScopeNote(metadata: CollectorMetadata | null | undefined): string {
  if (metadata?.complete !== true) return '采集未完成 · 覆盖待核';
  const reports = Array.isArray(metadata.reports) ? metadata.reports : [];
  const full = metadata.bounded !== true && reports.length > 0 && reports.every(report => report && typeof report === 'object' && report.truncated !== true &&
    (report.fullRankCovered === true || (report.stopReason === 'rank_exhausted' && report.startPage === 1)));
  if (full) return '所选类目与窗口 · 可返回榜单已采完';
  if (reports.some(report => report?.stopReason === 'duplicate_or_empty')) return '重复或空结果 · 采集停止 · 覆盖待核';
  if (metadata.bounded === true || reports.some(report => report?.truncated || report?.stopReason === 'range_end')) return '已达采集上限 · 榜单未完整覆盖';
  return '采集完成 · 完整覆盖待核';
}

/** Only fill genuinely missing category cells with the explicitly selected platform path. */
export function fillMissingCollectionCategory(csv: string, categoryLabel: string): string {
  if (!categoryLabel.trim()) return csv;
  const [header, ...rows] = Engine.csvRows(csv);
  if (!header?.length || !rows.length) return csv;
  const aliases = ['产品所属类目', '所属类目', '商品类目', '一级类目', '类目', '所属类别', '类别', 'category'];
  const index = aliases.map(alias => header.findIndex(value => Engine.norm(value).replace(/\s/g, '').toLowerCase() === alias)).find(value => value >= 0) ?? -1;
  if (index >= 0 && rows.every(row => String(row[index] ?? '').trim())) return csv;
  const output = [index < 0 ? [...header, '产品所属类目'] : header, ...rows.map(row => {
    if (index < 0) return [...row, categoryLabel];
    const next = [...row];
    if (!String(next[index] ?? '').trim()) next[index] = categoryLabel;
    return next;
  })];
  return '\uFEFF' + output.map(row => row.map(value => {
    const text = String(value ?? '');
    return '"' + (/^[=+\-@\t\r]/.test(text) ? "'" + text : text).replace(/"/g, '""') + '"';
  }).join(',')).join('\r\n') + '\r\n';
}
