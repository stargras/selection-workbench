// 定向测试：归档字段合同（客户端投影 → 服务端白名单）、精确口径映射、
// 异口径说明分类，以及八指标写入/读回往返。全部使用显式隔离的虚构夹具，
// 不读写任何云端数据，也不修改存量记录。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../client/src/pages/selection-workbench/engine.ts';
import { buildHistoryObservations } from '../../client/src/pages/selection-workbench/history-input-model.ts';
import { scopeSignature } from '../../client/src/pages/selection-workbench/history-trend-model.ts';
import { projectCollectionMetadata } from '../../client/src/pages/selection-workbench/collector/collector-presentation.ts';
import {
  buildHistoryPoint,
  buildProductHistory,
  sanitizeRawFields,
  scopeKeyOf,
  sevenDayDates,
} from '../../server/modules/selection-history/history-model.ts';
import {
  mapSnapshotRow,
  toSnapshotFields,
} from '../../server/modules/selection-history/history-mapper.ts';
import {
  HISTORY_METRICS,
  HISTORY_RAW_FIELD_KEYS,
  type HistoryMetric,
  type HistoryScope,
  type HistorySnapshot,
  type HistoryValue,
} from '../../shared/history.interface.ts';

const HEADER = [
  '商品ID',
  '产品名称',
  '产品所属类目',
  '店铺名称',
  '客单价',
  '商品价格带',
  '统计窗口',
  '罗盘窗口数据',
  '选品来源',
];

const quote = (value: string): string => `"${value.replace(/"/g, '""')}"`;

const PRODUCT_ID = '7123456789012345678';

const WINDOW_PERIOD = {
  label: '今日实时',
  begin: '2026-12-14',
  end: '2026-12-14',
  timezone: 'Asia/Shanghai',
  rankCategory: '智能家居 / 家装建材 / 全部',
  boardScope: '罗盘短视频商品榜',
  definition: '短视频每日累计',
};

function realtimeWindow(window: Record<string, unknown>) {
  return {
    rank: 3,
    rankChange: '首次上榜',
    newOnRank: true,
    gmv: { lo: 1000, hi: 2000 },
    qty: { lo: 8, hi: 12 },
    clicks: { lo: 100, hi: 200 },
    videos: { lo: 2, hi: 2 },
    rankProduct: { priceBand: '99-199', shopName: '真实店铺' },
    window,
  };
}

function csvWith(window: Record<string, unknown>): string {
  const row = [
    PRODUCT_ID,
    '真实商品',
    '智能家居 / 家装建材',
    '真实店铺',
    '',
    '',
    '今日实时',
    JSON.stringify({ realtime: realtimeWindow(window) }),
    '抖音电商罗盘',
  ];
  return [HEADER, row].map((cells) => cells.map(quote).join(',')).join('\r\n');
}

/** 真实采集器结构：product.windows[key] = {...metrics, window, rankCategory}。 */
function csvFromWindows(
  windows: Record<string, unknown>,
  source: string = '抖音电商罗盘',
): string {
  const row = [
    PRODUCT_ID,
    '真实商品',
    '智能家居 / 家装建材',
    '真实店铺',
    '',
    '',
    '今日实时',
    JSON.stringify(windows),
    source,
  ];
  return [HEADER, row].map((cells) => cells.map(quote).join(',')).join('\r\n');
}

// collector-service/protocol.mjs windowRange() 的真实 fields。
const REAL_PERIOD = {
  key: 'realtime',
  label: '今日实时',
  dateType: 1,
  days: 1,
  endOffset: 0,
  begin: '2026-12-14',
  end: '2026-12-14',
  timezone: 'Asia/Shanghai',
};
const REAL_DAY_PERIOD = {
  ...REAL_PERIOD,
  key: 'day',
  label: '昨日',
  dateType: 20,
  endOffset: -1,
  begin: '2026-12-13',
  end: '2026-12-13',
};
const REAL_RANK_CATEGORY = '智能家居 / 家装建材 / 全部';

