import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCsvIngestionSteps,
  buildIngestionSteps,
  type IngestionStep,
} from '../../client/src/pages/selection-workbench/data-ingestion-model.ts';
import {
  dataIngestionBridge,
  publishDataIngestion,
} from '../../client/src/pages/selection-workbench/data-ingestion-bridge.ts';
import { projectCollectionMetadata } from '../../client/src/pages/selection-workbench/collector/collector-presentation.ts';
import type {
  ShopBrowserSnapshot,
  ShopBrowserState,
  ShopBrowserStatus,
} from '../../client/src/pages/selection-workbench/collector/shop-browser-types.ts';

// data-source 在模块加载时挂 window.WorkbenchData，先准备最小的浏览器桩。
(globalThis as unknown as Record<string, unknown>).window = {};
const { Engine } = await import(
  '../../client/src/pages/selection-workbench/engine.ts'
);
const { WorkbenchSource, collectionScope } = await import(
  '../../client/src/pages/selection-workbench/data-source.ts'
);

function status(state: ShopBrowserState, shopName = '甲店'): ShopBrowserStatus {
  return { state, shopName, category: '餐饮厨具', windowKey: 'week', page: null };
}

function shop(overrides: Partial<ShopBrowserSnapshot> = {}): ShopBrowserSnapshot {
  return {
    connected: true,
    supported: true,
    status: status('authorized'),
    stale: false,
    checking: false,
    polling: false,
    busy: null,
    error: '',
    notice: '',
    loaded: false,
    categories: [],
    categoriesLoading: false,
    categoriesError: '',
    ...overrides,
  };
}

const authorizedShop = (): ShopBrowserSnapshot => shop();

const states = (steps: IngestionStep[]): string[] =>
  steps.map((step) => step.state);

function resetBridge(): void {
  // 让每个用例从真实分支/阶段的已知起点开始。
  publishDataIngestion({ branch: 'collect', phase: 'idle', message: '' });
  publishDataIngestion({ branch: 'csv', phase: 'idle', message: '' });
}

test('采集返回只到 received：唯一 setData 成功后才发布 loaded', () => {
  resetBridge();
  const base = authorizedShop();

  publishDataIngestion({ branch: 'collect', phase: 'working', message: '已开始采集' });
  const working = buildIngestionSteps(base, dataIngestionBridge.getSnapshot());
  assert.equal(working[3].state, 'active');
  assert.equal(working[4].state, 'pending');

  publishDataIngestion({ branch: 'collect', phase: 'received', message: '已取得结果' });
  const received = buildIngestionSteps(base, dataIngestionBridge.getSnapshot());
  assert.equal(received[3].state, 'done');
  assert.equal(received[4].state, 'active');
  assert.notEqual(received[4].state, 'done');
  assert.match(received[4].detail, /载入/);

  publishDataIngestion({ branch: 'collect', phase: 'loaded', message: '已载入 12 条' });
  const loaded = buildIngestionSteps(base, dataIngestionBridge.getSnapshot());
  assert.equal(loaded[3].state, 'done');
  assert.equal(loaded[4].state, 'done');
  assert.match(loaded[4].detail, /已载入工作台/);
});

test('采集失败与取消保留原数据，且不被当作载入成功', () => {
  resetBridge();
  publishDataIngestion({
    branch: 'collect',
    phase: 'failed',
    message: '解析失败：列不匹配；工作台原数据保留。',
  });
  const failed = buildIngestionSteps(authorizedShop(), dataIngestionBridge.getSnapshot());
  assert.equal(failed[3].state, 'failed');
  assert.match(failed[3].detail, /解析失败/);
  assert.equal(failed[4].state, 'pending');
  assert.match(failed[4].detail, /原数据保留/);

  publishDataIngestion({
    branch: 'collect',
    phase: 'cancelled',
    message: '已取消采集；工作台原数据保留。',
  });
  const cancelled = buildIngestionSteps(authorizedShop(), dataIngestionBridge.getSnapshot());
  assert.equal(cancelled[3].state, 'cancelled');
  assert.equal(cancelled[4].state, 'pending');
  assert.notEqual(cancelled[4].state, 'done');
  assert.match(cancelled[4].detail, /原数据保留/);
});

