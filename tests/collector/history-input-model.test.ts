// 定向测试：归档输入模型。全部使用显式隔离的虚构夹具，不读写任何云端数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../client/src/pages/selection-workbench/engine.ts';
import {
  applyHistoryOverrides,
  buildHistoryArchive,
  buildHistoryObservations,
  historyFingerprint,
  inspectHistoryData,
  readCsvScopeHints,
} from '../../client/src/pages/selection-workbench/history-input-model.ts';

interface FixtureRow {
  productId: string;
  name: string;
  category?: string;
  store?: string;
  price?: string;
  priceBand?: string;
  windows: Record<string, unknown>;
  source?: string;
}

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

function csvOf(rows: FixtureRow[]): string {
  const lines = rows.map((row) => [
    row.productId,
    row.name,
    row.category ?? '智能家居 / 家装建材',
    row.store ?? '真实店铺',
    row.price ?? '',
    row.priceBand ?? '',
    '今日实时',
    JSON.stringify(row.windows),
    row.source ?? '抖音电商罗盘',
  ]);
  return [HEADER, ...lines]
    .map((cells) => cells.map(quote).join(','))
    .join('\r\n');
}

const PERIOD = {
  label: '今日实时',
  begin: '2026-12-14',
  end: '2026-12-14',
  timezone: 'Asia/Shanghai',
};

function realtimeWindow(overrides: Record<string, unknown> = {}) {
  return {
    rank: 3,
    rankChange: '首次上榜',
    newOnRank: true,
    gmv: { lo: 1000, hi: 2000 },
    qty: { lo: 8, hi: 12 },
    clicks: { lo: 100, hi: 200 },
    videos: { lo: 2, hi: 2 },
    rankProduct: { priceBand: '99-199', shopName: '真实店铺' },
    window: { ...PERIOD },
    ...overrides,
  };
}

const baseRow: FixtureRow = {
  productId: '7123456789012345678',
  name: '真实商品',
  price: '39',
  windows: { realtime: realtimeWindow() },
};

test('每 window 一条观测：业务日期取窗口截止日期，采集时点留空', () => {
  const parsed = Engine.parseCSV(csvOf([baseRow]), '今日推荐大盘_2026-12-14.csv');
  const observations = buildHistoryObservations(parsed);
  assert.equal(observations.length, 1);
  const [observation] = observations;
  assert.equal(observation.productId, '7123456789012345678');
  assert.equal(observation.businessDate, '2026-12-14');
  assert.equal(observation.collectedAt, null);
  assert.equal(observation.timePrecision, 'date');
  assert.equal(observation.scope.windowKey, 'realtime');
  assert.equal(observation.scope.windowLabel, '今日实时');
  assert.equal(observation.scope.windowBegin, '2026-12-14');
  assert.equal(observation.scope.windowEnd, '2026-12-14');
  assert.equal(observation.scope.source, '抖音电商罗盘');
  assert.equal(observation.scope.category, '智能家居 / 家装建材');
  assert.equal(observation.scope.currency, 'CNY');
  assert.equal(observation.scope.timeZone, 'Asia/Shanghai');
  // 没有真实口径元数据就不自造已核实。
  assert.equal(observation.scope.verification, 'pending');
  assert.equal(observation.scope.definition, '');
  assert.equal(observation.scope.boardScope, '');
});

test('指标保留真实上下界、原文与非数字排名变化，价格带不冒充客单价', () => {
  const row: FixtureRow = {
    ...baseRow,
    price: '',
    priceBand: '99-199',
  };
  const [observation] = buildHistoryObservations(
    Engine.parseCSV(csvOf([row]), 'x.csv'),
  );
  assert.equal(observation.metrics.gmv.lo, 1000);
  assert.equal(observation.metrics.gmv.hi, 2000);
  assert.equal(observation.metrics.qty.lo, 8);
  assert.equal(observation.metrics.videos.hi, 2);
  assert.deepEqual(observation.metrics.newOnRank, { lo: 1, hi: 1, raw: '是' });
  assert.equal(observation.metrics.rank.lo, 3);
  assert.equal(observation.metrics.rankChange.lo, null);
  assert.equal(observation.metrics.rankChange.raw, '首次上榜');
  // 商品价格带只用于展示，未写入客单价。
  assert.equal(observation.metrics.price.lo, null);
  assert.equal(observation.metrics.price.hi, null);
});

test('多个真实窗口各一条观测，没有窗口绝不创造', () => {
  const row: FixtureRow = {
    ...baseRow,
    windows: {
      realtime: realtimeWindow(),
      day: realtimeWindow({
        window: { ...PERIOD, label: '昨日', begin: '2026-12-13', end: '2026-12-13' },
      }),
    },
  };
  const observations = buildHistoryObservations(
    Engine.parseCSV(csvOf([row]), 'x.csv'),
  );
  assert.deepEqual(
    observations.map((item) => item.scope.windowKey),
    ['realtime', 'day'],
  );
  assert.deepEqual(
    observations.map((item) => item.businessDate),
    ['2026-12-14', '2026-12-13'],
  );

  const withoutWindows = {
    mode: 'import',
    name: 'x.csv',
    rows: [{ name: '真实商品', productId: '7123456789012345678' }],
    rawCount: 1,
  };
  assert.equal(buildHistoryObservations(withoutWindows).length, 0);
  const inspection = inspectHistoryData(withoutWindows);
  assert.equal(inspection.observations.length, 0);
  assert.ok(inspection.blockers.length > 0);
});

