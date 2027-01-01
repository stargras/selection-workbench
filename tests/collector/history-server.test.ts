import { test } from 'node:test';
import assert from 'node:assert/strict';

import type {
  HistoryMetric,
  HistoryObservation,
  HistoryScope,
  HistorySnapshot,
  HistoryValue,
} from '../../shared/history.interface.ts';
import {
  batchIdOfGroup,
  buildHistoryPoint,
  buildProductHistory,
  csvBatchId,
  dayEndStatusText,
  deterministicUuidV4,
  followupStableId,
  groupObservations,
  isFreshPageToken,
  parseArchiveStatus,
  parseDayEndStatus,
  parseTimePrecision,
  sanitizeRawFields,
  scopeKeyOf,
  selectDayRepresentative,
  sevenDayDates,
  shanghaiDayStartMs,
  snapshotStableId,
} from '../../server/modules/selection-history/history-model.ts';

const LONG_ID = '3612345678901234567';

function scope(overrides: Partial<HistoryScope> = {}): HistoryScope {
  return {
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
    verification: 'verified',
    ...overrides,
  };
}

function value(lo: number | null, hi: number | null, raw = ''): HistoryValue {
  return { lo, hi, raw };
}

function emptyMetrics(): Record<HistoryMetric, HistoryValue> {
  return {
    newOnRank: { lo: null, hi: null, raw: '' },
    gmv: { lo: null, hi: null, raw: '' },
    qty: { lo: null, hi: null, raw: '' },
    price: { lo: null, hi: null, raw: '' },
    rank: { lo: null, hi: null, raw: '' },
    rankChange: { lo: null, hi: null, raw: '' },
    clicks: { lo: null, hi: null, raw: '' },
    videos: { lo: null, hi: null, raw: '' },
  };
}

function observation(overrides: Partial<HistoryObservation> = {}): HistoryObservation {
  return {
    productId: LONG_ID,
    name: '样例商品',
    shopName: '样例店铺',
    businessDate: '2026-12-08',
    collectedAt: null,
    timePrecision: 'date',
    scope: scope(),
    metrics: emptyMetrics(),
    rawFields: {},
    ...overrides,
  };
}

function snapshot(
  date: string,
  overrides: Partial<HistorySnapshot> = {},
  metricPatch: Partial<Record<HistoryMetric, HistoryValue>> = {},
): HistorySnapshot {
  const scopeValue = scope();
  return {
    snapshotId: `hs_${date}_${Math.random().toString(16).slice(2, 8)}`,
    batchId: `csv-${date}`,
    productId: LONG_ID,
    name: '样例商品',
    shopName: '样例店铺',
    businessDate: date,
    collectedAt: null,
    timePrecision: 'date',
    scope: scopeValue,
    scopeKey: scopeKeyOf(scopeValue),
    metrics: { ...emptyMetrics(), ...metricPatch },
    rawFields: {},
    ...overrides,
  };
}

test('稳定键：同指纹同日同口径幂等，重复导入不换 ID', () => {
  const groups = groupObservations([observation()]).groups;
  assert.equal(groups.length, 1);
  const first = batchIdOfGroup('a'.repeat(64), groups[0], 1);
  const second = batchIdOfGroup('a'.repeat(64), groups[0], 1);
  assert.equal(first, second);
  assert.ok(first.startsWith('csv-'));
  assert.equal(first, csvBatchId('a'.repeat(64)));
  const otherDay = batchIdOfGroup('a'.repeat(64), groups[0], 2);
  assert.notEqual(first, otherDay);
});

test('完整 19 位商品 ID 不丢精度且稳定', () => {
  const first = snapshotStableId('csv-x', LONG_ID, 'key');
  const second = snapshotStableId('csv-x', LONG_ID, 'key');
  assert.equal(first, second);
  assert.notEqual(first, snapshotStableId('csv-x', `${LONG_ID}8`, 'key'));
  assert.equal(typeof LONG_ID, 'string');
});