test('CSV 失败/取消与店铺五步相互独立', () => {
  resetBridge();
  publishDataIngestion({ branch: 'csv', phase: 'failed', message: '空文件' });

  const shopSteps = buildIngestionSteps(authorizedShop(), dataIngestionBridge.getSnapshot());
  assert.equal(shopSteps[3].state, 'pending');
  assert.equal(shopSteps[4].state, 'pending');
  assert.deepEqual(states(buildCsvIngestionSteps(dataIngestionBridge.getSnapshot())), [
    'failed',
    'failed',
    'failed',
  ]);

  publishDataIngestion({ branch: 'csv', phase: 'cancelled', message: '已取消' });
  assert.deepEqual(states(buildCsvIngestionSteps(dataIngestionBridge.getSnapshot())), [
    'cancelled',
    'cancelled',
    'cancelled',
  ]);

  publishDataIngestion({ branch: 'csv', phase: 'working', message: '正在解析' });
  assert.deepEqual(states(buildCsvIngestionSteps(dataIngestionBridge.getSnapshot())), [
    'active',
    'active',
    'pending',
  ]);

  publishDataIngestion({ branch: 'csv', phase: 'received', message: '解析通过' });
  assert.deepEqual(states(buildCsvIngestionSteps(dataIngestionBridge.getSnapshot())), [
    'done',
    'done',
    'active',
  ]);
  assert.equal(buildIngestionSteps(authorizedShop(), dataIngestionBridge.getSnapshot())[4].state, 'pending');

  publishDataIngestion({ branch: 'csv', phase: 'loaded', message: '已载入' });
  assert.deepEqual(states(buildCsvIngestionSteps(dataIngestionBridge.getSnapshot())), [
    'done',
    'done',
    'done',
  ]);
  // CSV loaded 不能把店铺五步的“载入完成”标成完成。
  assert.notEqual(
    buildIngestionSteps(authorizedShop(), dataIngestionBridge.getSnapshot())[4].state,
    'done',
  );
});

const REPORT = {
  windowKey: 'week',
  categoryName: '餐饮厨具',
  begin: '2026-11-27',
  end: '2026-12-03',
  window: { begin: '2026-11-27', end: '2026-12-03' },
  truncated: false,
  fullRankCovered: true,
  stopReason: 'rank_exhausted',
  startPage: 1,
};

const adapterCollection = () => ({
  source: 'compass',
  categoryKey: 'kitchen-42',
  categoryLabel: '智能家居 / 餐饮厨具',
  windows: ['week', 'unsupported'],
  date: '2026-12-03',
  finishedAt: '2026-12-03T10:00:00Z',
  scopeNote: '仅覆盖本次采集范围。',
  token: 'SECRET-TOKEN',
  endpoint: 'http://127.0.0.1:8766',
  authorization: 'Bearer SECRET-TOKEN',
  metadata: {
    shopName: '甲店',
    complete: true,
    bounded: false,
    warnings: ['1 个窗口缺少类目名'],
    date: '2026-12-03',
    finishedAt: '2026-12-03T10:00:00Z',
    token: 'SECRET-TOKEN',
    endpoint: 'http://127.0.0.1:8766',
    reports: [
      { ...REPORT, token: 'SECRET-TOKEN', authorization: 'Bearer SECRET-TOKEN' },
    ],
  },
});

test('采集元数据只按白名单进入数据集，凭据与端点被剔除', () => {
  const scope = collectionScope(adapterCollection());
  assert.ok(scope);
  assert.deepEqual(
    Object.keys(scope).sort(),
    [
      'bounded',
      'categoryKey',
      'categoryLabel',
      'complete',
      'date',
      'finishedAt',
      'reports',
      'scopeNote',
      'shopName',
      'source',
      'warnings',
      'windows',
    ],
  );
  assert.equal(scope.complete, true);
  assert.equal(scope.bounded, false);
  assert.equal(scope.shopName, '甲店');
  assert.deepEqual(scope.reports?.[0], REPORT);
  assert.deepEqual(
    Object.keys(scope.reports?.[0] ?? {}).sort(),
    [
      'begin',
      'categoryName',
      'end',
      'fullRankCovered',
      'startPage',
      'stopReason',
      'truncated',
      'window',
      'windowKey',
    ],
  );
  const serialized = JSON.stringify(scope);
  assert.doesNotMatch(serialized, /SECRET-TOKEN|Bearer|127\.0\.0\.1/);
});

