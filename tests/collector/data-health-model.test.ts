import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDataHealth,
  type HealthInput,
} from '../../client/src/pages/selection-workbench/data-health-model.ts';
import type { Candidate } from '../../client/src/pages/selection-workbench/recommendation-model.ts';

function item(
  id: string,
  week: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
): Candidate {
  return {
    row: {
      name: `商品${id}`,
      source: '抖音电商罗盘',
      sourceKey: '抖音电商罗盘',
      productId: id,
      store: '甲店',
      compassWindows: { week: { qty: { lo: 10, hi: 10 }, ...week } },
      ...extra,
    },
  };
}

function periodItem(
  id: string,
  window: 'realtime' | 'day' | 'week' | 'month',
  begin: string,
  end: string,
): Candidate {
  return {
    row: {
      name: `商品${id}`,
      source: '抖音电商罗盘',
      sourceKey: '抖音电商罗盘',
      productId: id,
      compassWindows: {
        [window]: {
          qty: { lo: 1, hi: 1 },
          window: { label: '窗口', begin, end },
        },
      },
    },
  };
}

function input(overrides: Partial<HealthInput> = {}): HealthInput {
  return {
    data: { mode: 'enterprise', name: '罗盘采集.csv', rows: [], skipped: 0, duplicates: 0 },
    items: [],
    window: 'week',
    now: '2026-12-14T10:00:00+08:00',
    ...overrides,
  };
}

test('无数据与无元数据：条数为0，批次时间与过期判断待核', () => {
  const health = buildDataHealth(input());
  assert.deepEqual(health.sources, []);
  assert.deepEqual(health.shops, []);
  assert.equal(health.batchTime, null);
  assert.equal(health.rawCount, 0);
  assert.equal(health.validCount, 0);
  assert.equal(health.windowValidCount, 0);
  assert.equal(health.missingWindowCount, 0);
  assert.equal(health.stale, null);
  assert.deepEqual(health.periods, []);
  assert.deepEqual(health.missingMetrics, { gmv: 0, qty: 0, clicks: 0, videos: 0 });
  assert.match(health.completeness, /待核/);
});

test('只读取真实元数据，不用导入时间伪造批次或原始条数', () => {
  const health = buildDataHealth(
    input({ data: { mode: 'import', name: 'x.csv' }, items: [item('a')] }),
  );
  assert.equal(health.batchTime, null);
  assert.equal(health.rawCount, null);
  assert.equal(health.validCount, 1);
  assert.deepEqual(health.sources, ['抖音电商罗盘']);
  assert.deepEqual(health.shops, ['甲店']);
  assert.ok(health.warnings.some((warning) => warning.includes('原始条数待核')));
});

test('原始条数取 rows+skipped+duplicates，缺一项即未知', () => {
  const complete = buildDataHealth(
    input({
      data: { rows: [1, 2, 3], skipped: 1, duplicates: 2 },
      items: [item('a')],
    }),
  );
  assert.equal(complete.rawCount, 6);
  const partial = buildDataHealth(
    input({ data: { rows: [1, 2, 3], skipped: 1 }, items: [item('a')] }),
  );
  assert.equal(partial.rawCount, null);
  const declared = buildDataHealth(
    input({ data: { rows: [1], rawCount: 9 }, items: [item('a')] }),
  );
  assert.equal(declared.rawCount, 9);
});

test('真实批次时间优先采集完成时间，其次采集日期', () => {
  const finished = buildDataHealth(
    input({
      data: {
        rows: [],
        collection: { source: 'compass', date: '2026-12-13', finishedAt: '2026-12-13T23:10:00+08:00' },
      },
    }),
  );
  assert.equal(finished.batchTime, '2026-12-13T23:10:00+08:00');
  const dateOnly = buildDataHealth(
    input({ data: { rows: [], collection: { date: '2026-12-13' } } }),
  );
  assert.equal(dateOnly.batchTime, '2026-12-13');
});

test('窗口缺失计入待核且不借其他窗口', () => {
  const monthOnly: Candidate = {
    row: {
      name: '月度商品',
      source: '抖音电商罗盘',
      sourceKey: '抖音电商罗盘',
      productId: 'month',
      compassWindows: { month: { qty: { lo: 5, hi: 5 } } },
    },
  };
  const health = buildDataHealth(input({ items: [item('a'), monthOnly] }));
  assert.equal(health.validCount, 2);
  assert.equal(health.windowValidCount, 1);
  assert.equal(health.missingWindowCount, 1);
  assert.equal(health.stale, null);
  assert.ok(health.warnings.some((warning) => warning.includes('窗口')));
});

