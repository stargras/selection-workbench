import { RefreshCw } from 'lucide-react';
import { Button } from '@client/src/components/ui/button';
import { Skeleton } from '@client/src/components/ui/skeleton';
import type { HistoryBatch } from '@shared/history.interface';
import { historyError } from './history-api';
import {
  useConfirmHistoryDay,
  useHistoryBatches,
  useHistoryConfiguration,
} from './hooks/useHistoryArchive';
import './history-archive.css';

export interface HistoryBatchPanelProps {
  onArchived?: () => void;
}

const precisionText = (value: HistoryBatch['timePrecision']): string =>
  value === 'minute'
    ? '采集时点精确到时分'
    : value === 'date'
      ? '仅业务日期（采集时分待核）'
      : '采集时点未知';

const dayEndText = (value: HistoryBatch['dayEndStatus']): string =>
  value === 'confirmed'
    ? '已确认当日代表批次'
    : value === 'not-representative'
      ? '非当日代表批次'
      : '日终待核';

const archiveText = (value: HistoryBatch['archiveStatus']): string =>
  value === 'complete'
    ? '已入库'
    : value === 'failed'
      ? '归档失败'
      : '待入库';

const timeText = (value: string | null): string => {
  if (!value) return '未提供';
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 16).replace('T', ' ');
  }
  return trimmed;
};

function BatchRow({
  batch,
  onConfirm,
  confirming,
}: {
  batch: HistoryBatch;
  onConfirm: (batchId: string) => void;
  confirming: boolean;
}) {
  const scope = batch.scope;
  return (
    <li className="history-batch">
      <div className="history-batch-head">
        <strong>{batch.businessDate || '业务日期待核'}</strong>
        <span className="history-chip" data-tone={batch.dayEndStatus}>
          {dayEndText(batch.dayEndStatus)}
        </span>
        <span className="history-chip" data-tone={batch.archiveStatus}>
          {archiveText(batch.archiveStatus)}
        </span>
      </div>
      <dl className="history-facts">
        <div>
          <dt>采集时点</dt>
          <dd>
            {timeText(batch.collectedAt)} · {precisionText(batch.timePrecision)}
          </dd>
        </div>
        <div>
          <dt>接收 / 入库</dt>
          <dd>
            接收 {timeText(batch.receivedAt)} · 入库 {timeText(batch.storedAt)}
          </dd>
        </div>
        <div>
          <dt>条数</dt>
          <dd>
            原始 {batch.rawCount} · 有效 {batch.validCount}
          </dd>
        </div>
        <div>
          <dt>口径</dt>
          <dd>
            {scope?.source || '来源待核'} · {scope?.windowLabel || '窗口待核'} ·{' '}
            {scope?.category || '类目待核'} · {scope?.boardScope || '榜单范围待核'}{' '}
            · {scope?.definition || '统计定义待核'} ·{' '}
            {scope?.verification === 'verified' ? '口径已核实' : '口径待核'}
          </dd>
        </div>
        <div>
          <dt>完整性</dt>
          <dd>{batch.completeness || '待核'}</dd>
        </div>
        <div>
          <dt>文件</dt>
          <dd>
            {batch.fileName || '未提供'} · 指纹{' '}
            {batch.fingerprint ? batch.fingerprint.slice(0, 12) : '待核'}
          </dd>
        </div>
      </dl>
      <div className="history-batch-actions">
        <Button
          type="button"
          size="sm"
          className="history-secondary"
          disabled={confirming || batch.dayEndStatus === 'confirmed'}
          onClick={() => onConfirm(batch.batchId)}
          aria-label={`将 ${batch.businessDate || '该批次'} 的批次 ${batch.batchId} 设为当日代表批次`}
        >
          {batch.dayEndStatus === 'confirmed' ? '已是代表批次' : '设为当日代表批次'}
        </Button>
        <span className="history-note">
          批次 ID {batch.batchId}
          {batch.version ? ` · 版本 ${batch.version}` : ''}
        </span>
      </div>
      {batch.archiveStatus === 'failed' && (
        <p className="history-record-error">归档未完成 · 可补导重试</p>
      )}
      {batch.notes ? <p className="history-note">{batch.notes}</p> : null}
    </li>
  );
}

