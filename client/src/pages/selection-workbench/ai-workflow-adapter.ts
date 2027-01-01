/**
 * AI workflow adapter: the real recommendation capability, the full loaded
 * batch, the source window/date, one history review and the carried decisions.
 *
 * The batch key/date/scope are never taken from manual conditions, the system
 * clock or the import time. An unknown source date or scope only skips the
 * history review; it never blocks the recommendation.
 */
import { askSelectionModel } from './ai-adapter';
import { recommendWithAI } from './ai-selection';
import type { Observation, Period } from './ai-history';
import { defaultConditions, formatMetric, metricValue } from './recommendation-model';
import type { Candidate } from './recommendation-model';
import type { WorkflowRunner } from './ai-workflow-controller';
import {
  SELECTION_METRIC_LABELS,
  comparableTrendFacts,
  isSelectionWindow,
  pickForFollowup,
  readTrendReview,
  selectionProductId,
  trySelectionPeriod,
  type SelectionBatchContext,
  type SelectionWorkflowDependencies,
  type TrendRequest,
  type WorkflowSelection,
} from './ai-workflow-model';

export type {
  SelectionBatch,
  SelectionBatchContext,
  SelectionWorkflowDependencies,
  TrendFact,
  TrendRequest,
  TrendReview,
  WorkflowSelection,
} from './ai-workflow-model';
export {
  comparableTrendFacts,
  pickForFollowup,
  readTrendReview,
  selectionBatchFromSnapshot,
  selectionPeriod,
} from './ai-workflow-model';

const REVIEW_RULES = [
  '复核本批入选商品，结合已验证的当前判断和同口径历史事实，输出跟进决策。不要重新挑选商品。',
  '仅引用输入的 evidenceKeys，每条证据只能用于同一商品；缺采、缺指标与覆盖不足必须纳入依据。',
  '窗口内成交区间变档不是新增销量。缺采不等于下榜，排名数字越小越靠前。不能由相交区间推算增长率或利润。',
  '没有有效观测（只有阶段信号或只有缺项）的商品只能继续观察或暂缓；覆盖不足时只写阶段线索，不能宣称持续上涨。',
  'reason 和 nextStep 只用定性文字，不输出数字、百分比、金额、数量或新的评分，量化事实由页面直接显示原始证据。',
  '不能新增商品、指标、利润或评分。每个入选ID恰好一次。',
  '输出 {"products":[{"id":"原字符串商品ID","decision":"优先跟进|继续观察|暂缓",' +
    '"reason":"跟进判断","nextStep":"待验证事项","evidenceKeys":["输入证据键"]}]}。',
].join('\n');

export function createSelectionWorkflowRunner(
  dependencies: SelectionWorkflowDependencies,
): WorkflowRunner<Candidate, SelectionBatchContext, WorkflowSelection> {
  return async (job) => {
    const { context } = job.batch;
    if (!isSelectionWindow(context.window)) {
      throw new Error('本批统计窗口待核，请按单一窗口重新采集。');
    }
    const period: Period | null = trySelectionPeriod(context.businessDate);
    const ask = async (task: string, signal: AbortSignal) => {
      signal.throwIfAborted();
      job.modelCall();
      const result = await (dependencies.ask ?? askSelectionModel)(task, signal);
      signal.throwIfAborted();
      return result;
    };
    // Default conditions only: empty thresholds, the real collected window.
    const conditions = { ...defaultConditions(), window: context.window };
    const result = await recommendWithAI(
      job.query,
      job.batch.items,
      conditions,
      ask,
      job.signal,
      job.progress,
      {
        today: period ? period.end : '',
        previous: job.previous?.conversation,
        ...(dependencies.summarizeHistory
          ? { summarizeHistory: dependencies.summarizeHistory }
          : {}),
        loadHistory: async (requested: Period) => {
          if (!period) throw new Error('本批业务日期待核，暂不读取历史。');
          job.signal.throwIfAborted();
          const records = await dependencies.loadHistory(requested, job.signal, context);
          job.signal.throwIfAborted();
          return records.filter((record: Observation) => record.window === context.window);
        },
      },
    );
    if (result.conditions.window !== context.window) {
      throw new Error('AI 请求了其他统计窗口，请切换采集窗口后重新分析。');
    }
    if (result.picks.some((pick) => pick.window !== context.window)) {
      throw new Error('AI 判断的统计窗口与本批不一致，请重新分析。');
    }
    const output: WorkflowSelection = { ...result, trendReviews: {} };
    if (!result.picks.length) return output;
    if (!period) {
      output.historyNotice = '本批业务日期待核，未做历史复核。';
      return output;
    }
    if (!context.scopeKey.trim()) {
      output.historyNotice = '本批可比口径待核，未做历史复核。';
      return output;
    }
    const ids = result.picks.map((pick) => selectionProductId(pick.item));
    if (ids.some((id) => !id)) {
      output.historyNotice = '入选商品ID待核，未做历史复核。';
      return output;
    }
    const request: TrendRequest = {
      ...period,
      ids,
      window: context.window,
      scopeKey: context.scopeKey,
      signal: job.signal,
    };
    try {
      job.progress('正在复核入选商品的历史表现…');
      const facts = comparableTrendFacts(await dependencies.loadTrendEvidence(request), request);
      job.signal.throwIfAborted();
      const observed = new Set(
        facts
          .filter((fact) => fact.kind === 'observation')
          .map((fact) => fact.id),
      );
      // 整批没有有效同口径观测（只有缺采或阶段信号）：本批已核实判断原样保留，
      // 不追加复核模型调用，也不据缺口降级或升级。
      if (!observed.size) {
        return {
          ...output,
          historyNotice: '无有效历史',
          reviewedIds: [],
          historyGapIds: ids,
        };
      }
      const gapIds = ids.filter((id) => !observed.has(id));
      const task = [
        REVIEW_RULES,
        JSON.stringify({
          request: job.query,
          period,
          window: context.window,
          category: context.category,
          products: result.picks.map((pick) => ({
            id: selectionProductId(pick.item),
            title: String(pick.item.row.name ?? ''),
            decision: pick.decision,
            reason: pick.reason,
            nextStep: pick.nextStep,
            metrics: SELECTION_METRIC_LABELS.map(([metric, label]) => ({
              label,
              value: formatMetric(metricValue(pick.item.row, metric, context.window), metric),
            })),
          })),
          facts,
        }),
      ].join('\n');
      const reviews = readTrendReview(await ask(task, job.signal), result.picks, facts, observed);
      output.trendReviews = reviews;
      output.reviewedIds = ids.filter((id) => observed.has(id));
      output.historyGapIds = gapIds;
      if (gapIds.length) {
        output.historyNotice = '历史复核已完成；无有效历史的商品保留本批判断。';
      } else if (facts.some((fact) => fact.kind === 'gap')) {
        output.historyNotice = '历史复核已完成，缺采或缺指标已标注。';
      }
    } catch (error) {
      job.signal.throwIfAborted();
      // The verified selection stays; the failed review is reported separately.
      output.historyNotice =
        '历史复核未完成；已保留本批判断。' +
        (error instanceof Error ? error.message : '请重试。');
    }
    return output;
  };
}