test('scopeKey 与既有文本数组格式一致', () => {
  const key = scopeKeyOf(scope());
  assert.equal(
    key,
    '["抖音电商罗盘","短视频每日累计","realtime","智能家居 / 家装建材","罗盘短视频商品榜","CNY","Asia/Shanghai"]',
  );
});

test('混口径观测拆分为多个批次分组，仅日期不挂时分', () => {
  const dateOnly = observation({ collectedAt: '2026-12-08T12:00:00.000Z', timePrecision: 'date' });
  const minute = observation({
    collectedAt: '2026-12-08T12:00:00.000Z',
    timePrecision: 'minute',
  });
  const otherScope = observation({ scope: scope({ boardScope: '罗盘商品榜' }) });
  const result = groupObservations([dateOnly, minute, otherScope]);
  assert.equal(result.groups.length, 3);
  const dateGroup = result.groups.find((group) => group.timePrecision === 'date');
  assert.equal(dateGroup?.collectedAt, null);
  const minuteGroup = result.groups.find((group) => group.timePrecision === 'minute');
  assert.equal(minuteGroup?.collectedAt, '2026-12-08T12:00:00.000Z');
});

test('时间精度与状态中文值双向兼容', () => {
  assert.equal(parseTimePrecision('仅日期；采集时点待核'), 'date');
  assert.equal(parseTimePrecision('分钟'), 'minute');
  assert.equal(parseArchiveStatus('已入库'), 'complete');
  assert.equal(parseArchiveStatus('待入库'), 'pending');
  assert.equal(parseDayEndStatus('待核'), 'pending');
  assert.equal(parseDayEndStatus('已确认'), 'confirmed');
  assert.equal(parseDayEndStatus('不代表当日'), 'not-representative');
  assert.equal(dayEndStatusText('confirmed'), '已确认');
});

test('七日窗口含截止日并按上海自然日排列', () => {
  const dates = sevenDayDates('2026-12-14');
  assert.equal(dates.length, 7);
  assert.equal(dates[0], '2026-12-08');
  assert.equal(dates[6], '2026-12-14');
  assert.equal(shanghaiDayStartMs('2026-12-14'), Date.parse('2026-12-14T00:00:00+08:00'));
});

test('日代表：缺采断点、仅日期一致可作阶段证据、指标不同待确认', () => {
  const missing = selectDayRepresentative([], '2026-12-13', new Set());
  assert.equal(missing.snapshot, null);
  assert.equal(missing.reason, '该日无采集');

  const sameMetrics = [
    snapshot('2026-12-08', { snapshotId: 'hs_a' }),
    snapshot('2026-12-08', { snapshotId: 'hs_b' }),
  ];
  const stage = selectDayRepresentative(sameMetrics, '2026-12-08', new Set());
  assert.equal(stage.snapshot?.snapshotId, 'hs_a');
  assert.equal(stage.pending, true);
  assert.match(stage.reason, /日终待核/);

  const different = [
    snapshot('2026-12-08', { snapshotId: 'hs_c' }, { gmv: value(10, 20, '10-20') }),
    snapshot('2026-12-08', { snapshotId: 'hs_d' }, { gmv: value(30, 40, '30-40') }),
  ];
  const ambiguous = selectDayRepresentative(different, '2026-12-08', new Set());
  assert.equal(ambiguous.snapshot, null);
  assert.match(ambiguous.reason, /待确认/);

  const confirmed = selectDayRepresentative(different, '2026-12-08', new Set(['csv-2026-12-08']));
  assert.equal(confirmed.pending, false);
  assert.equal(confirmed.reason, '');
});