export default function HistoryBatchPanel({
  onArchived,
}: HistoryBatchPanelProps) {
  const configuration = useHistoryConfiguration();
  const batches = useHistoryBatches();
  const confirm = useConfirmHistoryDay();

  const items: HistoryBatch[] = batches.data
    ? batches.data.pages.flatMap((page) => page.items)
    : [];

  return (
    <section
      className="history-panel history-batch-panel"
      aria-labelledby="history-batch-title"
    >
      <div className="history-panel-head">
        <h2 id="history-batch-title">本机历史批次与配置</h2>
        <Button
          type="button"
          size="sm"
          className="history-ghost"
          aria-label="刷新本机历史配置与批次列表"
          onClick={() => {
            void configuration.refetch();
            void batches.refetch();
          }}
          disabled={configuration.isFetching || batches.isFetching}
        >
          <RefreshCw aria-hidden="true" />
          刷新
        </Button>
      </div>

      <h3>配置状态</h3>
      {configuration.isLoading ? (
        <div className="history-archiving">
          <Skeleton className="history-skeleton-line" />
          <Skeleton className="history-skeleton-line history-short" />
        </div>
      ) : configuration.isError ? (
        <div className="history-status" data-tone="error" role="alert">
          <p>读取本机配置失败：{historyError(configuration.error)}</p>
          <Button
            type="button"
            size="sm"
            className="history-secondary"
            onClick={() => {
              void configuration.refetch();
            }}
          >
            重试
          </Button>
        </div>
      ) : configuration.data ? (
        <dl className="history-facts">
          <div>
            <dt>数据源</dt>
            <dd>
              {configuration.data.baseName || '名称待核'} · 时区{' '}
              {configuration.data.timeZone || '待核'} · 架构版本{' '}
              {configuration.data.schemaVersion || '待核'}
            </dd>
          </div>
          <div>
            <dt>四表权限</dt>
            <dd>
              {configuration.data.tables.length
                ? configuration.data.tables
                    .map(
                      (table) =>
                        `${table.name}（${table.readable ? '可读' : '不可读'}/${
                          table.writeable ? '可写' : '不可写'
                        }）`,
                    )
                    .join('、')
                : '未返回表配置'}
            </dd>
          </div>
        </dl>
      ) : null}

      <h3>批次列表</h3>

      {batches.isLoading ? (
        <ul className="history-batch-list">
          {[0, 1, 2].map((row) => (
            <li key={row} className="history-batch">
              <Skeleton className="history-skeleton-line" />
              <Skeleton className="history-skeleton-line history-short" />
            </li>
          ))}
        </ul>
      ) : batches.isError ? (
        <div className="history-status" data-tone="error" role="alert">
          <p>读取批次失败：{historyError(batches.error)}</p>
          <Button
            type="button"
            size="sm"
            className="history-secondary"
            onClick={() => {
              void batches.refetch();
            }}
          >
            重试
          </Button>
        </div>
      ) : !items.length ? (
        <p className="history-note">暂无历史批次</p>
      ) : (
        <>
          <ul className="history-batch-list">
            {items.map((batch) => (
              <BatchRow
                key={batch.recordId || batch.batchId}
                batch={batch}
                confirming={confirm.isPending}
                onConfirm={(batchId) =>
                  confirm.mutate(batchId, {
                    onSuccess: () => onArchived?.(),
                  })
                }
              />
            ))}
          </ul>
          <div className="history-actions">
            <span className="history-note">
              已加载 {items.length} 个批次
              {batches.hasNextPage ? ' · 尚有更多' : ''}
            </span>
            {batches.hasNextPage && (
              <Button
                type="button"
                size="sm"
                className="history-secondary"
                disabled={batches.isFetchingNextPage}
                onClick={() => {
                  void batches.fetchNextPage();
                }}
              >
                {batches.isFetchingNextPage ? '正在加载…' : '加载更多批次'}
              </Button>
            )}
          </div>
          {confirm.isError && (
            <p className="history-record-error" role="alert">
              确认当日代表批次失败：{historyError(confirm.error)}
            </p>
          )}
          {confirm.isSuccess && (
            <p className="history-note" role="status">
              已设为当日代表批次
            </p>
          )}
        </>
      )}
    </section>
  );
}