test('采集完成时间与统计结束时间都不升级为采集时点', () => {
  const parsed = Engine.parseCSV(csvOf([baseRow]), 'x.csv');
  const withCollection = {
    ...parsed,
    collection: {
      source: 'compass',
      categoryLabel: '智能家居 / 家装建材',
      date: '2026-12-12',
      finishedAt: '2026-12-12T18:30:00+08:00',
      complete: true,
      reports: [],
    },
  };
  const [observation] = buildHistoryObservations(withCollection);
  assert.equal(observation.collectedAt, null);
  assert.equal(observation.timePrecision, 'date');
  // 窗口真实截止日期优先于 collection.date。
  assert.equal(observation.businessDate, '2026-12-14');
});

test('显式虚构来源一律 synthetic 并拒绝归档', async () => {
  const demo = Engine.demo('2026-12-14');
  assert.equal(inspectHistoryData(demo).evidence, 'synthetic');
  await assert.rejects(
    () => buildHistoryArchive(demo, 'current'),
    /虚构|演示/,
  );

  const sample = Engine.parseCSV(Engine.acceptanceSampleCsv(), 'SYN.csv');
  const sampleInspection = inspectHistoryData(sample);
  assert.equal(sampleInspection.evidence, 'synthetic');
  await assert.rejects(() => buildHistoryArchive(sample, 'history'), /虚构/);

  // 仅商品名含「测试」不构成虚构来源。
  const named = Engine.parseCSV(
    csvOf([{ ...baseRow, name: '测试款收纳盒（真实在售）' }]),
    'x.csv',
  );
  assert.equal(inspectHistoryData(named).evidence, 'business');
});

test('稳定指纹：内容相同即使文件名与行序不同也一致，指标变化则不同', async () => {
  const second: FixtureRow = {
    ...baseRow,
    productId: '7123456789012345679',
    name: '真实商品二',
    windows: { realtime: realtimeWindow({ rank: 9 }) },
  };
  const first = await buildHistoryArchive(
    Engine.parseCSV(csvOf([baseRow, second]), 'a.csv'),
    'history',
  );
  const reorder = await buildHistoryArchive(
    Engine.parseCSV(csvOf([second, baseRow]), 'b_copy.csv'),
    'current',
  );
  assert.equal(first.fingerprint.length, 64);
  assert.equal(first.fingerprint, reorder.fingerprint);

  const changed = await buildHistoryArchive(
    Engine.parseCSV(csvOf([baseRow, { ...second, price: '49' }]), 'a.csv'),
    'history',
  );
  assert.notEqual(changed.fingerprint, first.fingerprint);
  assert.equal(
    await historyFingerprint(first.observations),
    first.fingerprint,
  );
});

test('口径覆盖：未确认保持待核，确认后三项齐全才 verified', async () => {
  const request = await buildHistoryArchive(
    Engine.parseCSV(csvOf([baseRow]), 'a.csv'),
    'history',
  );
  const partial = await applyHistoryOverrides(request, {
    source: '抖音电商罗盘',
    boardScope: '罗盘短视频商品榜',
    definition: '短视频每日累计',
  });
  assert.equal(partial.observations[0].scope.verification, 'pending');

  const confirmed = await applyHistoryOverrides(request, {
    source: '抖音电商罗盘',
    boardScope: '罗盘短视频商品榜',
    definition: '短视频每日累计',
    confirmScope: true,
  });
  assert.equal(confirmed.observations[0].scope.verification, 'verified');
  assert.equal(confirmed.observations[0].scope.boardScope, '罗盘短视频商品榜');
  assert.equal(confirmed.observations[0].scope.definition, '短视频每日累计');
  assert.notEqual(confirmed.fingerprint, request.fingerprint);

  const missingScope = await applyHistoryOverrides(request, {
    definition: '短视频每日累计',
    confirmScope: true,
  });
  assert.equal(missingScope.observations[0].scope.verification, 'pending');

  const dated = await applyHistoryOverrides(request, {
    businessDate: '2026-12-13',
    confirmScope: true,
  });
  assert.equal(dated.observations[0].businessDate, '2026-12-13');
  assert.equal(dated.observations[0].timePrecision, 'date');
  await assert.rejects(
    () => applyHistoryOverrides(request, { businessDate: '12/13' }),
    /业务日期/,
  );
});

test('从导出原文读取口径列，仅作预填不自动核实', () => {
  const text = [
    '商品ID,产品名称,榜单范围,统计定义,统计时区,币种,统计结束时间',
    '"7123456789012345678","真实商品","罗盘短视频商品榜","短视频每日累计","Asia/Shanghai","CNY","2026-12-08 12:00"',
  ].join('\r\n');
  const hints = readCsvScopeHints(text);
  assert.equal(hints.boardScope, '罗盘短视频商品榜');
  assert.equal(hints.definition, '短视频每日累计');
  assert.equal(hints.timeZone, 'Asia/Shanghai');
  assert.equal(hints.currency, 'CNY');
  assert.equal(hints.windowLabel, '');
  assert.equal(hints.businessDate, '2026-12-08');
});
