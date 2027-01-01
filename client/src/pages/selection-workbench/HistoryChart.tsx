// Full trend chart. Loaded through `lazy()` from the card so ECharts never
// enters the homepage's static import chain.
import { useMemo } from 'react';
import ReactECharts from 'echarts-for-react';
import type { EChartsOption, LineSeriesOption } from 'echarts';
import type { TopLevelFormatterParams } from 'echarts/types/dist/shared';
import type {
  HistoryMetric,
  HistoryPoint,
  HistoryRange,
  HistoryScope,
} from '@shared/history.interface';
import {
  escapeHistoryHtml,
  formatHistoryBand,
  historyTimeLabel,
  sparkSeries,
  valueBand,
  type SparkSlot,
} from './history-trend-model';

export interface HistoryChartProps {
  points: HistoryPoint[];
  metric: HistoryMetric;
  label: string;
  unit: string;
  scope: HistoryScope | null;
  range: HistoryRange;
  start: string;
  end: string;
  /** Server verdict: never draw a line the server refused to allow. */
  lineAllowed: boolean;
  explanations: string[];
}

const LOWER_COLOR = '#3370eb';
const UPPER_COLOR = '#1bcebf';

export default function HistoryChart({
  points,
  metric,
  label,
  unit,
  scope,
  range,
  start,
  end,
  lineAllowed,
  explanations,
}: HistoryChartProps) {
  const spark = useMemo(
    () => sparkSeries(points, { start, end, range }),
    [points, start, end, range],
  );
  const option = useMemo<EChartsOption>(() => {
    const stampIndex = new Map<number, SparkSlot>();
    for (const slot of spark.slots) stampIndex.set(slot.ts, slot);
    const lower: Array<[number, number | null]> = spark.slots.map((slot) => [
      slot.ts,
      slot.lo,
    ]);
    const upper: Array<[number, number | null]> = spark.slots.map((slot) => [
      slot.ts,
      slot.hi,
    ]);
    const lowerSeries: LineSeriesOption = {
      name: '下界',
      type: 'line',
      data: lower,
      connectNulls: false,
      showSymbol: true,
      symbol: 'circle',
      symbolSize: 6,
      lineStyle: { width: 2, color: LOWER_COLOR },
      itemStyle: { color: LOWER_COLOR },
    };
    const upperSeries: LineSeriesOption = {
      name: '上界',
      type: 'line',
      data: upper,
      connectNulls: false,
      showSymbol: true,
      symbol: 'circle',
      symbolSize: 6,
      lineStyle: { width: 2, type: 'dashed', color: UPPER_COLOR },
      itemStyle: { color: UPPER_COLOR },
    };
    return {
      tooltip: {
        trigger: 'axis',
        formatter: (params: TopLevelFormatterParams) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0]?.value;
          const ts = Array.isArray(first) ? Number(first[0]) : NaN;
          const slot = stampIndex.get(ts);
          if (!slot) return '';
          const band = valueBand(slot.point.value ?? null);
          const lines = [
            escapeHistoryHtml(
              `${slot.point.date}${slot.point.at ? ` ${slot.point.at}` : ''}`,
            ),
            escapeHistoryHtml(
              `${label}：${formatHistoryBand(band, metric, unit)}`,
            ),
          ];
          if (band.raw) lines.push(escapeHistoryHtml(`原始区间：${band.raw}`));
          lines.push(
            escapeHistoryHtml(`来源批次：${slot.point.batchId || '未提供'}`),
          );
          lines.push(
            escapeHistoryHtml(
              `口径：${scope ? `${scope.source} · ${scope.windowLabel || scope.windowKey} · ${scope.definition}` : '口径待核'}`,
            ),
          );
          lines.push(
            escapeHistoryHtml(slot.point.dayEndPending ? '日终：末批待核' : '日终：已核'),
          );
          if (slot.point.missingReason) {
            lines.push(
              escapeHistoryHtml(`缺失原因：${slot.point.missingReason}`),
            );
          }
          return lines.join('<br/>');
        },
      },
      legend: { bottom: 0, type: 'scroll', data: ['下界', '上界'] },
      grid: { left: 8, right: 16, top: 24, bottom: 44, containLabel: true },
      xAxis: {
        type: 'time',
        min: spark.from,
        max: spark.to,
        axisLabel: {
          formatter: (value: number) =>
            historyTimeLabel(value, range === 'intraday'),
        },
      },
      yAxis: { type: 'value', name: unit || '', scale: true },
      series: [lowerSeries, upperSeries],
    };
  }, [spark, label, metric, unit, scope, range]);

  if (!lineAllowed) {
    return (
      <div className="history-chart-blocked" role="status">
        <p>当前口径不可连线</p>
        {explanations.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    );
  }
  if (!spark.hasValue) {
    return (
      <div className="history-chart-blocked" role="status">
        <p>暂无指标数据</p>
        {explanations.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    );
  }
  return (
    <ReactECharts
      option={option}
      theme="ud"
      notMerge
      lazyUpdate
      className="history-chart-canvas"
    />
  );
}
