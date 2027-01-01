import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@client/src/components/ui/button';
import { Skeleton } from '@client/src/components/ui/skeleton';
import type { RecommendationSnapshot } from './recommendation-bridge';
import { historyError } from './history-api';
import { inspectHistoryData } from './history-input-model';
import { WINDOW_LABELS } from './collector/collector-types';
import { useHistoryArchive } from './hooks/useHistoryArchive';
import HistoryImportPanel from './HistoryImportPanel';
import HistoryBatchPanel from './HistoryBatchPanel';
import './history-archive.css';

export interface HistoryArchivePanelProps {
  snapshot: RecommendationSnapshot;
  onArchived?: () => void;
}

type ArchiveStatus =
  | 'idle'
  | 'archiving'
  | 'success'
  | 'failed'
  | 'skipped'
  | 'unavailable';

interface ArchiveState {
  status: ArchiveStatus;
  revision: number;
  message: string;
  added: number;
  duplicate: number;
}

const INITIAL_STATE: ArchiveState = {
  status: 'idle',
  revision: -1,
  message: '',
  added: 0,
  duplicate: 0,
};

const precisionText = (values: readonly string[]): string => {
  if (values.includes('minute')) return '精确到时分';
  if (values.includes('date')) return '仅业务日期（采集时分待核）';
  return '未知（没有真实采集时点）';
};