test('日内两个真实时点可连线，仅日期不产生小时点', () => {
  const scopeValue = scope();
  const base = {
    productId: LONG_ID,
    scope: scopeValue,
    scopeKey: scopeKeyOf(scopeValue),
    metric: 'gmv' as HistoryMetric,
    dates: ['2026-12-14'],
    collectedDates: ['2026-12-14'],
    confirmedBatchIds: new Set<string>(),
    today: '2026-12-14',
  };
  const minutePoints = [
    snapshot('2026-12-14', {
      snapshotId: 'hs_m1',
      batchId: 'csv-m1',
      timePrecision: 'minute',
      collectedAt: '2026-12-14T02:00:00.000Z',
    }, { gmv: value(100, 120, '100-120') }),
    snapshot('2026-12-14', {
      snapshotId: 'hs_m2',
      batchId: 'csv-m2',
      timePrecision: 'minute',
      collectedAt: '2026-12-14T06:00:00.000Z',
    }, { gmv: value(150, 180, '150-180') }),
  ];
  const intraday = buildProductHistory({ ...base, range: 'intraday', snapshots: minutePoints });
  assert.equal(intraday.lineAllowed, true);
  assert.equal(intraday.points.length, 2);
  assert.deepEqual(
    intraday.points.map((point) => point.at),
    ['2026-12-14T02:00:00.000Z', '2026-12-14T06:00:00.000Z'],
  );

  const dateOnly = [snapshot('2026-12-14', {}, { gmv: value(100, 120, '100-120') })];
  const dateOnlyHistory = buildProductHistory({
    ...base,
    range: 'intraday',
    snapshots: dateOnly,
  });
  assert.equal(dateOnlyHistory.lineAllowed, false);
  assert.ok(dateOnlyHistory.explanations.some((line) => line.includes('不绘小时点')));
});

test('七日缺一天断线且不补零，未见商品不等于下榜', () => {
  const scopeValue = scope();
  const dates = sevenDayDates('2026-12-14');
  const snapshots = dates
    .filter((date) => date !== '2026-12-13')
    .map((date) => snapshot(date, {}, { gmv: value(100, 120, '100-120') }));
  const history = buildProductHistory({
    productId: LONG_ID,
    scope: scopeValue,
    scopeKey: scopeKeyOf(scopeValue),
    metric: 'gmv',
    range: 'seven-days',
    dates,
    collectedDates: dates.filter((date) => date !== '2026-12-13'),
    snapshots,
    confirmedBatchIds: new Set<string>(),
    today: '2026-12-14',
  });
  const gap = history.points.find((point) => point.date === '2026-12-13');
  assert.equal(gap?.snapshotId, null);
  assert.equal(gap?.value.lo, null);
  assert.ok(history.explanations.some((line) => line.includes('缺采日期：2026-12-13')));
  assert.ok(history.explanations.some((line) => line.includes('今日未完结')));

  const unseen = buildProductHistory({
    productId: '3612345678901234568',
    scope: scopeValue,
    scopeKey: scopeKeyOf(scopeValue),
    metric: 'gmv',
    range: 'seven-days',
    dates,
    collectedDates: dates,
    snapshots,
    confirmedBatchIds: new Set<string>(),
    today: '2026-12-14',
  });
  assert.ok(unseen.explanations.some((line) => line.includes('未见商品')));
  assert.equal(unseen.lineAllowed, false);
});