function value(lo: number | null, hi: number | null, raw = ''): HistoryValue {
  return { lo, hi, raw };
}

function snapshotOf(
  scope: HistoryScope,
  metrics: Record<HistoryMetric, HistoryValue>,
): HistorySnapshot {
  return {
    snapshotId: 'hs_round_trip',
    batchId: 'csv-round-trip',
    productId: PRODUCT_ID,
    name: '真实商品',
    shopName: '真实店铺',
    businessDate: '2026-12-14',
    collectedAt: null,
    timePrecision: 'date',
    scope,
    scopeKey: scopeKeyOf(scope),
    metrics,
    rawFields: {},
  };
}

test('窗口 rankCategory 映射成精确当前口径，紧凑数组键与客户端签名一致', () => {
  const [observation] = buildHistoryObservations(
    Engine.parseCSV(csvWith(WINDOW_PERIOD), 'x.csv'),
  );
  // 行里的类目停在两级，窗口原文带「全部」，以窗口原文为准。
  assert.equal(observation.scope.category, '智能家居 / 家装建材 / 全部');
  assert.equal(observation.scope.definition, '短视频每日累计');
  assert.equal(observation.scope.boardScope, '罗盘短视频商品榜');
  assert.equal(observation.scope.windowLabel, '今日实时');
  assert.equal(observation.scope.windowKey, 'realtime');
  assert.equal(observation.scope.verification, 'verified');
  const key =
    '["抖音电商罗盘","短视频每日累计","realtime","智能家居 / 家装建材 / 全部","罗盘短视频商品榜","CNY","Asia/Shanghai"]';
  assert.equal(scopeKeyOf(observation.scope), key);
  assert.equal(scopeSignature(observation.scope), key);
});

test('口径元数据不全只待核，时间与日终不因类目齐全就升级', () => {
  const partial = {
    label: '今日实时',
    begin: '2026-12-14',
    end: '2026-12-14',
    timezone: 'Asia/Shanghai',
    rankCategory: '智能家居 / 家装建材 / 全部',
  };
  const [observation] = buildHistoryObservations(
    Engine.parseCSV(csvWith(partial), 'x.csv'),
  );
  assert.equal(observation.scope.category, '智能家居 / 家装建材 / 全部');
  assert.equal(observation.scope.definition, '');
  assert.equal(observation.scope.boardScope, '');
  assert.equal(observation.scope.verification, 'pending');
  assert.equal(observation.collectedAt, null);
  assert.equal(observation.timePrecision, 'date');
});

test('客户端 rawFields 只含共享白名单规范键，服务端净化零拒绝', () => {
  const [observation] = buildHistoryObservations(
    Engine.parseCSV(csvWith(WINDOW_PERIOD), 'x.csv'),
  );
  const keys = Object.keys(observation.rawFields);
  assert.ok(keys.length > 0);
  for (const key of keys) {
    assert.ok(
      (HISTORY_RAW_FIELD_KEYS as readonly string[]).includes(key),
      `rawFields 出现未知键：${key}`,
    );
  }
  // 构造 → 净化 合同：合法投影必须全部通过
  assert.deepEqual(sanitizeRawFields(observation.rawFields).rejected, []);
  // 服务端白名单没有被放宽：未知键与疑似凭据键仍被拒绝
  const dirty = sanitizeRawFields({
    ...observation.rawFields,
    source: '抖音电商罗盘',
    datasetName: 'x.csv',
    token: 'secret',
  });
  assert.deepEqual([...dirty.rejected].sort(), ['datasetName', 'source', 'token']);
});