export default function HistoryArchivePanel({
  snapshot,
  onArchived,
}: HistoryArchivePanelProps) {
  const { mutate, isPending } = useHistoryArchive();
  const [state, setState] = useState<ArchiveState>(INITIAL_STATE);
  const attemptedRevision = useRef<number>(-1);
  const attemptCounter = useRef(0);
  const archivedData = useRef<unknown>(null);
  const onArchivedRef = useRef(onArchived);

  useEffect(() => {
    onArchivedRef.current = onArchived;
  }, [onArchived]);

  const hasData = !!snapshot.data;
  const revision = snapshot.dataImportRevision;

  const summary = useMemo(() => {
    if (!snapshot.data) return null;
    const inspection = inspectHistoryData(snapshot.data);
    const precision =
      inspection.observations.length > 0
        ? [...new Set(inspection.observations.map((item) => item.timePrecision))]
        : [];
    return { inspection, precision };
  }, [snapshot.data]);

  const startArchive = useCallback(
    (targetRevision: number, data: unknown) => {
      const inspection = inspectHistoryData(data);
      if (inspection.evidence === 'synthetic') {
        setState({
          status: 'skipped',
          revision: targetRevision,
          message: inspection.evidenceReason,
          added: 0,
          duplicate: 0,
        });
        return;
      }
      if (!inspection.observations.length) {
        setState({
          status: 'unavailable',
          revision: targetRevision,
          message: '无真实统计窗口 · 未写入历史',
          added: 0,
          duplicate: 0,
        });
        return;
      }
      attemptCounter.current += 1;
      const attempt = attemptCounter.current;
      setState({
        status: 'archiving',
        revision: targetRevision,
        message: '正在归档本批快照…',
        added: 0,
        duplicate: 0,
      });
      mutate(
        { data, provenance: 'current' },
        {
          onSuccess: (outcome) => {
            // A stale in-flight result must not overwrite a newer batch state.
            if (attempt !== attemptCounter.current) return;
            setState({
              status: 'success',
              revision: targetRevision,
              message: `已归档 ${outcome.response.batchIds.length} 个批次`,
              added: outcome.response.addedSnapshots,
              duplicate: outcome.response.duplicateSnapshots,
            });
            onArchivedRef.current?.();
          },
          onError: (error: unknown) => {
            if (attempt !== attemptCounter.current) return;
            setState({
              status: 'failed',
              revision: targetRevision,
              message: historyError(error),
              added: 0,
              duplicate: 0,
            });
          },
        },
      );
    },
    [mutate],
  );

  useEffect(() => {
    if (!hasData) return;
    if (
      attemptedRevision.current === revision &&
      archivedData.current === snapshot.data
    ) {
      return;
    }
    attemptedRevision.current = revision;
    archivedData.current = snapshot.data;
    startArchive(revision, snapshot.data);
  }, [hasData, revision, snapshot.data, startArchive]);

  const retry = (): void => {
    if (archivedData.current === null || archivedData.current === undefined) {
      return;
    }
    startArchive(state.revision, archivedData.current);
  };

  const archiveDetails = (
    <section
      className="history-panel history-archive-panel"
      aria-labelledby="history-archive-title"
    >
      <div className="history-panel-head">
        <h2 id="history-archive-title">当前批次归档</h2>
      </div>

      {!hasData || !summary ? (
        <p className="history-note">尚未载入当前数据</p>
      ) : (
        <>
          <dl className="history-facts">
            <div>
              <dt>批次</dt>
              <dd>{summary.inspection.datasetName || '批次名待核'}</dd>
            </div>
            <div>
              <dt>商品 / 窗口观测</dt>
              <dd>
                {summary.inspection.productCount} 款 ·{' '}
                {summary.inspection.observations.length} 条
              </dd>
            </div>
            <div>
              <dt>统计窗口</dt>
              <dd>
                {summary.inspection.windowKeys.length
                  ? summary.inspection.windowKeys
                      .map((window) => WINDOW_LABELS[window])
                      .join('、')
                  : '无真实窗口 · 不可归档'}
              </dd>
            </div>
            <div>
              <dt>业务日期</dt>
              <dd>
                {summary.inspection.businessDates.length
                  ? summary.inspection.businessDates.join('、')
                  : '待核'}
              </dd>
            </div>
            <div>
              <dt>采集时点精度</dt>
              <dd>{precisionText(summary.precision)}</dd>
            </div>
          </dl>

          {state.status === 'archiving' && (
            <div className="history-archiving" aria-live="polite">
              <Skeleton className="history-skeleton-line" />
              <Skeleton className="history-skeleton-line history-short" />
            </div>
          )}

          {state.status === 'idle' && (
            <p className="history-note">待归档</p>
          )}

          {state.status === 'success' && (
            <>
              <p className="history-status" data-tone="ok" role="status">
                {state.message} · 新增 {state.added} 条 · 重复{' '}
                {state.duplicate} 条已去重
              </p>
              {summary.inspection.observations.some(({ scope }) =>
                (scope.windowKey === 'week' || scope.windowKey === 'month') && scope.verification === 'verified'
              ) && <Button type="button" size="sm" className="history-secondary" onClick={retry} disabled={isPending}>
                用当前批次原始数据重新核验归档
              </Button>}
            </>
          )}

          {state.status === 'skipped' && (
            <p className="history-status" data-tone="warn" role="status">
              {state.message} · 未写入历史
            </p>
          )}

          {state.status === 'unavailable' && (
            <p className="history-status" data-tone="warn" role="status">
              {state.message}
            </p>
          )}

          {state.status === 'failed' && (
            <div className="history-status" data-tone="error" role="alert">
              <p>归档未成功：{state.message}</p>
              <Button
                type="button"
                size="sm"
                className="history-secondary"
                onClick={retry}
                disabled={isPending}
              >
                <RefreshCw aria-hidden="true" />
                重试归档
              </Button>
            </div>
          )}

        </>
      )}
      <details>
        <summary>历史 CSV 补导</summary>
        <HistoryImportPanel onArchived={onArchived} />
      </details>
      <details>
        <summary>历史批次与配置</summary>
        <HistoryBatchPanel onArchived={onArchived} />
      </details>
    </section>
  );

  return (
    <details className="history-archive-access">
      <summary>
        历史数据管理
        <span className="history-archive-warning" role="status">
          {state.status === 'failed' ? ' · 归档失败' : ''}
        </span>
      </summary>
      {archiveDetails}
    </details>
  );
}