test('8 个指标各自取原文；排名方向反向判断；区间重叠保守', () => {
  const scopeValue = scope();
  const dates = ['2026-12-08', '2026-12-14'];
  const snapshots = [
    snapshot(
      '2026-12-08',
      { snapshotId: 'hs_r1', batchId: 'csv-r1' },
      {
        rank: value(10, 10, '第10名'),
        rankChange: value(-2, -2, '-2'),
        gmv: value(100, 200, '100-200'),
        videos: value(3, 5, '3-5'),
        newOnRank: value(1, 1, '新上榜'),
      },
    ),
    snapshot(
      '2026-12-14',
      { snapshotId: 'hs_r2', batchId: 'csv-r2' },
      {
        rank: value(3, 3, '第3名'),
        rankChange: value(3, 3, '+3'),
        gmv: value(150, 260, '150-260'),
        videos: value(1, 2, '1-2'),
        newOnRank: value(0, 0, '非新上榜'),
      },
    ),
  ];
  const build = (metric: HistoryMetric) =>
    buildProductHistory({
      productId: LONG_ID,
      scope: scopeValue,
      scopeKey: scopeKeyOf(scopeValue),
      metric,
      range: 'custom',
      dates,
      collectedDates: dates,
      snapshots,
      confirmedBatchIds: new Set<string>(),
      today: '2026-12-14',
    });

  const rank = build('rank');
  assert.equal(rank.signal.direction.includes('排名前移'), true);
  assert.ok(rank.points[0].value.raw.includes('第10名'));
  assert.equal(rank.points[1].value.hi, 3);

  const gmv = build('gmv');
  assert.equal(gmv.signal.direction, '区间重叠，未确认变化');
  assert.equal(gmv.signal.suggestedAction, '继续观察');

  const videos = build('videos');
  assert.ok(videos.signal.videoEvidence.includes('3-5条'));
  // 成交/排名/视频证据各自取同起终快照对应指标，不拿当前指标冒充
  assert.ok(videos.signal.amountEvidence.includes('100-200元'));
  assert.ok(videos.signal.rankEvidence.includes('10名'));
  assert.equal(gmv.signal.videoEvidence.includes('3-5条'), true);

  const rankChange = build('rankChange');
  assert.equal(rankChange.signal.direction.includes('排名前移'), false);
  assert.equal(rankChange.signal.direction.includes('排名后移'), false);
  assert.ok(rankChange.signal.direction.includes('变化原值'));
  assert.equal(rankChange.points[0].value.raw, '-2');

  const newOnRank = build('newOnRank');
  assert.ok(newOnRank.signal.direction.includes('新上榜状态'));
  assert.equal(newOnRank.points[0].value.lo, 1);
});

test('缺失指标与口径待核均断点，不补零', () => {
  const pendingScope = scope({ verification: 'pending' });
  const pendingSnapshot = snapshot('2026-12-08', {
    snapshotId: 'hs_p',
    batchId: 'csv-p',
    scope: pendingScope,
    scopeKey: scopeKeyOf(pendingScope),
  }, { gmv: value(1, 2, '1-2') });
  const point = buildHistoryPoint(
    { date: '2026-12-08', snapshot: pendingSnapshot, pending: true, reason: '' },
    'gmv',
  );
  assert.equal(point.snapshotId, null);
  assert.equal(point.value.lo, null);
  assert.match(point.missingReason, /口径待核/);

  const absent = buildHistoryPoint(
    {
      date: '2026-12-09',
      snapshot: snapshot('2026-12-09', { snapshotId: 'hs_q', batchId: 'csv-q' }),
      pending: false,
      reason: '',
    },
    'clicks',
  );
  assert.equal(absent.snapshotId, null);
  assert.match(absent.missingReason, /无此指标/);
});

test('rawFields 只保留业务白名单，凭据类键与未知键拒绝', () => {
  const result = sanitizeRawFields({
    '商品ID': LONG_ID,
    '排名': '3',
    '短视频用户支付金额（元）': '100-200',
    'Cookie': 'test-cookie=synthetic',
    'accessToken': 'synthetic-ms',
    '自定义未知键': 'x',
  });
  assert.deepEqual(
    Object.keys(result.fields).sort(),
    ['商品ID', '排名', '短视频用户支付金额（元）'].sort(),
  );
  assert.deepEqual(
    result.rejected.sort(),
    ['Cookie', 'accessToken', '自定义未知键'].sort(),
  );
});

test('分页游标循环防护与人工跟进稳定键', () => {
  const seen = new Set<string>();
  assert.equal(isFreshPageToken(seen, undefined), false);
  assert.equal(isFreshPageToken(seen, 't1'), true);
  seen.add('t1');
  assert.equal(isFreshPageToken(seen, 't1'), false);

  assert.equal(followupStableId(LONG_ID), followupStableId(LONG_ID));
  assert.notEqual(followupStableId(LONG_ID), followupStableId(`${LONG_ID}9`));
});

