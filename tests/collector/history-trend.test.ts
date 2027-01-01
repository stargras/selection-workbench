import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORY_METRICS,
  HISTORY_METRIC_UNITS,
} from '../../shared/history.interface.ts';
import type {
  HistoryMetric,
  HistoryObservation,
  HistoryPoint,
  HistoryScope,
  HistorySignal,
  ProductHistory,
} from '../../shared/history.interface.ts';
import {
  chooseHistoryScope,
  chunkHistoryIds,
  coverageNote,
  defaultHistoryRange,
  describeTierChange,
  escapeHistoryHtml,
  formatHistoryBand,
  formatHistoryValue,
  hasRealObservations,
  historyDayCount,
  historyDomain,
  historyRangeIssues,
  historyTimeLabel,
  intradayLineNote,
  isHistoryDate,
  isScopeComparable,
  normalizeHistoryRange,
  pointTimestamp,
  scopeOptionLabel,
  scopeSignature,
  shiftHistoryDate,
  sparkSeries,
  uniqueHistoryScopes,
  valueBand,
  verifiedScopeSignatures,
} from '../../client/src/pages/selection-workbench/history-trend-model.ts';
import { marketTrendPlot } from '../../client/src/pages/selection-workbench/market-trend-plot.ts';

// 定向夹具：只用于纯函数测试，不进入业务 Base。
const SHANGHAI_NOON = new Date('2026-12-14T04:00:00Z');

const scope: HistoryScope = {
  source: '抖音电商罗盘',
  windowKey: 'realtime',
  windowLabel: '今日实时',
  windowBegin: '2026-12-08',
  windowEnd: '2026-12-08',
  category: '智能家居 / 家装建材',
  boardScope: '罗盘短视频商品榜',
  definition: '短视频每日累计',
  currency: 'CNY',
  timeZone: 'Asia/Shanghai',
  verification: 'pending',
};

function point(
  date: string,
  lo: number | null,
  hi: number | null,
  at: string | null = null,
): HistoryPoint {
  return {
    date,
    at,
    snapshotId: `s-${date}-${at ?? 'date'}`,
    batchId: `b-${date}`,
    value: {
      lo,
      hi,
      raw: lo === null && hi === null ? '' : `${lo}–${hi}`,
    },
    missingReason: lo === null && hi === null ? '该批未见此商品' : '',
    dayEndPending: at === null,
  };
}

/** 真正没有观测的点：没有快照、没有原文，只有缺采原因。 */
function emptyPoint(date: string): HistoryPoint {
  return {
    date,
    at: null,
    snapshotId: null,
    batchId: null,
    value: { lo: null, hi: null, raw: '' },
    missingReason: '该日无采集',
    dayEndPending: true,
  };
}

const emptyValue = { lo: null, hi: null, raw: '' };

function emptyMetrics(): HistoryObservation['metrics'] {
  return {
    newOnRank: { ...emptyValue },
    gmv: { ...emptyValue },
    qty: { ...emptyValue },
    price: { ...emptyValue },
    rank: { ...emptyValue },
    rankChange: { ...emptyValue },
    clicks: { ...emptyValue },
    videos: { ...emptyValue },
  };
}

const signal: HistorySignal = {
  signalId: 'sig-1',
  productId: '3855268638424695028',
  metric: 'gmv',
  start: '2026-12-08',
  end: '2026-12-14',
  startSnapshotId: null,
  endSnapshotId: null,
  scopeKey: scopeSignature(scope),
  collectedDays: 5,
  comparableDays: 4,
  coverage: '7 个自然日中 5 天已采',
  direction: '档位上移',
  stageClue: '阶段线索：连续两次上移',
  amountEvidence: '成交金额区间上移',
  rankEvidence: '排名由 9 升至 6',
  videoEvidence: '带货视频 3–4 条',
  suggestedAction: '优先复看',
  version: 'v1',
  evidence: {},
};

test('默认近7日含截止日，按中国时区取自然日', () => {
  const value = defaultHistoryRange(SHANGHAI_NOON);
  assert.equal(value.range, 'seven-days');
  assert.equal(value.end, '2026-12-14');
  assert.equal(value.start, '2026-12-08');
  assert.equal(historyDayCount(value), 7);

  // UTC 20:00 已经是上海次日，截止日期跟随上海日历，不跟 UTC。
  const evening = defaultHistoryRange(new Date('2026-12-14T20:00:00Z'));
  assert.equal(evening.end, '2026-12-15');
  assert.equal(evening.start, '2026-12-09');
});

