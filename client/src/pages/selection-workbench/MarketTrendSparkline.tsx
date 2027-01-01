import type { HistoryMetric, HistoryScope } from '@shared/history.interface';
import { formatPointTitle, type HistoryRangeValue, type SparkSlot } from './history-trend-model';
import type { marketTrendPlot } from './market-trend-plot';

type Props = {
  plot: ReturnType<typeof marketTrendPlot>;
  metric: HistoryMetric;
  unit: string;
  label: string;
  scope: HistoryScope;
  range: HistoryRangeValue;
};

const width = 360;
const height = 84;
const padding = 9;
const shortDate = (date: string) => date.length === 10 ? date.slice(5).replace('-', '/') : date;
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export default function MarketTrendSparkline({ plot, metric, unit, label, scope, range }: Props) {
  const { series, observed, lower, upper, ranges, hasBand } = plot;
  const toX = (slot: SparkSlot) => padding + slot.x * (width - padding * 2);
  const toY = (value: number) => {
    const span = series.yMax - series.yMin;
    return span > 0 ? padding + (1 - (value - series.yMin) / span) * (height - padding * 2) : height / 2;
  };
  function pathOf(slots: SparkSlot[], bound: 'lo' | 'hi', start = 'M') {
    return slots.map((slot, index) => {
      const point = toX(slot) + ',' + toY(slot[bound]!);
      if (!index) return start + point;
      return metric === 'newOnRank' ? 'H' + toX(slot) + 'V' + toY(slot[bound]!) : 'L' + point;
    }).join(' ');
  }
  const intraday = range.range === 'intraday';
  const times = intraday ? [series.slots[0].ts, series.slots[series.slots.length - 1].ts]
    : [range.start, range.end].map((date) => Date.parse(date + 'T00:00:00+08:00'));
  const ticks = [...new Set(times)].filter(Number.isFinite).map((time, index) => {
    const fraction = Math.max(0, Math.min(1, (time - series.from) / (series.to - series.from)));
    const left = (padding + fraction * (width - 2 * padding)) / width * 100;
    const offset = left < 10 ? 0 : left > 90 ? -100 : -50;
    return { label: intraday ? timeFormat.format(time) : shortDate(index === 0 ? range.start : range.end), left, offset };
  });
  return (
    <div className="history-market-plot">
      <svg className="history-market-spark" viewBox={'0 0 ' + width + ' ' + height} preserveAspectRatio="none"
        role="img" aria-label={label + '趋势图 · ' + observed.length + ' 个数值观测'}>
        {[padding, height / 2, height - padding].map((row) => (
          <line key={row} x1={padding} x2={width - padding} y1={row} y2={row} className="history-market-gridline" vectorEffect="non-scaling-stroke" />
        ))}
        {hasBand && ranges.map((run) => (
          <path key={run[0].index} d={pathOf(run, 'lo') + ' ' + pathOf([...run].reverse(), 'hi', 'L') + ' Z'} className="history-market-band" />
        ))}
        {lower.map((run) => <path key={run[0].index} d={pathOf(run, 'lo')} className="history-spark-lower" vectorEffect="non-scaling-stroke" />)}
        {hasBand && upper.map((run) => <path key={run[0].index} d={pathOf(run, 'hi')} className="history-spark-upper" vectorEffect="non-scaling-stroke" />)}
        {series.slots.map((slot) => {
          const { lo, hi } = slot;
          const x = toX(slot);
          const title = formatPointTitle(slot.point, metric, unit, scope);
          if (lo === null && hi === null) {
            return <line key={slot.index} x1={x} x2={x} y1={height - 4} y2={height - 11} className="history-spark-gap" vectorEffect="non-scaling-stroke"><title>{title}</title></line>;
          }
          return (
            <g key={slot.index}>
              <title>{title}</title>
              {lo !== null && hi !== null && lo !== hi && (
                <line x1={x} x2={x} y1={toY(hi)} y2={toY(lo)} className="history-market-range" vectorEffect="non-scaling-stroke" />
              )}
              {lo !== null && <circle cx={x} cy={toY(lo)} r="2.6" className="history-market-point" vectorEffect="non-scaling-stroke" />}
              {hi !== null && hi !== lo && <circle cx={x} cy={toY(hi)} r="2.6" className="history-market-point history-market-point-upper" vectorEffect="non-scaling-stroke" />}
            </g>
          );
        })}
      </svg>
      <div className="history-market-axis" aria-hidden="true">
        {ticks.map(({ label: tickLabel, left, offset }) => (
          <span key={left} style={{ left: left + '%', transform: 'translateX(' + offset + '%)' }}>{tickLabel}</span>
        ))}
      </div>
      <p className="history-legend">
        <span className="history-legend-lower" aria-hidden="true" />{hasBand ? '下界' : '观测值'}
        {hasBand && <><span className="history-legend-upper" aria-hidden="true" />上界</>}
        {series.missing > 0 && <><span className="history-legend-gap" aria-hidden="true" />缺失／断点</>}
      </p>
    </div>
  );
}
