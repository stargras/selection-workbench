import { HISTORY_METRICS, type HistoryMetric, type HistoryScope, type HistorySnapshot, type HistoryValue } from '../../shared/history.interface';
import { buildProductHistory, scopeKeyOf, sevenDayDates } from '../modules/selection-history/history-model';

export function exampleHistory() {
  const end='2026-12-07',dates=sevenDayDates(end);
  const scope:HistoryScope={source:'虚构样例',windowKey:'week',windowLabel:'近七日',windowBegin:dates[0],windowEnd:end,
    category:'家居 / 收纳',boardScope:'教学榜单',definition:'滚动七日',currency:'CNY',timeZone:'Asia/Shanghai',verification:'verified'};
  const metrics=Object.fromEntries(HISTORY_METRICS.map(key=>[key,key==='gmv'?{lo:100,hi:200,raw:'100–200'}:{lo:null,hi:null,raw:''}])) as Record<HistoryMetric,HistoryValue>;
  const scopeKey=scopeKeyOf(scope);
  const sample:HistorySnapshot={snapshotId:'sample-one',batchId:'sample-batch',productId:'810001',name:'虚构收纳盒',shopName:'',
    businessDate:end,collectedAt:null,timePrecision:'date',scopeKey,scope,metrics,rawFields:{}};
  return buildProductHistory({productId:sample.productId,scope,scopeKey,metric:'gmv',range:'seven-days',
    dates,collectedDates:[end],snapshots:[sample],confirmedBatchIds:new Set(),today:end});
}
export function singleObservation() {
  const history=exampleHistory();
  return {synthetic:true,points:history.points.map(point=>({date:point.date,value:point.value.raw||null})),lineAllowed:history.lineAllowed};
}
