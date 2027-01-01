import { lazy, Suspense, useMemo, useState } from 'react';
import { Skeleton } from '@client/src/components/ui/skeleton';
import { Button } from '@client/src/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@client/src/components/ui/select';
import { RefreshCw } from 'lucide-react';
import {
  HISTORY_METRIC_LABELS,
  type HistoryFollowup,
  type HistoryMetric,
  type HistoryScope,
  type ProductHistory,
  type SaveHistoryFollowupRequest,
} from '@shared/history.interface';
import {
  chooseHistoryScope,
  coverageNote,
  describeTierChange,
  formatPointTitle,
  intradayLineNote,
  isScopeComparable,
  scopeOptionLabel,
  scopeText,
  sparkSeries,
  type HistoryRangeValue,
  type SparkSeries,
  type TierChange,
} from './history-trend-model';
import { formatMetric, type MetricValue } from './recommendation-model';
import HistoryFollowupForm from './HistoryFollowupForm';
import MarketTrendSparkline from './MarketTrendSparkline';
import { marketTrendPlot } from './market-trend-plot';

// ECharts stays out of the homepage static chain.
const HistoryChart = lazy(() => import('./HistoryChart'));

export interface ProductHistoryCardProps {
  presentation?: 'market';
  productId: string;
  productName: string;
  metric: HistoryMetric;
  unit: string;
  rangeValue: HistoryRangeValue;
  currentValue: MetricValue | null;
  currentRawText: string;
  /** Every stored scope of this product; exactly one is shown at a time. */
  histories: ProductHistory[];
  /** Signatures of verified current scopes; empty means nothing is comparable. */
  verifiedSignatures: string[];
  loading: boolean;
  /** Non-retryable note, e.g. the batch has no verified comparable scope. */
  issue: string;
  error: string;
  onRetry: () => void;
  followup: HistoryFollowup | null;
  followupLoading: boolean;
  followupError: string;
  followupSaving: boolean;
  followupSaveError: string;
  followupNotice: string;
  onSaveFollowup: (request: SaveHistoryFollowupRequest) => void;
  onRetryFollowup: () => void;
}

const SPARK_WIDTH = 200;
const SPARK_HEIGHT = 48;
const SPARK_PAD = 6;

interface SparklineProps {
  series: SparkSeries;
  metric: HistoryMetric;
  unit: string;
  scope: HistoryScope | null;
  label: string;
  lineAllowed: boolean;
}

function Sparkline({ series, metric, unit, scope, label, lineAllowed }: SparklineProps) {
  const toX = (value: number): number => SPARK_PAD + value * (SPARK_WIDTH - SPARK_PAD * 2);
  const toY = (value: number): number => {
    const span = series.yMax - series.yMin;
    if (!(span > 0)) return SPARK_HEIGHT / 2;
    return SPARK_PAD + (1 - (value - series.yMin) / span) * (SPARK_HEIGHT - SPARK_PAD * 2);
  };
  const buildPaths = (key: 'lo' | 'hi'): string[] => {
    const paths: string[] = [];
    let current = '';
    for (const slot of series.slots) {
      const value = slot[key];
      if (value === null) {
        if (current) paths.push(current);
        current = '';
        continue;
      }
      const px = toX(slot.x).toFixed(2);
      const py = toY(value).toFixed(2);
      current = current ? `${current} L${px},${py}` : `M${px},${py}`;
    }
    if (current) paths.push(current);
    return paths;
  };
  const lowerPaths = lineAllowed ? buildPaths('lo') : [];
  const upperPaths = lineAllowed ? buildPaths('hi') : [];
  return (
    <div className="history-spark-wrap">
      <svg
        className="history-spark"
        viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
        role="img"
        aria-label={`${label}趋势图`}
      >
        {lowerPaths.map((path, index) => (
          <path
            key={`lower-${index}`}
            d={path}
            className="history-spark-lower"
          />
        ))}
        {upperPaths.map((path, index) => (
          <path
            key={`upper-${index}`}
            d={path}
            className="history-spark-upper"
          />
        ))}
        {series.slots.map((slot) => {
          const title = formatPointTitle(slot.point, metric, unit, scope);
          const dot = slot.lo !== null ? slot.lo : slot.hi;
          if (dot === null) {
            return (
              <line
                key={`gap-${slot.index}`}
                x1={toX(slot.x)}
                x2={toX(slot.x)}
                y1={SPARK_HEIGHT - SPARK_PAD}
                y2={SPARK_HEIGHT - SPARK_PAD - 8}
                className="history-spark-gap"
              >
                <title>{title}</title>
              </line>
            );
          }
          return (
            <circle
              key={`dot-${slot.index}`}
              cx={toX(slot.x)}
              cy={toY(dot)}
              r="2.2"
              className="history-spark-dot"
            >
              <title>{title}</title>
            </circle>
          );
        })}
      </svg>
      <p className="history-legend">
        <span className="history-legend-lower" aria-hidden="true" />
        下界
        <span className="history-legend-upper" aria-hidden="true" />
        上界
        <span className="history-legend-gap" aria-hidden="true" />
        缺失/断线
      </p>
      <p className="history-hint">
        {scope ? `口径：${scope.source} · ${scope.windowLabel || scope.windowKey}` : '口径待核'}
        {lineAllowed ? '' : ' · 不可连线'}
      </p>
    </div>
  );
}

