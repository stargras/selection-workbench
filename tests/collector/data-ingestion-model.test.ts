import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCsvIngestionSteps,
  buildIngestionSteps,
  shopAuthorized,
  type IngestionStep,
} from '../../client/src/pages/selection-workbench/data-ingestion-model.ts';
import {
  dataIngestionBridge,
  publishDataIngestion,
  type DataIngestionSnapshot,
  type IngestionPhase,
} from '../../client/src/pages/selection-workbench/data-ingestion-bridge.ts';
import type {
  ShopBrowserSnapshot,
  ShopBrowserState,
  ShopBrowserStatus,
} from '../../client/src/pages/selection-workbench/collector/shop-browser-types.ts';

function status(state: ShopBrowserState, shopName = '甲店'): ShopBrowserStatus {
  return { state, shopName, category: '', windowKey: 'week', page: null };
}

function shop(overrides: Partial<ShopBrowserSnapshot> = {}): ShopBrowserSnapshot {
  return {
    connected: false,
    supported: true,
    status: null,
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

function authorized(overrides: Partial<ShopBrowserSnapshot> = {}): ShopBrowserSnapshot {
  return shop({ connected: true, status: status('authorized'), ...overrides });
}

function ingestion(
  overrides: Partial<DataIngestionSnapshot> = {},
): DataIngestionSnapshot {
  return { revision: 0, branch: 'collect', phase: 'idle', message: '', ...overrides };
}

const states = (steps: IngestionStep[]): string[] =>
  steps.map((step) => step.state);

test('准备服务只有 connected 证据才完成，否则待核并可下载', () => {
  const offline = buildIngestionSteps(shop(), ingestion());
  assert.equal(offline[0].state, 'pending');
  assert.match(offline[0].next, /下载/);
  const checking = buildIngestionSteps(shop({ checking: true }), ingestion());
  assert.equal(checking[0].state, 'active');
  const online = buildIngestionSteps(shop({ connected: true }), ingestion());
  assert.equal(online[0].state, 'done');
});

test('授权要求 supported+authorized+非过期+非空店铺名', () => {
  assert.equal(shopAuthorized(authorized()), true);
  assert.equal(shopAuthorized(authorized({ stale: true })), false);
  assert.equal(shopAuthorized(authorized({ supported: false })), false);
  assert.equal(shopAuthorized(authorized({ status: status('authorized', '  ') })), false);
  assert.equal(shopAuthorized(authorized({ status: status('detected') })), false);

  const steps = buildIngestionSteps(authorized(), ingestion());
  assert.equal(steps[2].state, 'done');
  assert.match(steps[2].detail, /甲店/);
  const expired = buildIngestionSteps(authorized({ stale: true }), ingestion());
  assert.equal(expired[2].state, 'pending');
  assert.match(expired[2].detail, /过期/);
  const detected = buildIngestionSteps(authorized({ status: status('detected') }), ingestion());
  assert.equal(detected[2].state, 'active');
  const manual = buildIngestionSteps(shop({ connected: true, busy: 'confirm' }), ingestion());
  assert.equal(manual[2].state, 'active');
});

test('采集返回不等于载入完成：received 只完成采集一步', () => {
  const received = buildIngestionSteps(
    authorized(),
    ingestion({ phase: 'received' }),
  );
  assert.equal(received[3].state, 'done');
  assert.equal(received[4].state, 'active');
  assert.match(received[4].detail, /载入/);

  const loaded = buildIngestionSteps(authorized(), ingestion({ phase: 'loaded' }));
  assert.equal(loaded[3].state, 'done');
  assert.equal(loaded[4].state, 'done');

  const busy = buildIngestionSteps(
    authorized({ busy: 'collect' }),
    ingestion({ phase: 'working' }),
  );
  assert.equal(busy[3].state, 'active');
});

test('失败与取消只作用采集阶段，不虚报载入且保留原数据', () => {
  const failed = buildIngestionSteps(
    authorized(),
    ingestion({ phase: 'failed', message: '解析失败：列不匹配' }),
  );
  assert.equal(failed[3].state, 'failed');
  assert.match(failed[3].detail, /解析失败/);
  assert.equal(failed[4].state, 'pending');
  assert.match(failed[4].detail, /原数据保留/);

  const cancelled = buildIngestionSteps(
    authorized(),
    ingestion({ phase: 'cancelled' }),
  );
  assert.equal(cancelled[3].state, 'cancelled');
  assert.equal(cancelled[4].state, 'pending');
  assert.notEqual(cancelled[4].state, 'done');
});

test('shop.loaded 作为新控制器已导入证据时，载入才算完成', () => {
  const steps = buildIngestionSteps(authorized({ loaded: true }), ingestion());
  assert.equal(steps[3].state, 'done');
  assert.equal(steps[4].state, 'done');
  const idle = buildIngestionSteps(authorized(), ingestion());
  assert.equal(idle[3].state, 'pending');
  assert.equal(idle[4].state, 'pending');
});

test('CSV 分支不推进五步采集授权，独立步骤完成', () => {
  const csv = ingestion({ branch: 'csv', phase: 'loaded' });
  const steps = buildIngestionSteps(authorized(), csv);
  assert.equal(steps[2].state, 'done');
  assert.equal(steps[3].state, 'pending');
  assert.equal(steps[4].state, 'pending');
  assert.notEqual(steps[4].state, 'done');
  assert.deepEqual(states(buildCsvIngestionSteps(csv)), ['done', 'done', 'done']);
  assert.deepEqual(
    states(buildCsvIngestionSteps(ingestion({ branch: 'csv', phase: 'received' }))),
    ['done', 'done', 'active'],
  );
  const preview = buildCsvIngestionSteps(ingestion({
    branch: 'csv', phase: 'awaiting-confirmation', message: '12 条商品待确认载入。',
  }));
  assert.deepEqual(states(preview), ['done', 'done', 'pending']);
  assert.match(preview[2].detail, /12 条商品待确认/);
  assert.doesNotMatch(preview[2].detail, /正在写入/);
  assert.match(preview[2].next, /确认载入/);
  assert.deepEqual(states(buildCsvIngestionSteps(ingestion())), [
    'pending',
    'pending',
    'pending',
  ]);
  assert.deepEqual(
    states(buildCsvIngestionSteps(ingestion({ branch: 'csv', phase: 'failed', message: '空文件' }))),
    ['failed', 'failed', 'failed'],
  );
});

test('导入状态桥只发布真实分支阶段，稳定快照且不含凭据', () => {
  const before = dataIngestionBridge.getSnapshot();
  let notified = 0;
  const unsubscribe = dataIngestionBridge.subscribe(() => {
    notified++;
  });
  publishDataIngestion({ branch: 'collect', phase: 'working', message: '采集中' });
  const working = dataIngestionBridge.getSnapshot();
  assert.equal(working.branch, 'collect');
  assert.equal(working.phase, 'working');
  assert.equal(working.message, '采集中');
  assert.equal(working.revision, before.revision + 1);
  assert.equal(notified, 1);
  publishDataIngestion({ branch: 'collect', phase: 'working', message: '采集中' });
  assert.equal(dataIngestionBridge.getSnapshot().revision, working.revision);
  assert.equal(notified, 1);
  publishDataIngestion({
    branch: 'collect',
    phase: 'unknown' as unknown as IngestionPhase,
  });
  assert.equal(dataIngestionBridge.getSnapshot().phase, 'working');
  assert.deepEqual(
    Object.keys(dataIngestionBridge.getSnapshot()).sort(),
    ['branch', 'message', 'phase', 'revision'],
  );
  unsubscribe();
});
