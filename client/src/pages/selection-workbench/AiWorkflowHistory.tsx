// AI 工作区的八指标趋势：一次性批量读取本批全部商品 ID 的云端历史，复用既有
// ProductHistoryCard（含跟进与口径提示）与 historyApi 缓存。
// 窗口取自本批真实采集窗口、截至日取自源业务日期，绝不使用手动条件或系统日期。
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { HISTORY_METRIC_UNITS } from '@shared/history.interface';
import type { HistoryObservation } from '@shared/history.interface';
import ProductHistoryCard from './ProductHistoryCard';
import HistoryRangeControls from './HistoryRangeControls';
import { useProductHistory } from './hooks/useProductHistory';
import {
  isHistoryDate,
  shiftHistoryDate,
  type HistoryRangeValue,
} from './history-trend-model';
import {
  RANK_OPTIONS,
  metricValue,
  type Candidate,
  type Criterion,
  type Direction,
  type MetricWindow,
} from './recommendation-model';
import { historyProductId, historyRawText } from './AiWorkflowBusiness';
import type { AiPick } from './ai-selection';
import type { SelectionBatch } from './ai-workflow-adapter';

export interface AiWorkflowTrend {
  criterion: Criterion;
  direction: Direction;
  /** 单款趋势，供 AI 结果卡片渲染；不新增查询，读取本批共享缓存。 */
  renderTrend: (pick: AiPick) => ReactNode;
  /** 详情弹窗复用同一指标与缓存。 */
  renderRowTrend: (row: Candidate['row'], name: string) => ReactNode;
  trendControls: ReactNode;
}

/** 源业务日期为截至日，含当天共七个自然日；日期待核时不读取历史。 */
function businessRange(businessDate: string): HistoryRangeValue {
  const end = isHistoryDate(businessDate) ? businessDate : '';
  return {
    range: 'seven-days',
    start: end ? shiftHistoryDate(end, -6) : '',
    end,
  };
}

export function useAiWorkflowTrend(
  batch: SelectionBatch | null,
  observations: readonly HistoryObservation[],
): AiWorkflowTrend {
  const [criterion, setCriterion] = useState<Criterion>('gmv');
  const [direction, setDirection] = useState<Direction>('desc');
  const [range, setRange] = useState<HistoryRangeValue>(() =>
    businessRange(batch?.context.businessDate ?? ''),
  );
  const businessDate = batch?.context.businessDate ?? '';
  useEffect(() => {
    setRange(businessRange(businessDate));
  }, [businessDate]);

  // Every matched id of the batch is queried in chunks, never card by card.
  const productIds = useMemo(() => {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const item of batch?.items ?? []) {
      const id = historyProductId(item.row);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    return ids;
  }, [batch]);

  const window: MetricWindow | null = batch ? batch.context.window : null;
  const historyState = useProductHistory({
    observations,
    productIds,
    windowKey: window ?? '',
    metric: criterion,
    range: range.range,
    start: range.start,
    end: range.end,
  });

  const renderRowTrend = (
    row: Candidate['row'],
    name: string,
  ): ReactNode => {
    if (!window) return null;
    const productId = historyProductId(row);
    return (
      <ProductHistoryCard
        productId={productId}
        productName={name}
        metric={criterion}
        unit={HISTORY_METRIC_UNITS[criterion]}
        rangeValue={range}
        currentValue={metricValue(row, criterion, window, 'exact', true)}
        currentRawText={historyRawText(row, criterion, window)}
        histories={historyState.historiesByProduct.get(productId) ?? []}
        verifiedSignatures={historyState.verifiedSignatures}
        loading={historyState.isLoading}
        issue={historyState.scopeIssue}
        error={historyState.isError ? historyState.error : ''}
        onRetry={historyState.retry}
        followup={historyState.followups.get(productId) ?? null}
        followupLoading={historyState.followupLoading}
        followupError={historyState.followupError}
        followupSaving={historyState.isSavingFollowup}
        followupSaveError={historyState.saveError}
        followupNotice={
          historyState.savedFollowup &&
          historyState.savedFollowup.productId === productId
            ? `已保存「${historyState.savedFollowup.status}」，记录时间 ${
                historyState.savedFollowup.updatedAt ?? '待核'
              }`
            : ''
        }
        onSaveFollowup={historyState.saveFollowup}
        onRetryFollowup={historyState.followupRetry}
      />
    );
  };

  const status = !batch
    ? '载入本批数据后读取历史'
    : !isHistoryDate(range.end)
      ? '本批业务日期待核 · 暂不读取历史'
      : `已查询 ${historyState.historiesByProduct.size}/${productIds.length} 款 · ${
          historyState.verifiedSignatures.length
            ? '当前口径已核'
            : '当前口径待核'
        }`;

  const trendControls = (
    <>
      <div className="rec-rank-tabs" role="group" aria-label="趋势指标">
        {RANK_OPTIONS.map((option) => (
          <button
            type="button"
            key={option.value}
            aria-pressed={criterion === option.value}
            onClick={() => {
              setCriterion(option.value);
              setDirection(option.value === 'rank' || option.value === 'price' ? 'asc' : 'desc');
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="rec-secondary"
        aria-label="切换AI结果排序方向"
        onClick={() => setDirection(direction === 'desc' ? 'asc' : 'desc')}
      >
        {direction === 'desc' ? '从高到低' : '从低到高'}
      </button>
      <HistoryRangeControls
        value={range}
        onChange={setRange}
        status={status}
        loading={historyState.isFetching}
        error={historyState.isError ? `历史读取失败：${historyState.error}` : ''}
        onRetry={historyState.retry}
      />
    </>
  );

  return {
    criterion,
    direction,
    renderTrend: (pick: AiPick) =>
      renderRowTrend(pick.item.row, String(pick.item.row?.name ?? '')),
    renderRowTrend,
    trendControls,
  };
}