function HistorySkeleton() {
  return (
    <div className="history-card-skeleton" aria-hidden="true">
      <Skeleton className="h-3 w-1/3" />
      <Skeleton className="h-3 w-2/3" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-3 w-1/2" />
    </div>
  );
}

/** 服务端解释原文不改，只在显示侧压成短状态，日期与事实保留。 */
const SHORT_EXPLANATIONS: ReadonlyArray<readonly [string, string]> = [
  ['口径待核，已断点', '口径待核 · 已断点'],
  ['部分日期缺该指标或批次待确认，已断点', '指标缺失/批次待核 · 断点'],
  [
    '存在无数字值的事件原文（如首次上榜/持平），不连线、不转 0',
    '原文事件无数值 · 断点',
  ],
  ['今日未完结，仅阶段线索', '今日未完结 · 阶段线索'],
  ['可核时点不足 2 个，暂不连线', '可核时点不足 2 个 · 不可连线'],
  ['仅有日期精度，不绘小时点', '仅日期精度'],
  ['新上榜为 0/1 状态阶梯，未知为断点', '新上榜 0/1 状态 · 断点'],
];

const shortExplanation = (line: string): string => {
  if (line.startsWith('缺采日期：')) {
    const days = line.replace(/^缺采日期：/, '').replace(/（断线，不补零）$/, '');
    return `缺采：${days} · 断点`;
  }
  if (line.startsWith('异口径日期：')) {
    const rest = line.replace(/^异口径日期：/, '');
    const cut = rest.indexOf(' 有其他口径观测');
    const detail = cut >= 0 ? rest.slice(0, cut) : rest;
    return `异口径：${detail}`;
  }
  if (line.startsWith('未见商品：')) {
    return line.replace('（不等于下榜）', '');
  }
  const known = SHORT_EXPLANATIONS.find(([long]) => long === line);
  if (known) return known[1];
  if (line.startsWith('已采 ')) return line.replace('，严格可比', ' · 严格可比');
  return line;
};

/** 日内提示：只保留真实时点数与是否连线。 */
const shortIntradayNote = (note: string): string => {
  if (note.startsWith('本区间没有取到')) return '本区间无快照';
  const minute = note.match(/^日内只有 (\d+) 个明确到分钟的采集时点/);
  if (minute) return `分钟时点 ${minute[1]} 个 · 不可连线`;
  const dateOnly = note.match(/^其中 (\d+) 个观测只有日期/);
  if (dateOnly) return `仅日期 ${dateOnly[1]} 条`;
  return note;
};