test('无元数据的旧适配器结果保持原字段，不凭空补完整性或时间', () => {
  assert.deepEqual(
    collectionScope({
      source: 'compass',
      date: '2026-12-03',
      finishedAt: '2026-12-03T10:00:00Z',
      scopeNote: 'n',
      token: 'SECRET-TOKEN',
    }),
    {
      source: 'compass',
      categoryKey: '',
      categoryLabel: '',
      windows: [],
      date: '2026-12-03',
      finishedAt: '2026-12-03T10:00:00Z',
      scopeNote: 'n',
    },
  );
  assert.equal(collectionScope({ source: 'other' }), undefined);
});

test('projectCollectionMetadata 逐字段白名单：报告里的额外字段也不透传', () => {
  const projected = projectCollectionMetadata({
    shopName: ' 甲店 ',
    token: 'SECRET-TOKEN',
    endpoint: 'http://127.0.0.1:8766',
    warnings: ['可核对提示', 5],
    reports: [
      {
        categoryName: '餐饮厨具',
        token: 'SECRET-TOKEN',
        window: '周榜',
        begin: '2026-12-01',
      },
    ],
  });
  assert.equal(projected.shopName, '甲店');
  assert.equal(projected.complete, null);
  assert.equal(projected.bounded, null);
  assert.deepEqual(projected.warnings, ['可核对提示']);
  assert.equal(projected.reports.length, 1);
  assert.equal(projected.reports[0].categoryName, '餐饮厨具');
  assert.equal(projected.reports[0].windowKey, '');
  assert.deepEqual(projected.reports[0].window, { begin: '', end: '' });
  assert.doesNotMatch(JSON.stringify(projected), /SECRET-TOKEN|127\.0\.0\.1/);
});

test('归档窗口接受官方键和旧键，不把展示标签当作同口径证据', () => {
  const metadata = projectCollectionMetadata({
    reports: [
      { window: 'week' }, { windowKey: 'day', window: 'week' },
      { windowKey: '近七日', window: 'month' }, { window: '周榜' },
    ],
  });
  assert.deepEqual(metadata.reports.map((report) => report.windowKey), ['week', 'day', 'month', '']);
});

test('rawCount 是物理数据行数：合并与跳过不改变原始条数', () => {
  const csv =
    '商品名称,商品ID,客单价\n同款A,1001,10\n同款A,1001,12\n,1002,0\n同款B,1003,20';
  const data = Engine.parseCSV(csv, 'raw.csv');
  assert.equal(data.rawCount, 4);
  assert.equal(data.rows.length, 2);
  assert.equal(data.duplicates, 1);
  assert.equal(data.skipped, 1);
});

test('唯一 loader 同时保留 rawCount 与真实采集元数据', async () => {
  const collection = adapterCollection();
  const detach = WorkbenchSource.register({
    version: 1,
    load: async () => ({
      name: '模拟采集结果',
      csv: '商品名称,商品ID,客单价\n锅,1,88\n铲,2,66',
      collection,
    }),
  });
  try {
    const data = await WorkbenchSource.load(undefined as never);
    assert.equal(data.mode, 'enterprise');
    assert.equal(data.rawCount, 2);
    assert.equal(data.collection?.shopName, '甲店');
    assert.equal(data.collection?.complete, true);
    assert.equal(data.collection?.bounded, false);
    assert.equal(data.collection?.date, '2026-12-03');
    assert.equal(data.collection?.finishedAt, '2026-12-03T10:00:00Z');
    assert.equal(data.collection?.reports?.[0]?.categoryName, '餐饮厨具');
    assert.doesNotMatch(JSON.stringify(data.collection), /SECRET-TOKEN|Bearer|127\.0\.0\.1/);
  } finally {
    detach();
  }
});