test('八指标往返：真实 0、单侧上下界、非数字事件与缺客单价都保持原样', () => {
  const scope: HistoryScope = {
    source: '抖音电商罗盘',
    windowKey: 'realtime',
    windowLabel: '今日实时',
    windowBegin: '2026-12-14',
    windowEnd: '2026-12-14',
    category: '智能家居 / 家装建材 / 全部',
    boardScope: '罗盘短视频商品榜',
    definition: '短视频每日累计',
    currency: 'CNY',
    timeZone: 'Asia/Shanghai',
    verification: 'verified',
  };
  const metrics = {
    newOnRank: value(1, 1, '新上榜'),
    gmv: value(0, 0, '0'),
    qty: value(8, null, '8'),
    price: value(null, null, ''),
    rank: value(12, 12, '12'),
    rankChange: value(null, null, '首次上榜'),
    clicks: value(null, 300, '300'),
    videos: value(0, 0, '0'),
  } as Record<HistoryMetric, HistoryValue>;

  const fields = toSnapshotFields(snapshotOf(scope, metrics));
  // 缺失写空表达：不写数字字段，而不是写 0
  assert.equal('客单价下界' in fields, false);
  assert.equal('客单价上界' in fields, false);
  // 真实 0 必须写 0
  assert.equal(fields['GMV下界'], 0);
  assert.equal(fields['GMV上界'], 0);
  assert.equal(fields['视频数下界'], 0);
  // 单侧上下界只写存在的一侧
  assert.equal(fields['销量下界'], 8);
  assert.equal('销量上界' in fields, false);
  assert.equal(fields['点击量下界'], undefined);
  assert.equal(fields['点击量上界'], 300);
  // 非数字排名变化只保留原文
  assert.equal('排名变化数值' in fields, false);
  assert.equal(fields['排名变化原文'], '首次上榜');

  const back = mapSnapshotRow('rec_round_trip', fields).metrics;
  for (const metric of HISTORY_METRICS) {
    assert.equal(typeof back[metric], 'object', `${metric} 必须读回`);
  }
  assert.equal(back.gmv.lo, 0);
  assert.equal(back.gmv.hi, 0);
  assert.equal(back.videos.lo, 0);
  assert.equal(back.price.lo, null);
  assert.equal(back.price.hi, null);
  assert.equal(back.qty.lo, 8);
  assert.equal(back.qty.hi, null);
  assert.equal(back.clicks.lo, null);
  assert.equal(back.clicks.hi, 300);
  assert.equal(back.rankChange.lo, null);
  assert.equal(back.rankChange.raw, '首次上榜');
  assert.equal(back.newOnRank.lo, 1);
  assert.equal(back.rank.lo, 12);
});

test('明确缺失标记优先：有标记按缺失读，无标记时 0 是真实值', () => {
  const marked = mapSnapshotRow('rec_marked', {
    客单价下界: 0,
    客单价上界: 0,
    客单价原文: '',
    缺失指标: 'price',
  });
  assert.equal(marked.metrics.price.lo, null);
  assert.equal(marked.metrics.price.hi, null);

  const unmarked = mapSnapshotRow('rec_unmarked', {
    客单价下界: 0,
    客单价上界: 0,
    客单价原文: '0',
    缺失指标: '',
  });
  assert.equal(unmarked.metrics.price.lo, 0);
  assert.equal(unmarked.metrics.price.hi, 0);
});

test('异口径存在证据只说明、不入曲线：12/13 真缺采与 12/9 异口径分开', () => {
  const scope: HistoryScope = {
    source: '抖音电商罗盘',
    windowKey: 'realtime',
    windowLabel: '今日实时',
    windowBegin: '2026-12-08',
    windowEnd: '2026-12-14',
    category: '智能家居 / 家装建材 / 全部',
    boardScope: '罗盘短视频商品榜',
    definition: '短视频每日累计',
    currency: 'CNY',
    timeZone: 'Asia/Shanghai',
    verification: 'verified',
  };
  const dates = sevenDayDates('2026-12-14');
  const snapshots: HistorySnapshot[] = dates
    .filter((date) => date !== '2026-12-09' && date !== '2026-12-13')
    .map((date) => ({
      ...snapshotOf(scope, { ...emptyMetrics(), gmv: value(100, 120, '100-120') }),
      snapshotId: `hs_${date}`,
      batchId: `csv-${date}`,
      businessDate: date,
    }));
  const history = buildProductHistory({
    productId: PRODUCT_ID,
    scope,
    scopeKey: scopeKeyOf(scope),
    metric: 'gmv',
    range: 'seven-days',
    dates,
    collectedDates: dates.filter(
      (date) => date !== '2026-12-09' && date !== '2026-12-13',
    ),
    snapshots,
    confirmedBatchIds: new Set<string>(),
    today: '2026-12-14',
    otherScopeEvidence: { '2026-12-09': '智能家居 / 家装建材 · 罗盘短视频商品榜' },
  });
  assert.ok(
    history.explanations.some((line) => line.includes('缺采日期：2026-12-13')),
  );
  assert.ok(
    history.explanations.every((line) => !line.includes('缺采日期：2026-12-09')),
  );
  assert.ok(history.explanations.some((line) => line.includes('异口径日期：2026-12-09')));
  // 异口径不并入本口径曲线：该日没有真实观测点
  const other = history.points.find((point) => point.date === '2026-12-09');
  assert.equal(other?.snapshotId, null);
  assert.equal(other?.value.lo, null);
  assert.ok(other?.missingReason.includes('其他口径'));
});