test('日内只取当天，自选日期保留起止，近7日始终 7 天', () => {
  assert.deepEqual(
    normalizeHistoryRange({ range: 'intraday', start: '2026-12-01', end: '2026-12-14' }, SHANGHAI_NOON),
    { range: 'intraday', start: '2026-12-14', end: '2026-12-14' },
  );
  assert.deepEqual(
    normalizeHistoryRange({ range: 'seven-days', start: '2026-12-01', end: '2026-12-10' }, SHANGHAI_NOON),
    { range: 'seven-days', start: '2026-12-04', end: '2026-12-10' },
  );
  assert.deepEqual(
    normalizeHistoryRange({ range: 'custom', start: '2026-12-08', end: '2026-12-12' }, SHANGHAI_NOON),
    { range: 'custom', start: '2026-12-08', end: '2026-12-12' },
  );
});

test('自选起止校验：顺序、未来日期与非法格式都明确报错', () => {
  assert.deepEqual(
    historyRangeIssues({ range: 'custom', start: '2026-12-08', end: '2026-12-14' }, SHANGHAI_NOON),
    [],
  );
  const reversed = historyRangeIssues(
    { range: 'custom', start: '2026-12-14', end: '2026-12-08' },
    SHANGHAI_NOON,
  );
  assert.ok(reversed.some((issue) => issue.includes('起始日期不能晚于截止日期')));
  const future = historyRangeIssues(
    { range: 'seven-days', start: '2026-12-09', end: '2026-12-15' },
    SHANGHAI_NOON,
  );
  assert.ok(future.some((issue) => issue.includes('不能晚于中国时区今天')));
  const broken = historyRangeIssues(
    { range: 'custom', start: '2026-13-01', end: '2026-12-14' },
    SHANGHAI_NOON,
  );
  assert.ok(broken.length > 0);
});

