import { AlertTriangle, Database, RefreshCw } from 'lucide-react';
import { Button } from '@client/src/components/ui/button';
import type { DataHealth } from './data-health-model';

export interface DataHealthBarProps {
  health: DataHealth;
  windowLabel: string;
  hasData: boolean;
  onOpenData: () => void;
}

const missingText = (value: number): string =>
  value === 0 ? '0（本批无缺失）' : `${value} 款缺失`;

function periodText(health: DataHealth): string {
  if (!health.periods.length) return '窗口日期待核';
  return health.periods
    .map(
      (period) =>
        `${period.label} ${period.begin || '起始待核'} — ${period.end || '截止待核'}${
          period.valid ? '' : '（待核）'
        }`,
    )
    .join('；');
}

function staleText(health: DataHealth): string {
  if (health.stale === true) return '窗口可能已过期';
  if (health.stale === false) return '窗口已覆盖业务日';
  return '过期待核';
}

export default function DataHealthBar({
  health,
  windowLabel,
  hasData,
  onOpenData,
}: DataHealthBarProps) {
  return (
    <section
      className="rec-health"
      data-stale={health.stale === null ? 'unknown' : String(health.stale)}
      aria-labelledby="rec-health-title"
    >
      <div className="rec-health-head">
        <h2 id="rec-health-title">
          <Database aria-hidden="true" />
          数据健康与口径
        </h2>
        <div className="rec-health-head-actions">
          <span className="rec-health-flag">{staleText(health)}</span>
          {hasData && (
            <Button
              type="button"
              size="sm"
              className="rec-secondary"
              onClick={onOpenData}
            >
              <RefreshCw aria-hidden="true" />
              更新数据
            </Button>
          )}
        </div>
      </div>
      {!hasData ? (
        <div className="rec-health-empty">
          <Button
            type="button"
            size="sm"
            className="rec-primary"
            onClick={onOpenData}
          >
            连接或导入数据
          </Button>
        </div>
      ) : (
        <>
          <dl className="rec-health-grid">
            <div>
              <dt>数据来源</dt>
              <dd>
                {health.sources.length ? health.sources.join('、') : '待核'}
              </dd>
            </div>
            <div>
              <dt>店铺</dt>
              <dd>
                {health.shops.length
                  ? health.shops.length > 3
                    ? `${health.shops.slice(0, 3).join('、')} 等 ${health.shops.length} 家`
                    : health.shops.join('、')
                  : '待核'}
              </dd>
            </div>
            <div>
              <dt>批次完成时间</dt>
              <dd>
                {health.batchTime || '待核'}
              </dd>
            </div>
            <div>
              <dt>窗口起止（{windowLabel}）</dt>
              <dd>{periodText(health)}</dd>
            </div>
            <div>
              <dt>条数口径</dt>
              <dd>
                原始物理行 {health.rawCount ?? '待核'} · 有效解析{' '}
                {health.validCount} · 本窗口可用 {health.windowValidCount}
                {health.missingWindowCount > 0
                  ? ` · 窗口无指标 ${health.missingWindowCount}`
                  : ''}
              </dd>
            </div>
            <div>
              <dt>采集完整性</dt>
              <dd>{health.completeness}</dd>
            </div>
            <div className="rec-health-metrics">
              <dt>指标缺失（{windowLabel}）</dt>
              <dd>
                <span>GMV {missingText(health.missingMetrics.gmv)}</span>
                <span>销量 {missingText(health.missingMetrics.qty)}</span>
                <span>点击量 {missingText(health.missingMetrics.clicks)}</span>
                <span>带货视频 {missingText(health.missingMetrics.videos)}</span>
              </dd>
            </div>
            <div>
              <dt>批次</dt>
              <dd>
                {health.datasetName || '批次名待核'} ·{' '}
                {health.mode || '数据模式待核'}
              </dd>
            </div>
          </dl>
          {health.warnings.length > 0 && (
            <ul className="rec-health-warnings">
              {health.warnings.map((warning) => (
                <li key={warning}>
                  <AlertTriangle aria-hidden="true" />
                  {warning}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