function emptyMetrics(): Record<HistoryMetric, HistoryValue> {
  const metrics = {} as Record<HistoryMetric, HistoryValue>;
  for (const metric of HISTORY_METRICS) metrics[metric] = value(null, null, '');
  return metrics;
}

test('真实嵌套结构：rankCategory 在 metrics 层，definition/榜单范围按唯一来源合同补齐', () => {
  const [observation] = buildHistoryObservations(
    Engine.parseCSV(
      csvFromWindows({
        realtime: { ...realtimeWindow(REAL_PERIOD), rankCategory: REAL_RANK_CATEGORY },
      }),
      'x.csv',
    ),
  );
  // 真实字段只有 rankCategory，没有 definition/boardScope
  assert.equal(observation.scope.category, REAL_RANK_CATEGORY);
  assert.equal(observation.scope.definition, '短视频每日累计');
  assert.equal(observation.scope.boardScope, '罗盘短视频商品榜');
  assert.equal(observation.scope.windowLabel, '今日实时');
  assert.equal(observation.scope.windowBegin, '2026-12-14');
  assert.equal(observation.scope.windowEnd, '2026-12-14');
  assert.equal(observation.scope.currency, 'CNY');
  assert.equal(observation.scope.timeZone, 'Asia/Shanghai');
  assert.equal(observation.scope.verification, 'verified');
  assert.equal(
    scopeKeyOf(observation.scope),
    '["抖音电商罗盘","短视频每日累计","realtime","智能家居 / 家装建材 / 全部","罗盘短视频商品榜","CNY","Asia/Shanghai"]',
  );
});

test('昨日窗口按同一真实合同映射（昨日 / dateType 20），业务日期取窗口截止', () => {
  const [observation] = buildHistoryObservations(
    Engine.parseCSV(
      csvFromWindows({
        day: { ...realtimeWindow(REAL_DAY_PERIOD), rankCategory: REAL_RANK_CATEGORY },
      }),
      'x.csv',
    ),
  );
  assert.equal(observation.scope.windowKey, 'day');
  assert.equal(observation.businessDate, '2026-12-13');
  assert.equal(observation.scope.windowLabel, '昨日');
  assert.equal(observation.scope.definition, '短视频每日累计');
  assert.equal(observation.scope.boardScope, '罗盘短视频商品榜');
  assert.equal(observation.scope.verification, 'verified');
});