export default function ProductHistoryCard({
  presentation,
  productId,
  productName,
  metric,
  unit,
  rangeValue,
  currentValue,
  currentRawText,
  histories,
  verifiedSignatures,
  loading,
  issue,
  error,
  onRetry,
  followup,
  followupLoading,
  followupError,
  followupSaving,
  followupSaveError,
  followupNotice,
  onSaveFollowup,
  onRetryFollowup,
}: ProductHistoryCardProps) {
  const label = HISTORY_METRIC_LABELS[metric];
  // The chart chunk and the full table only mount once the operator opens it.
  const [detailOpen, setDetailOpen] = useState(false);
  // The operator's picked scope always wins; a metric/range switch never hints
  // it away and never silently falls back to another scope's curve.
  const [pickedScopeKey, setPickedScopeKey] = useState('');
  const selected = chooseHistoryScope(histories, verifiedSignatures, pickedScopeKey);
  const comparable = isScopeComparable(selected?.scope ?? null, verifiedSignatures);
  const points = selected ? selected.points : [];
  const series = useMemo(
    () =>
      sparkSeries(points, {
        start: rangeValue.start,
        end: rangeValue.end,
        range: rangeValue.range,
      }),
    // `points` is owned by the (immutable) query result for this key.
    [points, rangeValue.start, rangeValue.end, rangeValue.range],
  );
  const earliest = series.slots.length ? series.slots[0].point : null;
  // 其他口径当日的真实观测只作说明，不并入本口径曲线。
  const otherScopeNote = useMemo(
    () =>
      selected?.explanations.find((line) => line.startsWith('异口径日期')) ?? '',
    [selected],
  );
  const tier: TierChange =
    comparable && selected
      ? describeTierChange({
          metric,
          label,
          unit,
          current: currentValue,
          currentRaw: currentRawText,
          earliest,
        })
      : {
          text: selected
            ? '口径与当前待核 · 不可直接比较，仅展示历史观测'
            : '缺少可比口径 · 档位待核',
          tone: 'unknown',
        };
  const intradayNote = intradayLineNote(points, rangeValue.range);
  const orderedPoints = series.slots.map((slot) => slot.point);
  const compact = presentation === 'market';
  const plot = useMemo(() => compact && selected ? marketTrendPlot(selected.points, rangeValue, selected.lineAllowed) : null, [compact, selected, rangeValue]);
  const observedCount = plot?.observed.length ?? 0;
  const hasLine = !!(plot?.lower.length || plot?.upper.length);
  const contextNotes = (
    <>
      {!comparable && <p className="history-flag" role="status">口径与当前待核 · 不可直接比较</p>}
      <p className={`history-tier history-tier-${tier.tone}`}>{tier.text}</p>
      {otherScopeNote && <p className="history-hint" role="status">{shortExplanation(otherScopeNote)}</p>}
    </>
  );

  return (
    <section className={compact ? "history-trend history-card history-card-market" : "history-trend history-card"} aria-label={`${productName} 历史趋势`}>
      <div className="history-card-head">
        <span className="history-card-metric">
          <b>{label}</b>
          <span className="history-unit">{unit || '状态'}</span>
        </span>
        <span className="history-current">
          当前 {formatMetric(currentValue, metric)}
        </span>
      </div>

      {!productId && (
        <p className="history-range-issue" role="status">
          商品 ID 缺失 · 无法查询历史
        </p>
      )}

      {productId && issue && (!compact || !selected) && <p className="history-hint">{issue}</p>}

      {productId && loading && !selected && <HistorySkeleton />}

      {productId && error && (
        <div className="history-range-issue" role="alert">
          <span>{error}</span>
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>
            <RefreshCw aria-hidden="true" />
            重试
          </Button>
        </div>
      )}

      {productId && histories.length > 1 && (
        <div className="history-scope-picker">
          <label htmlFor={`history-scope-${productId}`}>
            历史口径 · {histories.length} 条
          </label>
          <Select
            value={selected ? selected.scopeKey : ''}
            onValueChange={setPickedScopeKey}
          >
            <SelectTrigger
              id={`history-scope-${productId}`}
              size="sm"
              aria-label="历史口径"
              className="history-scope-trigger"
            >
              <SelectValue placeholder="选择历史口径" />
            </SelectTrigger>
            <SelectContent>
              {histories.map((entry) => (
                <SelectItem key={entry.scopeKey} value={entry.scopeKey}>
                  {scopeOptionLabel(entry.scope)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {compact && productId && !selected && !loading && !error && !issue && <p className="history-market-no-data">本范围暂无历史观测</p>}

      {productId && selected && (
        <>
          {compact && plot ? (
            <>
              <p className="history-market-coverage">
                <strong>{observedCount ? observedCount + ' 个数值观测' : '暂无数值观测'}</strong>
                {observedCount > 0 && !hasLine && <span>不连线</span>}
                {!comparable && <span>与当前口径不可比</span>}
                {otherScopeNote && <span>有异口径记录</span>}
              </p>
              {observedCount ? (
                <MarketTrendSparkline plot={plot} metric={metric} unit={unit} scope={selected.scope} label={label} range={rangeValue} />
              ) : (
                <p className="history-market-no-data">{plot.dateOnly ? '仅有日期记录，不绘制日内趋势' : '本范围无可绘制的数值，查看历史了解原因'}</p>
              )}
            </>
          ) : (
            <>
              <p className="history-hint">历史口径：{scopeText(selected.scope)}</p>
              {contextNotes}
              <Sparkline
                series={series}
                metric={metric}
                unit={unit}
                scope={selected.scope}
                label={label}
                lineAllowed={selected.lineAllowed}
              />
              {intradayNote && (
                <p className="history-hint">{shortIntradayNote(intradayNote)}</p>
              )}
            </>
          )}
          <details
            className="history-details"
            onToggle={(event) => setDetailOpen(event.currentTarget.open)}
          >
            <summary>
              {compact ? '完整历史与跟进' : `完整历史 · ${points.length} 个观测 · ${rangeValue.start} 至 ${rangeValue.end}`}
            </summary>
            {detailOpen && (
            <div className="history-detail-body">
              {compact && <div className="history-market-detail-note">{contextNotes}{issue && <p className="history-hint">{issue}</p>}{intradayNote && <p className="history-hint">{shortIntradayNote(intradayNote)}</p>}</div>}
              <p className="history-hint">
                口径：{scopeText(selected.scope)}
              </p>
              <p className="history-hint">
                覆盖：{coverageNote(selected.signal)}
                {selected.lineAllowed ? '' : ' · 不可连线'}
              </p>
              {selected.explanations.length > 0 && (
                <ul className="history-explanations">
                  {selected.explanations.map((line) => (
                    <li key={line}>{shortExplanation(line)}</li>
                  ))}
                </ul>
              )}
              <Suspense
                fallback={<Skeleton className="h-[320px] w-full" />}
              >
                <HistoryChart
                  points={points}
                  metric={metric}
                  label={label}
                  unit={unit}
                  scope={selected.scope}
                  range={rangeValue.range}
                  start={rangeValue.start}
                  end={rangeValue.end}
                  lineAllowed={selected.lineAllowed}
                  explanations={selected.explanations.map(shortExplanation)}
                />
              </Suspense>
              <div className="history-table-scroll">
                <table className="history-points">
                  <caption>全部观测</caption>
                  <thead>
                    <tr>
                      <th scope="col">业务日期</th>
                      <th scope="col">采集时点</th>
                      <th scope="col">下界</th>
                      <th scope="col">上界</th>
                      <th scope="col">原文</th>
                      <th scope="col">来源批次</th>
                      <th scope="col">日终</th>
                      <th scope="col">缺失原因</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderedPoints.map((point) => (
                      <tr key={`${point.date}-${point.at ?? ''}-${point.batchId ?? ''}-${point.snapshotId ?? ''}`}>
                        <td>{point.date}</td>
                        <td>{point.at || '仅日期'}</td>
                        <td>
                          {typeof point.value?.lo === 'number'
                            ? point.value.lo
                            : '—'}
                        </td>
                        <td>
                          {typeof point.value?.hi === 'number'
                            ? point.value.hi
                            : '—'}
                        </td>
                        <td className="history-raw">
                          {point.value?.raw || '—'}
                        </td>
                        <td>{point.batchId || '未提供'}</td>
                        <td>{point.dayEndPending ? '末批待核' : '已核'}</td>
                        <td>{point.missingReason || '—'}</td>
                      </tr>
                    ))}
                    {!orderedPoints.length && (
                      <tr>
                        <td colSpan={8}>
                          本区间无真实快照 · 未见不等于下榜
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <section className="history-signal" aria-label="变化信号">
                <h4>变化线索</h4>
                <p>
                  <b>{label}</b>：{selected.signal.direction || '方向待核'} ·{' '}
                  {selected.signal.stageClue || '阶段线索待核'}
                </p>
                <ul>
                  <li>成交金额交叉证据：{selected.signal.amountEvidence || '未提供'}</li>
                  <li>排名交叉证据：{selected.signal.rankEvidence || '未提供'}</li>
                  <li>视频供给线索：{selected.signal.videoEvidence || '未提供'}</li>
                </ul>
                <p>建议动作（阶段线索）：{selected.signal.suggestedAction}</p>
              </section>
              <HistoryFollowupForm
                productId={productId}
                productName={productName}
                followup={followup}
                loading={followupLoading}
                error={followupError}
                saving={followupSaving}
                saveError={followupSaveError}
                notice={followupNotice}
                onSave={onSaveFollowup}
                onRetry={onRetryFollowup}
              />
            </div>
            )}
          </details>
        </>
      )}
    </section>
  );
}