test('指标缺失按项计数，缺数不当0', () => {
  const full = item('full', {
    gmv: { lo: 0, hi: 0 },
    clicks: { lo: 0, hi: 0 },
    videos: { lo: 0, hi: 0 },
  });
  const health = buildDataHealth(
    input({ items: [item('only-qty'), full] }),
  );
  assert.deepEqual(health.missingMetrics, { gmv: 1, qty: 0, clicks: 1, videos: 1 });
});

test('窗口起止日期来自所选窗口，缺日期则待核不推算', () => {
  const health = buildDataHealth(input({ items: [item('a')] }));
  assert.equal(health.periods.length, 1);
  assert.equal(health.periods[0].begin, '');
  assert.equal(health.periods[0].valid, false);
  assert.equal(health.stale, null);
  assert.ok(health.warnings.some((warning) => warning.includes('起止日期')));
});

test('真实日期过期：week 早于昨日为过期，昨日当天不算', () => {
  const stale = buildDataHealth(
    input({ items: [periodItem('a', 'week', '2026-12-04', '2026-12-10')] }),
  );
  assert.equal(stale.stale, true);
  assert.ok(stale.warnings.some((warning) => warning.includes('2026-12-10')));
  const fresh = buildDataHealth(
    input({ items: [periodItem('a', 'week', '2026-12-07', '2026-12-13')] }),
  );
  assert.equal(fresh.stale, false);
  assert.deepEqual(fresh.warnings, []);
  const realtimeStale = buildDataHealth(
    input({ window: 'realtime', items: [periodItem('a', 'realtime', '2026-12-13', '2026-12-13')] }),
  );
  assert.equal(realtimeStale.stale, true);
  const realtimeFresh = buildDataHealth(
    input({ window: 'realtime', items: [periodItem('a', 'realtime', '2026-12-14', '2026-12-14')] }),
  );
  assert.equal(realtimeFresh.stale, false);
});

test('过期判断按业务上海日期，不受 UTC 日期影响', () => {
  const health = buildDataHealth(
    input({
      now: '2026-12-14T00:30:00+08:00',
      items: [periodItem('a', 'week', '2026-12-07', '2026-12-13')],
    }),
  );
  assert.equal(health.stale, false);
  const offset = buildDataHealth(
    input({
      now: '2026-12-13T20:30:00Z',
      items: [periodItem('a', 'week', '2026-12-07', '2026-12-13')],
    }),
  );
  assert.equal(offset.stale, false);
});

test('完整性只认真实 complete/bounded/reports', () => {
  const complete = buildDataHealth(
    input({
      data: {
        rows: [],
        metadata: { complete: true, bounded: false, reports: [{ fullRankCovered: true }] },
      },
    }),
  );
  assert.match(complete.completeness, /^完整/);
  const bounded = buildDataHealth(
    input({ data: { rows: [], metadata: { complete: true, bounded: true } } }),
  );
  assert.match(bounded.completeness, /^有限范围/);
  const unfinished = buildDataHealth(
    input({ data: { rows: [], metadata: { complete: false } } }),
  );
  assert.match(unfinished.completeness, /待核/);
  const unknown = buildDataHealth(
    input({ data: { rows: [], metadata: { complete: true } } }),
  );
  assert.match(unknown.completeness, /待核/);
});

test('接入白名单 collection 的店铺与完整性用于健康条，不把全量免责误认截断', () => {
  const health = buildDataHealth(input({
    data: {
      rows: [],
      collection: {
        source: 'compass', shopName: '元数据店铺', complete: true, bounded: false,
        scopeNote: '所选范围已覆盖；不代表罗盘全量数据。',
        reports: [{ fullRankCovered: true }],
      },
    },
  }));
  assert.deepEqual(health.shops, ['元数据店铺']);
  assert.deepEqual(health.sources, ['compass']);
  assert.match(health.completeness, /^完整/);
});

test('已知文件导入只说明接入来源，不伪造上游来源', () => {
  const health = buildDataHealth(input({ data: { mode: 'import', name: 'test.csv', rows: [] } }));
  assert.match(health.sources[0], /文件导入.*上游来源待核/);
});

test('店铺取所选窗口真实 shopName，其次旧 store 字段', () => {
  const health = buildDataHealth(
    input({
      items: [
        item('a', { rankProduct: { shopName: '乙店' } }),
        item('b', {}, { store: '丙店' }),
      ],
    }),
  );
  assert.deepEqual(health.shops, ['乙店', '丙店']);
});