test('滚动榜归档为截止日的一次观测，周、月和日口径互不混用，窗口证据不足仍待核', () => {
  for (const [key, days, dateType, begin] of [
    ['week', 7, 21, '2026-11-28'], ['month', 30, 23, '2026-11-05'],
  ] as const) {
    const period = { key, days, dateType, label: `近${days}天`, begin, end: '2026-12-04', timezone: 'Asia/Shanghai', endOffset: -1 };
    const read = (overrides = {}, category = REAL_RANK_CATEGORY, source = '抖音电商罗盘') =>
      buildHistoryObservations(Engine.parseCSV(csvFromWindows({
        [key]: { ...realtimeWindow({ ...period, ...overrides }), rankCategory: category },
      }, source), 'rank.csv'));
    const observations = read();
    assert.equal(observations.length, 1);
    const [item] = observations;
    assert.equal(item.scope.verification, 'verified');
    assert.equal(item.scope.definition, `短视频榜近${days}天滚动统计`);
    assert.equal(item.scope.boardScope, '罗盘短视频商品榜');
    assert.equal(item.businessDate, period.end);
    assert.equal(item.scope.windowBegin, begin);
    assert.equal(item.collectedAt, null);
    const snapshot = { ...snapshotOf(item.scope, item.metrics), businessDate: item.businessDate };
    const point = buildHistoryPoint({ date: item.businessDate, snapshot, pending: true, reason: '日终待核' }, 'gmv');
    assert.equal(point.dayEndPending, true);
    assert.deepEqual([point.value.lo, point.value.hi], [1000, 2000]);
    for (const invalid of [{ key: 'day' }, { label: '昨日' }, { dateType: 20 }, { begin: '' }, { begin: '2026-11-31' },
      { end: begin }, { days: 1 }, { endOffset: 0 }, { timezone: 'UTC' }]) {
      assert.equal(read(invalid)[0].scope.verification, 'pending');
    }
    assert.equal(read({}, '')[0].scope.verification, 'pending');
    assert.equal(read({}, REAL_RANK_CATEGORY, '未知来源')[0].scope.verification, 'pending');
  }
});

test('未知来源、窗口合同不符、无真实 rankCategory 均不得自动已核', () => {
  const unknownSource = buildHistoryObservations(
    Engine.parseCSV(
      csvFromWindows(
        { realtime: { ...realtimeWindow(REAL_PERIOD), rankCategory: REAL_RANK_CATEGORY } },
        '',
      ),
      'x.csv',
    ),
  )[0];
  assert.equal(unknownSource.scope.verification, 'pending');
  assert.equal(unknownSource.scope.definition, '');
  assert.equal(unknownSource.scope.boardScope, '');

  const wrongKey = buildHistoryObservations(
    Engine.parseCSV(
      csvFromWindows({
        realtime: {
          ...realtimeWindow({ ...REAL_PERIOD, key: 'week' }),
          rankCategory: REAL_RANK_CATEGORY,
        },
      }),
      'x.csv',
    ),
  )[0];
  assert.equal(wrongKey.scope.verification, 'pending');
  assert.equal(wrongKey.scope.definition, '');

  const wrongDateType = buildHistoryObservations(
    Engine.parseCSV(
      csvFromWindows({
        realtime: {
          ...realtimeWindow({ ...REAL_PERIOD, dateType: 20 }),
          rankCategory: REAL_RANK_CATEGORY,
        },
      }),
      'x.csv',
    ),
  )[0];
  assert.equal(wrongDateType.scope.verification, 'pending');

  const noRankCategory = buildHistoryObservations(
    Engine.parseCSV(
      csvFromWindows({ realtime: realtimeWindow(REAL_PERIOD) }),
      'x.csv',
    ),
  )[0];
  assert.equal(noRankCategory.scope.verification, 'pending');
  assert.equal(noRankCategory.scope.category, '智能家居 / 家装建材');
  assert.equal(noRankCategory.scope.definition, '');
});

test('真实报告字段 window（字符串键）映射成 windowKey，并兼容旧 windowKey', () => {
  const projected = projectCollectionMetadata({
    reports: [
      {
        window: 'realtime',
        categoryName: REAL_RANK_CATEGORY,
        begin: '2026-12-14',
        end: '2026-12-14',
        truncated: false,
      },
    ],
  });
  assert.equal(projected.reports[0].windowKey, 'realtime');
  assert.equal(projected.reports[0].categoryName, REAL_RANK_CATEGORY);
  assert.equal(projected.reports[0].end, '2026-12-14');

  const legacy = projectCollectionMetadata({ reports: [{ windowKey: 'day' }] });
  assert.equal(legacy.reports[0].windowKey, 'day');
});