test('日期工具不吞非法值，跨月位移正确', () => {
  assert.equal(shiftHistoryDate('2026-12-14', -6), '2026-12-08');
  assert.equal(shiftHistoryDate('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftHistoryDate('2026-02-30', 1), '');
  assert.equal(isHistoryDate('2026-12-08'), true);
  assert.equal(isHistoryDate('2026-12-8'), false);
});

test('全部匹配商品按 ID 分批查询，去重且保留 19 位字符串', () => {
  const ids: string[] = [];
  for (let index = 0; index < 250; index += 1) {
    ids.push(`38552686384246${String(index).padStart(5, '0')}`);
  }
  const chunks = chunkHistoryIds(ids, 100);
  assert.deepEqual(chunks.map((chunk) => chunk.length), [100, 100, 50]);
  assert.equal(chunks.flat().length, 250);
  assert.equal(typeof chunks[0][0], 'string');

  const dup = chunkHistoryIds([' 3855268638424695028 ', '3855268638424695028', '', '3855268638424695029']);
  assert.deepEqual(dup, [['3855268638424695028', '3855268638424695029']]);
});

test('口径签名与服务端 scopeKey 字段顺序一致，并按窗口筛选去重', () => {
  const parsed = JSON.parse(scopeSignature(scope)) as string[];
  assert.deepEqual(parsed, [
    '抖音电商罗盘',
    '短视频每日累计',
    'realtime',
    '智能家居 / 家装建材',
    '罗盘短视频商品榜',
    'CNY',
    'Asia/Shanghai',
  ]);
  const otherWindow: HistoryScope = {
    ...scope,
    windowKey: 'week',
    windowLabel: '近7天',
    definition: '近7天成交',
  };
  const observations: HistoryObservation[] = [
    { productId: 'p1', name: '商品一', shopName: '店一', businessDate: '2026-12-08', collectedAt: null, timePrecision: 'date', scope, metrics: emptyMetrics(), rawFields: {} },
    { productId: 'p2', name: '商品二', shopName: '店二', businessDate: '2026-12-09', collectedAt: null, timePrecision: 'date', scope, metrics: emptyMetrics(), rawFields: {} },
    { productId: 'p3', name: '商品三', shopName: '店三', businessDate: '2026-12-09', collectedAt: null, timePrecision: 'date', scope: otherWindow, metrics: emptyMetrics(), rawFields: {} },
  ];
  const realtime = uniqueHistoryScopes(observations, 'realtime');
  assert.equal(realtime.length, 1);
  assert.equal(realtime[0].windowKey, 'realtime');
  assert.equal(uniqueHistoryScopes(observations, 'week').length, 1);
  assert.equal(uniqueHistoryScopes([], 'realtime').length, 0);
});

test('真实时点：仅日期落在上海零点，分钟值按上海墙钟解析', () => {
  const dateOnly = pointTimestamp('2026-12-08', null);
  assert.equal(dateOnly, Date.parse('2026-12-08T00:00:00+08:00'));

  const noon = pointTimestamp('2026-12-08', '2026-12-08 12:00');
  assert.equal(noon, Date.parse('2026-12-08T12:00:00+08:00'));

  const zoned = pointTimestamp('2026-12-08', '2026-12-08T04:00:00Z');
  assert.equal(zoned, Date.parse('2026-12-08T04:00:00Z'));

  assert.equal(pointTimestamp('bad-date', null), null);
  assert.match(historyTimeLabel(Date.parse('2026-12-08T04:00:00Z'), true), /12:00/);
});

test('日内两个真实时点可画线，仅日期不生成小时曲线', () => {
  assert.equal(
    intradayLineNote(
      [point('2026-12-08', 10, 12, '2026-12-08 09:30'), point('2026-12-08', 12, 14, '2026-12-08 15:10')],
      'intraday',
    ),
    '',
  );
  const single = intradayLineNote([point('2026-12-08', 10, 12, '2026-12-08 09:30')], 'intraday');
  assert.ok(single.includes('不足以连线'));
  const dateOnly = intradayLineNote([point('2026-12-08', 10, 12), point('2026-12-08', 12, 14)], 'intraday');
  assert.ok(dateOnly.includes('不足以连线'));
  assert.ok(dateOnly.includes('不生成小时曲线'));
  assert.equal(intradayLineNote([point('2026-12-08', 10, 12)], 'seven-days'), '');
  assert.ok(intradayLineNote([], 'intraday').includes('不等于下榜'));
});

test('迷你图按真实时点排布，缺失处保持断线且不补零', () => {
  const points = [
    point('2026-12-08', 10, 12),
    point('2026-12-10', null, null),
    point('2026-12-14', 30, 40, '2026-12-14 18:00'),
  ];
  const series = sparkSeries(points, {
    start: '2026-12-08',
    end: '2026-12-14',
    range: 'seven-days',
  });
  assert.equal(series.slots.length, 3);
  assert.equal(series.missing, 1);
  assert.equal(series.yMin, 10);
  assert.equal(series.yMax, 40);
  assert.ok(series.slots[0].x < series.slots[1].x);
  assert.ok(series.slots[1].x < series.slots[2].x);
  assert.equal(series.slots[1].lo, null);
  assert.equal(series.slots[1].hi, null);
  // 12/10 与 12/14 的间隔大于 12/8 与 12/10，x 也必须是真实时间比例。
  const firstGap = series.slots[1].x - series.slots[0].x;
  const secondGap = series.slots[2].x - series.slots[1].x;
  assert.ok(secondGap > firstGap);
});

test('日内领域用真实时点跨度，不把两个时点压成同一位置', () => {
  const stamps = [
    Date.parse('2026-12-08T09:30:00+08:00'),
    Date.parse('2026-12-08T15:10:00+08:00'),
  ];
  const domain = historyDomain(stamps, {
    start: '2026-12-08',
    end: '2026-12-08',
    range: 'intraday',
  });
  assert.equal(domain.from, stamps[0]);
  assert.equal(domain.to, stamps[1]);
  const single = historyDomain([stamps[0]], {
    start: '2026-12-08',
    end: '2026-12-08',
    range: 'intraday',
  });
  assert.ok(single.to > single.from);
});

test('8 个排行指标各自使用对应单位与方向，不互串', () => {
  assert.equal(HISTORY_METRICS.length, 8);
  const band = { lo: 10, hi: 20, has: true, raw: '10–20' };
  for (const metric of HISTORY_METRICS) {
    const text = formatHistoryBand(band, metric, HISTORY_METRIC_UNITS[metric]);
    assert.equal(typeof text, 'string');
    assert.ok(text.length > 0);
    if (metric !== 'newOnRank') {
      assert.ok(text.includes(HISTORY_METRIC_UNITS[metric]), `${metric} 单位必需`);
    }
  }
  assert.equal(formatHistoryValue({ lo: 1, hi: 1, raw: '新上榜' }, 'newOnRank', '状态'), '明确新上榜');
  assert.equal(formatHistoryValue({ lo: null, hi: null, raw: '' }, 'gmv', '元'), '未提供');
  assert.equal(valueBand(null).has, false);
});

test('排名数字更小更靠前，方向判断与 GMV 相反', () => {
  const rankUp = describeTierChange({
    metric: 'rank',
    label: '榜单排名',
    unit: '名',
    current: { lo: 3, hi: 3 },
    currentRaw: '3',
    earliest: point('2026-12-08', 9, 9),
  });
  assert.equal(rankUp.tone, 'up');
  assert.ok(rankUp.text.includes('数字更小'));

  const rankDown = describeTierChange({
    metric: 'rank',
    label: '榜单排名',
    unit: '名',
    current: { lo: 12, hi: 12 },
    currentRaw: '12',
    earliest: point('2026-12-08', 3, 3),
  });
  assert.equal(rankDown.tone, 'down');
  assert.ok(rankDown.text.includes('数字更大'));

  const gmvUp = describeTierChange({
    metric: 'gmv',
    label: 'GMV',
    unit: '元',
    current: { lo: 30, hi: 40 },
    currentRaw: '30–40',
    earliest: point('2026-12-08', 10, 12),
  });
  assert.equal(gmvUp.tone, 'up');
});

test('区间重叠保守说明，不生成增长率', () => {
  const overlap = describeTierChange({
    metric: 'qty',
    label: '销量',
    unit: '件',
    current: { lo: 10, hi: 14 },
    currentRaw: '10–14',
    earliest: point('2026-12-08', 11, 15),
  });
  assert.equal(overlap.tone, 'overlap');
  assert.ok(overlap.text.includes('区间重叠'));
  assert.ok(!overlap.text.includes('%'));
});

test('新上榜是显式阶梯，排名变化非数字原文只作事件', () => {
  const stepUp = describeTierChange({
    metric: 'newOnRank',
    label: '新上榜标记',
    unit: '状态',
    current: { lo: 1, hi: 1 },
    currentRaw: '新上榜',
    earliest: point('2026-12-08', 0, 0),
  });
  assert.equal(stepUp.tone, 'up');
  assert.ok(stepUp.text.includes('阶梯'));

  const stepSame = describeTierChange({
    metric: 'newOnRank',
    label: '新上榜标记',
    unit: '状态',
    current: { lo: 0, hi: 0 },
    currentRaw: '非新上榜',
    earliest: point('2026-12-08', 0, 0),
  });
  assert.equal(stepSame.tone, 'flat');

  const event = describeTierChange({
    metric: 'rankChange',
    label: '排名变化原值',
    unit: '名',
    current: { lo: 0, hi: 0 },
    currentRaw: '持平',
    earliest: point('2026-12-08', 0, 0),
  });
  assert.equal(event.tone, 'flat');
  assert.ok(event.text.includes('持平'));
  assert.ok(event.text.includes('原文'));
});

test('当前或起点缺指标时待核，不按 0 计算', () => {
  const noCurrent = describeTierChange({
    metric: 'clicks',
    label: '商品点击量',
    unit: '次',
    current: null,
    currentRaw: '',
    earliest: point('2026-12-08', 10, 12),
  });
  assert.equal(noCurrent.tone, 'unknown');
  assert.ok(noCurrent.text.includes('不按 0'));

  const noStart = describeTierChange({
    metric: 'videos',
    label: '带货视频数',
    unit: '条',
    current: { lo: 2, hi: 3 },
    currentRaw: '2–3',
    earliest: point('2026-12-08', null, null),
  });
  assert.equal(noStart.tone, 'unknown');
  assert.ok(noStart.text.includes('未见此商品'));
});

test('覆盖数原样展示，HTML 原文转义', () => {
  const text = coverageNote(signal);
  assert.ok(text.includes('已采 5 天'));
  assert.ok(text.includes('严格可比 4 天'));
  assert.ok(text.includes('7 个自然日中 5 天已采'));
  assert.equal(coverageNote(null), '覆盖情况待核');
  assert.equal(escapeHistoryHtml('<b>"x"</b>'), '&lt;b&gt;&quot;x&quot;&lt;/b&gt;');
});

test('metric 名称到单位映射逐项存在，避免卡片显示错误单位', () => {
  const metrics: HistoryMetric[] = [
    'newOnRank',
    'gmv',
    'qty',
    'price',
    'rank',
    'rankChange',
    'clicks',
    'videos',
  ];
  for (const metric of metrics) {
    assert.ok(HISTORY_METRICS.includes(metric));
    assert.equal(typeof HISTORY_METRIC_UNITS[metric], 'string');
  }
});

const PRODUCT_ID = '3855268638424695028';

function storedHistory(
  scopeValue: HistoryScope,
  scopeKey: string,
  pointList: HistoryPoint[],
): ProductHistory {
  return {
    productId: PRODUCT_ID,
    scopeKey,
    scope: scopeValue,
    points: pointList,
    signal,
    lineAllowed: true,
    explanations: [],
  };
}

test('已核口径才可比，pending 不会因为签名相同而被当成已核', () => {
  const pendingScope: HistoryScope = { ...scope, category: '', verification: 'pending' };
  const verifiedScope: HistoryScope = { ...scope, verification: 'verified' };
  assert.deepEqual(verifiedScopeSignatures([pendingScope]), []);
  assert.deepEqual(verifiedScopeSignatures([pendingScope, verifiedScope]), [
    scopeSignature(verifiedScope),
  ]);
  assert.equal(isScopeComparable(pendingScope, [scopeSignature(pendingScope)]), false);
  assert.equal(isScopeComparable(verifiedScope, [scopeSignature(verifiedScope)]), true);
  assert.equal(isScopeComparable(verifiedScope, []), false);
  assert.equal(isScopeComparable(null, [scopeSignature(verifiedScope)]), false);
});

test('多条已存口径逐条查看，不偷取首条 pending，也不合并', () => {
  const pendingScope: HistoryScope = {
    ...scope,
    category: '',
    definition: '',
    verification: 'pending',
  };
  const verifiedScope: HistoryScope = { ...scope, verification: 'verified' };
  const pendingKey = scopeSignature(pendingScope);
  const verifiedKey = scopeSignature(verifiedScope);
  const emptyScope: HistoryScope = {
    ...scope,
    category: '',
    boardScope: '',
    definition: '',
    verification: 'pending',
  };
  const emptyKey = scopeSignature(emptyScope);
  const emptyOnly = storedHistory(emptyScope, emptyKey, [
    emptyPoint('2026-12-08'),
    emptyPoint('2026-12-09'),
  ]);
  const entries = [
    emptyOnly,
    storedHistory(pendingScope, pendingKey, [point('2026-12-08', 10, 12)]),
    storedHistory(verifiedScope, verifiedKey, [point('2026-12-09', 20, 22)]),
  ];

  // 当前口径全 pending：默认跳过没有任何观测的空口径，仍有观测的那条只可看不可比
  const fallback = chooseHistoryScope(entries, [], '');
  assert.equal(fallback?.scopeKey, pendingKey);
  assert.equal(isScopeComparable(fallback?.scope ?? null, []), false);

  // 只有空口径时才退回首条，不伪造观测
  assert.equal(hasRealObservations(emptyOnly), false);
  assert.equal(chooseHistoryScope([emptyOnly], [], '')?.scopeKey, emptyKey);

  // 当前有已核口径：默认选可比那条，而不是首条 pending 空类目
  const verifiedPick = chooseHistoryScope(
    entries,
    verifiedScopeSignatures([verifiedScope]),
    '',
  );
  assert.equal(verifiedPick?.scopeKey, verifiedKey);
  assert.equal(isScopeComparable(verifiedPick?.scope ?? null, [verifiedKey]), true);

  // 运营已选的口径优先且不被覆盖
  const kept = chooseHistoryScope(
    entries,
    verifiedScopeSignatures([verifiedScope]),
    pendingKey,
  );
  assert.equal(kept?.scopeKey, pendingKey);

  // 不合并：三条口径、三张曲线各自独立
  assert.equal(entries.length, 3);
  assert.notEqual(entries[0].scopeKey, entries[1].scopeKey);
  assert.notEqual(entries[1].scopeKey, entries[2].scopeKey);
  assert.equal(entries[0].points.length, 2);
  assert.equal(entries[1].points.length, 1);
  assert.equal(entries[2].points.length, 1);
  assert.equal(chooseHistoryScope([], [], ''), null);
});

test('观测包含缺客单价与原文事件快照，只有空笛卡尔口径不算观测', () => {
  const emptyScope: HistoryScope = {
    ...scope,
    category: '',
    definition: '',
    verification: 'pending',
  };
  const observedScope: HistoryScope = { ...scope, verification: 'pending' };
  const observedKey = scopeSignature(observedScope);
  const emptyKey = scopeSignature(emptyScope);
  // 真实快照但客单价缺失、以及只有原文事件的快照，都算该商品的真实观测
  const priceMissing: HistoryPoint = {
    ...emptyPoint('2026-12-09'),
    snapshotId: 's-price-missing',
    batchId: 'b-price-missing',
    missingReason: '该批次无此指标',
  };
  const rawEvent: HistoryPoint = {
    ...emptyPoint('2026-12-10'),
    snapshotId: null,
    batchId: null,
    value: { lo: null, hi: null, raw: '首次上榜' },
    missingReason: '仅有原文「首次上榜」，无数字值，断点',
  };
  const observed = storedHistory(observedScope, observedKey, [priceMissing, rawEvent]);
  const emptyCartesian = storedHistory(emptyScope, emptyKey, [
    emptyPoint('2026-12-09'),
    emptyPoint('2026-12-10'),
  ]);
  assert.equal(hasRealObservations(observed), true);
  assert.equal(hasRealObservations(emptyCartesian), false);
  assert.equal(hasRealObservations(null), false);
  const picked = chooseHistoryScope([emptyCartesian, observed], [], '');
  assert.equal(picked?.scopeKey, observedKey);
  // 不能因为空口径在首项就默认选它
  assert.notEqual(picked?.scopeKey, emptyKey);
});

test('口径选项标签完整展示来源/窗口/类目/定义与校验状态', () => {
  const pendingScope: HistoryScope = { ...scope, category: '', definition: '', verification: 'pending' };
  const pendingLabel = scopeOptionLabel(pendingScope);
  assert.ok(pendingLabel.includes('抖音电商罗盘'));
  assert.ok(pendingLabel.includes('今日实时'));
  assert.ok(pendingLabel.includes('类目未提供'));
  assert.ok(pendingLabel.includes('定义未提供'));
  assert.ok(pendingLabel.includes('待核口径'));
  const verifiedLabel = scopeOptionLabel({ ...scope, verification: 'verified' });
  assert.ok(verifiedLabel.includes('智能家居 / 家装建材'));
  assert.ok(verifiedLabel.includes('已核口径'));
  assert.ok(!verifiedLabel.includes('待核口径'));
});

test('大盘趋势图区间带只连续描绘真实上下界，不跨缺失或跳日', () => {
  const range = { start: '2026-12-08', end: '2026-12-14', range: 'seven-days' as const };
  const input = [
    point('2026-12-08', 10, 12), point('2026-12-09', 0, 14),
    point('2026-12-10', null, null), point('2026-12-11', 20, 28),
    point('2026-12-13', 30, 40), point('2026-12-14', 40, 40),
  ];
  const plot = marketTrendPlot(input, range, true);
  assert.equal(plot.observed.length, 5);
  assert.equal(plot.series.missing, 1);
  assert.equal(plot.hasBand, true);
  assert.equal(plot.observed[1].lo, 0);
  assert.deepEqual(plot.ranges.map((run) => run.map((slot) => slot.point.date)), [
    ['2026-12-08', '2026-12-09'], ['2026-12-13', '2026-12-14'],
  ]);
  assert.equal(marketTrendPlot(input, range, false).lower.length, 0);
  const single = marketTrendPlot(input.slice(0, 1), range, true);
  assert.equal(single.observed[0].lo, 10);
  assert.equal(single.observed[0].hi, 12);
  assert.equal(single.ranges.length, 0);
});

test('大盘日内图不把日期记录或无效时间当成时点', () => {
  const range = { start: '2026-12-08', end: '2026-12-08', range: 'intraday' as const };
  const dateOnly = point('2026-12-08', 80, 100);
  const minute = point('2026-12-08', 10, 12, '2026-12-08 10:00');
  const invalid = point('2026-12-08', 20, 24, '2026-12-08 99:99');
  const plot = marketTrendPlot([dateOnly, minute, invalid], range, true);
  assert.equal(plot.observed.length, 1);
  assert.equal(plot.dateOnly, 2);
  assert.deepEqual(plot.observed.map((slot) => slot.lo), [10]);
  assert.equal(plot.lower.length, 0);
});
