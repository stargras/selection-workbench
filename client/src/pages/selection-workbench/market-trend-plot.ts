import type { HistoryPoint } from '@shared/history.interface';
import { pointTimestamp, sparkSeries, type HistoryRangeValue, type SparkSlot } from './history-trend-model.ts';

const ONE_DAY = 86_400_000;

export function marketTrendPlot(points: readonly HistoryPoint[], range: HistoryRangeValue, lineAllowed: boolean) {
  const intraday = range.range === 'intraday';
  const timedPoints = intraday ? points.filter((point) => pointTimestamp('', point.at) !== null) : points;
  const series = sparkSeries(timedPoints, range);
  const observed = series.slots.filter((slot) => slot.lo !== null || slot.hi !== null);
  const connect = lineAllowed && (!intraday || new Set(observed.map((slot) => Math.floor(slot.ts / 60_000))).size > 1);
  const runs = (isPresent: (slot: SparkSlot) => boolean) => {
    const groups: SparkSlot[][] = [];
    if (!connect) return groups;
    let current: SparkSlot[] = [];
    const finish = () => {
      if (current.length > 1) groups.push(current);
      current = [];
    };
    for (const slot of series.slots) {
      if (!isPresent(slot)) {
        finish();
        continue;
      }
      const previous = current.at(-1);
      if (previous && !intraday && Date.parse(slot.point.date) - Date.parse(previous.point.date) > ONE_DAY) finish();
      current.push(slot);
    }
    finish();
    return groups;
  };
  const lower = runs((slot) => slot.lo !== null);
  const upper = runs((slot) => slot.hi !== null);
  const ranges = runs((slot) => slot.lo !== null && slot.hi !== null);
  const hasBand = observed.some((slot) => slot.lo !== slot.hi);
  return { series, observed, lower, upper, ranges, hasBand, dateOnly: points.length - timedPoints.length };
}
