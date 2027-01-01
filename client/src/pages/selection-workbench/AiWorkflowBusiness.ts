// AI 勾选后的真实业务动作：同一不可变快照核对、一次去重合并、一次持久化、原报告链路。
// 不做 DOM、存储或网络副作用；持久化仍由首页的既有 persisted 完成。
import { recommendationBridge } from './recommendation-bridge';
import { entriesForAiPicks, appendAiPoolEntries } from './ai-workflow-actions';
import { getRankProductDisplay } from './rank-product';
import {
  buildReport,
  type Candidate,
  type Conditions,
  type Criterion,
  type Direction,
  type MetricWindow,
  type PoolEntry,
} from './recommendation-model';
import { buildServiceReport } from './service-report/model';
import { serviceReportMarkdown } from './service-report/markdown';
import type { ServiceReport } from './service-report/types';
import type { AiPick } from './ai-selection';

/** 完整字符串商品 ID；缺失时返回空串，绝不借用名称。 */
export function historyProductId(row: Candidate['row']): string {
  const raw = row?.productId;
  const id = typeof raw === 'string' ? raw.trim() : '';
  return /^\d{1,64}$/.test(id) ? id : '';
}

/** 当前窗口所选指标的原文，用于历史卡片对照。 */
export function historyRawText(
  row: Candidate['row'],
  metric: Criterion,
  window: MetricWindow,
): string {
  const display = getRankProductDisplay(row, window);
  if (metric === 'newOnRank') return display.newOnRankText;
  if (metric === 'gmv') return display.gmvText;
  if (metric === 'qty') return display.qtyText;
  if (metric === 'price') return display.priceBandText;
  if (metric === 'rank') return display.rankText;
  if (metric === 'rankChange') return display.rankChangeText;
  if (metric === 'clicks') return display.clicksText;
  return display.videosText;
}

export interface AiActionMeta {
  criterion: Criterion;
  direction: Direction;
  selectedAt: string;
}

/** 业务动作前的真实批次来源：只认 parse/setData 成功后发布的快照。 */
function actionSource(expectedBatchKey: string) {
  const current = recommendationBridge.getSnapshot();
  const items: Candidate[] = current.items;
  return {
    expectedBatchKey,
    currentBatchKey: String(current.dataImportRevision),
    items,
  };
}

/**
 * 由 AI 勾选生成入池条目：核对最新批次、完整 ID、window 与最新禁选证据，
 * 商品行取自不可变 AI 快照，只补人工证据字段。
 */
export function buildAiPoolEntries(
  picks: AiPick[],
  conditions: Conditions,
  expectedBatchKey: string,
  meta: AiActionMeta,
) {
  return entriesForAiPicks(
    picks,
    conditions,
    actionSource(expectedBatchKey),
    meta,
  );
}

/** 单款与批量共用：按完整 ID 去重后一次追加，不覆盖人工备注与选中状态。 */
export function mergeAiPool<T extends { key: string }>(
  existing: T[],
  additions: T[],
): T[] {
  return appendAiPoolEntries(existing, additions);
}

/** 询价草稿前只核对，不发送、不入池。 */
export function validateAiPickAction(
  pick: AiPick,
  conditions: Conditions,
  expectedBatchKey: string,
  meta: AiActionMeta,
): void {
  buildAiPoolEntries([pick], conditions, expectedBatchKey, meta);
}

export interface AiReportBundle {
  generatedAt: string;
  title: string;
  markdown: string;
  entries: PoolEntry[];
  serviceReport: ServiceReport;
}

/** 直接用本次 AI 勾选的不可变条目走原八章报告链路，不读手动细筛结果。 */
export function buildAiSelectionReport(input: {
  picks: AiPick[];
  conditions: Conditions;
  expectedBatchKey: string;
  meta: AiActionMeta;
  datasetName: string;
  datasetMode: string;
  generatedAt: string;
}): AiReportBundle {
  const entries: PoolEntry[] = buildAiPoolEntries(
    input.picks,
    input.conditions,
    input.expectedBatchKey,
    input.meta,
  );
  if (!entries.length) throw new Error('未勾选可入池的 AI 商品。');
  const built = buildReport({
    generatedAt: input.generatedAt,
    conditions: input.conditions,
    entries,
    datasetName: input.datasetName,
    datasetMode: input.datasetMode,
    scopeNote: `AI 入选后勾选 ${entries.length} 款；使用本批采集数据与已核实历史判断。`,
  });
  const serviceReport = buildServiceReport(built, entries, '');
  return {
    generatedAt: input.generatedAt,
    title: `选品报告 · ${serviceReport.header.selectedCount} 款`,
    markdown: serviceReportMarkdown(serviceReport, built),
    entries,
    serviceReport,
  };
}