test('短重试复用同一确定性 clientToken，且为合法 UUIDv4', () => {
  const token = deterministicUuidV4('snapshots:csv-abc');
  assert.equal(token, deterministicUuidV4('snapshots:csv-abc'));
  assert.match(
    token,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  assert.notEqual(token, deterministicUuidV4('snapshots:csv-abd'));
});

test('非数字原文保留为事件断点，不转 0', () => {
  const rawOnly = buildHistoryPoint(
    {
      date: '2026-12-08',
      snapshot: snapshot(
        '2026-12-08',
        { snapshotId: 'hs_raw', batchId: 'csv-raw' },
        { rankChange: { lo: null, hi: null, raw: '持平' } },
      ),
      pending: true,
      reason: '末批待核（未做日终确认）',
    },
    'rankChange',
  );
  assert.equal(rawOnly.value.lo, null);
  assert.equal(rawOnly.value.hi, null);
  assert.equal(rawOnly.value.raw, '持平');
  assert.equal(rawOnly.snapshotId, null);
  assert.equal(rawOnly.batchId, 'csv-raw');
  assert.equal(rawOnly.date, '2026-12-08');
});

test('strict 覆盖只算已确认日终且不含今日，缺采按口径独立', () => {
  const scopeValue = scope();
  const dates = ['2026-12-08', '2026-12-09'];
  const snapshots = dates.map((date, index) =>
    snapshot(
      date,
      { snapshotId: `hs_c${index}`, batchId: `csv-c${index}` },
      { gmv: value(1, 2, '1-2') },
    ),
  );
  const build = (confirmedBatchIds: ReadonlySet<string>) =>
    buildProductHistory({
      productId: LONG_ID,
      scope: scopeValue,
      scopeKey: scopeKeyOf(scopeValue),
      metric: 'gmv',
      range: 'custom',
      dates,
      collectedDates: dates,
      snapshots,
      confirmedBatchIds,
      today: '2026-12-14',
    });

  const pendingHistory = build(new Set<string>());
  assert.equal(pendingHistory.signal.comparableDays, 0);
  assert.ok(pendingHistory.signal.coverage.includes('严格可比 0 日'));
  assert.notEqual(pendingHistory.signal.direction, '无法判断（覆盖不足）');

  const confirmedHistory = build(new Set(['csv-c0', 'csv-c1']));
  assert.equal(confirmedHistory.signal.comparableDays, 2);

  const otherScope = buildProductHistory({
    productId: LONG_ID,
    scope: scopeValue,
    scopeKey: scopeKeyOf(scopeValue),
    metric: 'gmv',
    range: 'seven-days',
    dates: sevenDayDates('2026-12-14'),
    collectedDates: ['2026-12-14'],
    snapshots: snapshots.slice(0, 1),
    confirmedBatchIds: new Set<string>(),
    today: '2026-12-14',
  });
  assert.ok(
    otherScope.explanations.some((line) => line.includes('缺采日期：2026-12-08')),
  );
});

test('日代表只看所选指标真实值：批次/快照ID与原文写法不同不算冲突', () => {
  const day = [
    snapshot('2026-12-08', { snapshotId: 'hs_v1', batchId: 'csv-v1' }, {
      gmv: value(100, 200, '100-200'),
      qty: value(10, 20, '10-20'),
    }),
    snapshot('2026-12-08', { snapshotId: 'hs_v2', batchId: 'csv-v2' }, {
      gmv: value(100, 200, '100 - 200'),
      qty: value(30, 40, '30-40'),
    }),
    snapshot('2026-12-08', { snapshotId: 'hs_v3', batchId: 'csv-v3' }, {
      gmv: value(100, 200, '100~200'),
      qty: value(50, 60, '50-60'),
    }),
  ];
  const selection = selectDayRepresentative(day, '2026-12-08', new Set(), 'gmv');
  assert.equal(selection.pending, true);
  assert.equal(selection.reason, '日终待核（同指标一致）');
  assert.equal(selection.snapshot?.snapshotId, 'hs_v1');
  assert.doesNotMatch(selection.reason, /末批/);
  const stagePoint = buildHistoryPoint(selection, 'gmv');
  assert.equal(stagePoint.at, null);
  assert.equal(stagePoint.dayEndPending, true);
  assert.equal(stagePoint.value.lo, 100);

  const reversed = selectDayRepresentative([...day].reverse(), '2026-12-08', new Set(), 'gmv');
  assert.equal(reversed.snapshot?.snapshotId, selection.snapshot?.snapshotId);

  const otherMetric = selectDayRepresentative(day, '2026-12-08', new Set(), 'qty');
  assert.equal(otherMetric.snapshot, null);
  assert.match(otherMetric.reason, /待确认/);
});

test('所选指标真实取值不同仍末批待确认，不按批次ID判定', () => {
  const sameBatchId = [
    snapshot(
      '2026-12-10',
      { snapshotId: 'hs_d1', batchId: 'csv-same' },
      { gmv: value(100, 200, '100-200') },
    ),
    snapshot(
      '2026-12-10',
      { snapshotId: 'hs_d2', batchId: 'csv-same' },
      { gmv: value(300, 400, '300-400') },
    ),
  ];
  const contested = selectDayRepresentative(sameBatchId, '2026-12-10', new Set(), 'gmv');
  assert.equal(contested.snapshot, null);
  assert.equal(contested.pending, true);
  assert.match(contested.reason, /待确认/);

  const distinctIds = [
    snapshot(
      '2026-12-10',
      { snapshotId: 'hs_d3', batchId: 'csv-x' },
      { gmv: value(100, 200, '100-200') },
    ),
    snapshot(
      '2026-12-10',
      { snapshotId: 'hs_d4', batchId: 'csv-y' },
      { gmv: value(100, 200, '100-200') },
    ),
  ];
  const stage = selectDayRepresentative(distinctIds, '2026-12-10', new Set(), 'gmv');
  assert.equal(stage.pending, true);
  assert.equal(stage.reason, '日终待核（同指标一致）');
  assert.equal(stage.snapshot?.snapshotId, 'hs_d3');
});

test('真实 0 是数字值；全缺客单价多批不判冲突也不填 0', () => {
  const zeros = [
    snapshot('2026-12-08', { snapshotId: 'hs_z1', batchId: 'csv-z1' }, {
      price: value(0, 0, '0'),
    }),
    snapshot('2026-12-08', { snapshotId: 'hs_z2', batchId: 'csv-z2' }, {
      price: value(0, 0, '0'),
    }),
  ];
  const zeroSelection = selectDayRepresentative(zeros, '2026-12-08', new Set(), 'price');
  const zeroPoint = buildHistoryPoint(zeroSelection, 'price');
  assert.equal(zeroPoint.value.lo, 0);
  assert.equal(zeroPoint.value.hi, 0);
  assert.equal(zeroPoint.snapshotId, 'hs_z1');
  assert.equal(zeroPoint.dayEndPending, true);

  const zeroAgainstMissing = [
    snapshot('2026-12-08', { snapshotId: 'hs_z3', batchId: 'csv-z3' }, {
      price: value(0, 0, '0'),
    }),
    snapshot('2026-12-08', { snapshotId: 'hs_z4', batchId: 'csv-z4' }),
  ];
  const mixed = selectDayRepresentative(zeroAgainstMissing, '2026-12-08', new Set(), 'price');
  assert.equal(mixed.snapshot, null);
  assert.match(mixed.reason, /待确认/);

  const allMissing = [
    snapshot('2026-12-08', { snapshotId: 'hs_p1', batchId: 'csv-p1' }),
    snapshot(
      '2026-12-08',
      { snapshotId: 'hs_p2', batchId: 'csv-p2' },
      { gmv: value(75000, 100000, '75000-100000') },
    ),
  ];
  const missingSelection = selectDayRepresentative(allMissing, '2026-12-08', new Set(), 'price');
  assert.equal(missingSelection.reason, '日终待核（同指标一致）');
  const missingPoint = buildHistoryPoint(missingSelection, 'price');
  assert.equal(missingPoint.value.lo, null);
  assert.equal(missingPoint.value.hi, null);
  assert.equal(missingPoint.snapshotId, null);
  assert.equal(missingPoint.dayEndPending, true);
  assert.match(missingPoint.missingReason, /客单价/);
  assert.match(missingPoint.missingReason, /不填 0/);
  assert.doesNotMatch(missingPoint.missingReason, /日终待核/);
});

test('缺值先说明缺指标或事件原文，不被日代表原因掩盖，不伪时间', () => {
  const eventSnapshot = snapshot(
    '2026-12-08',
    { snapshotId: 'hs_e1', batchId: 'csv-e1' },
    { rankChange: { lo: null, hi: null, raw: '持平' } },
  );
  const eventPoint = buildHistoryPoint(
    {
      date: '2026-12-08',
      snapshot: eventSnapshot,
      pending: true,
      reason: '日终待核（同指标一致）',
    },
    'rankChange',
  );
  assert.match(eventPoint.missingReason, /仅有原文「持平」/);
  assert.match(eventPoint.missingReason, /排名变化原值/);
  assert.doesNotMatch(eventPoint.missingReason, /日终待核/);
  assert.equal(eventPoint.value.raw, '持平');
  assert.equal(eventPoint.value.lo, null);
  assert.equal(eventPoint.at, null);
  assert.equal(eventPoint.dayEndPending, true);
});

test('明确日终确认优先于同值阶段观测', () => {
  const day = [
    snapshot(
      '2026-12-14',
      { snapshotId: 'hs_k1', batchId: 'csv-k1' },
      { gmv: value(1, 2, '1-2') },
    ),
    snapshot(
      '2026-12-14',
      { snapshotId: 'hs_k2', batchId: 'csv-k2' },
      { gmv: value(1, 2, '1-2') },
    ),
  ];
  const stage = selectDayRepresentative(day, '2026-12-14', new Set(), 'gmv');
  assert.equal(stage.pending, true);
  const confirmed = selectDayRepresentative(day, '2026-12-14', new Set(['csv-k2']), 'gmv');
  assert.equal(confirmed.pending, false);
  assert.equal(confirmed.reason, '');
  assert.equal(confirmed.snapshot?.batchId, 'csv-k2');
});

test('真实电热片 12/14 同值三批成阶段观测，pending 空定义不合并且不计严格', () => {
  const realId = '3844114481789665554';
  const realScope = scope({ windowBegin: '2026-12-14', windowEnd: '2026-12-14' });
  const realScopeKey = scopeKeyOf(realScope);
  const sameValues: Partial<Record<HistoryMetric, HistoryValue>> = {
    gmv: value(75000, 100000, '75000-100000'),
    qty: value(1000, 2500, '1000-2500'),
    clicks: value(10000, 25000, '10000-25000'),
    videos: value(100, 250, '100-250'),
    rank: value(2, 2, '第2名'),
  };
  const batchIds = [
    'csv-20bd0b2c3d4e5f60718293a4b5c6d7e8',
    'csv-761f1c2d3e4f5061728394a5b6c7d8e9',
    'csv-85acc2d3e4f5061728394a5b6c7d8e9f0',
  ];
  const threeBatches = batchIds.map((batchId) =>
    snapshot(
      '2026-12-14',
      {
        snapshotId: snapshotStableId(batchId, realId, realScopeKey),
        batchId,
        productId: realId,
        scope: realScope,
        scopeKey: realScopeKey,
      },
      sameValues,
    ),
  );
  const pendingDefinitionScope = scope({
    definition: '',
    verification: 'pending',
    windowBegin: '2026-12-14',
    windowEnd: '2026-12-14',
  });
  const unmergedBatchId = 'csv-b6c8a1b2c3d4e5f60718293a4b5c6d7e';
  const unmerged = snapshot(
    '2026-12-14',
    {
      snapshotId: 'hs_b6c8',
      batchId: unmergedBatchId,
      productId: realId,
      scope: pendingDefinitionScope,
      scopeKey: scopeKeyOf(pendingDefinitionScope),
    },
    { gmv: value(1, 2, '1-2') },
  );
  const contestedDay = [
    snapshot(
      '2026-12-10',
      {
        snapshotId: 'hs_x1',
        batchId: 'csv-x1',
        productId: realId,
        scope: realScope,
        scopeKey: realScopeKey,
      },
      { gmv: value(100000, 120000, '100000-120000') },
    ),
    snapshot(
      '2026-12-10',
      {
        snapshotId: 'hs_x2',
        batchId: 'csv-x2',
        productId: realId,
        scope: realScope,
        scopeKey: realScopeKey,
      },
      { gmv: value(130000, 150000, '130000-150000') },
    ),
  ];
  const otherBoardScope = scope({
    boardScope: '罗盘商品榜',
    windowBegin: '2026-12-09',
    windowEnd: '2026-12-09',
  });
  const otherScopeSnapshot = snapshot(
    '2026-12-09',
    {
      snapshotId: 'hs_o1',
      batchId: 'csv-o1',
      productId: realId,
      scope: otherBoardScope,
      scopeKey: scopeKeyOf(otherBoardScope),
    },
    { gmv: value(9000, 9000, '9000') },
  );
  const input = {
    productId: realId,
    scope: realScope,
    scopeKey: realScopeKey,
    metric: 'gmv' as HistoryMetric,
    range: 'seven-days' as const,
    dates: sevenDayDates('2026-12-14'),
    collectedDates: ['2026-12-10', '2026-12-14'],
    snapshots: [...threeBatches, unmerged, ...contestedDay, otherScopeSnapshot],
    confirmedBatchIds: new Set<string>(),
    today: '2026-12-14',
    otherScopeEvidence: { '2026-12-09': '罗盘商品榜 / 昨日累计' },
  };

  const history = buildProductHistory(input);
  const stage = history.points.find((point) => point.date === '2026-12-14');
  assert.equal(stage?.dayEndPending, true);
  assert.equal(stage?.missingReason, '日终待核（同指标一致）');
  assert.equal(stage?.value.lo, 75000);
  assert.equal(stage?.value.hi, 100000);
  assert.equal(stage?.at, null);
  assert.ok(batchIds.includes(stage?.batchId ?? ''));
  assert.notEqual(stage?.batchId, unmergedBatchId);
  assert.equal(history.signal.comparableDays, 0);
  assert.ok(history.signal.coverage.includes('严格可比 0 日'));

  const contested = history.points.find((point) => point.date === '2026-12-10');
  assert.equal(contested?.snapshotId, null);
  assert.equal(contested?.dayEndPending, true);
  assert.match(contested?.missingReason ?? '', /待确认/);

  const gap = history.points.find((point) => point.date === '2026-12-13');
  assert.equal(gap?.value.lo, null);
  assert.ok(
    history.explanations.some(
      (line) => line.includes('缺采日期') && line.includes('2026-12-13'),
    ),
  );
  assert.ok(history.explanations.some((line) => line.includes('异口径日期：2026-12-09')));
  assert.ok(history.explanations.some((line) => line.includes('今日未完结')));

  const priceHistory = buildProductHistory({ ...input, metric: 'price' });
  const priceStage = priceHistory.points.find((point) => point.date === '2026-12-14');
  assert.equal(priceStage?.value.lo, null);
  assert.equal(priceStage?.value.hi, null);
  assert.equal(priceStage?.snapshotId, null);
  assert.equal(priceStage?.dayEndPending, true);
  assert.match(priceStage?.missingReason ?? '', /客单价/);
  assert.equal(priceHistory.signal.comparableDays, 0);
});
