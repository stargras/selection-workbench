import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkDailyCollection, nextCollectionAt, nextScheduleAt, planCollection, readSchedule, readScheduleRun, rescheduleCollection,
  type CollectionSchedule, type ScheduleBlocker, type ScheduleResult, type ScheduleRun,
} from '../../client/src/pages/selection-workbench/collector/collection-schedule.ts';
import { projectCollectionMetadata } from '../../client/src/pages/selection-workbench/collector/collector-presentation.ts';
import type { ShopBrowserCollected } from '../../client/src/pages/selection-workbench/collector/shop-browser-types.ts';

(globalThis as unknown as Record<string, unknown>).window = {};
const { collectScheduledHistory } = await import('../../client/src/pages/selection-workbench/scheduled-history.ts');

const slot = Date.parse('2026-12-22T09:30:00+08:00');
const target: CollectionSchedule = {
  shopName: '甲店', category: '家具 / 桌椅', windowKey: 'realtime', maxPages: 3,
  time: '09:30', firstAt: slot, enabled: true,
};

const success: ScheduleResult = { status: 'archived', added: 1, duplicate: 0 };

function runtime() {
  let held = false;
  const state: { now: number; schedule: CollectionSchedule | null; run: ScheduleRun | null; blocker: ScheduleBlocker | null; calls: CollectionSchedule[] } = {
    now: slot, schedule: target, run: null, blocker: null, calls: [],
  };
  const tick = (perform: () => Promise<ScheduleResult> = async () => success) => checkDailyCollection({
    now: () => state.now,
    readSchedule: () => state.schedule,
    readRun: () => state.run,
    writeRun: (run) => { state.run = run; },
    tryLock: async (task) => {
      if (held) return;
      held = true;
      try { await task(); } finally { held = false; }
    },
    blocker: () => state.blocker,
    execute: async (schedule) => {
      state.calls.push(schedule);
      return perform();
    },
  });
  return { state, tick };
}

test('日程按北京时间跨日；到点前不执行，保存后不会倒补', () => {
  assert.equal(nextScheduleAt('00:05', Date.parse('2026-12-21T15:59:59Z')), Date.parse('2026-12-21T16:05:00Z'));
  assert.equal(planCollection(target, null, slot - 1), null);
  assert.deepEqual(planCollection(target, null, slot + 59_999), { at: slot, expired: false });
  assert.deepEqual(planCollection(target, null, slot + 60_000), { at: slot, expired: true });
  const tomorrow = nextScheduleAt(target.time, slot);
  assert.equal(planCollection({ ...target, firstAt: tomorrow }, null, slot + 5_000), null);
  assert.equal(planCollection({ ...target, enabled: false }, null, slot), null);
});

test('同一时点跨标签只采一次；同一天已采完仍可改到未来的时点', async () => {
  const { state, tick } = runtime();
  let complete = (_result: ScheduleResult) => {};
  const wait = new Promise<ScheduleResult>((resolve) => { complete = resolve; });
  const first = tick(() => wait);
  await tick();
  assert.deepEqual(state.calls, [target]);
  assert.deepEqual(state.run, { at: slot, status: 'running' });
  complete(success);
  await first;
  assert.deepEqual(state.run, { at: slot, ...success });
  state.now = slot + 10 * 60_000;
  state.schedule = rescheduleCollection(target, '10:00', state.now);
  assert.ok(state.schedule);
  const laterToday = Date.parse('2026-12-22T10:00:00+08:00');
  assert.equal(nextCollectionAt(state.schedule, state.run, state.now), laterToday);
  await tick();
  assert.equal(state.calls.length, 1);
  state.now = laterToday;
  await Promise.all([tick(), tick()]);
  await tick();
  assert.deepEqual(state.calls, [target, state.schedule]);
  assert.deepEqual(state.run, { at: laterToday, ...success });
  assert.equal(nextCollectionAt(state.schedule, state.run, state.now), Date.parse('2026-12-23T10:00:00+08:00'));
});

test('未到点改成今天更早的未来时间，原时点不再触发', async () => {
  const { state, tick } = runtime();
  state.now = Date.parse('2026-12-22T09:00:00+08:00');
  state.schedule = rescheduleCollection(target, '09:10', state.now);
  assert.ok(state.schedule);
  const replacement = Date.parse('2026-12-22T09:10:00+08:00');
  assert.equal(nextCollectionAt(state.schedule, null, state.now), replacement);
  await tick();
  assert.equal(state.calls.length, 0);
  state.now = replacement;
  await tick();
  state.now = slot;
  await tick();
  assert.deepEqual(state.calls, [state.schedule]);
});

test('错过旧时点后仍可改到同一天；改到过去或暂停时不补采、不自动启用', async () => {
  const { state, tick } = runtime();
  state.now = slot + 60_000;
  await tick();
  assert.equal(state.run?.status, 'missed');
  const paused = { ...target, enabled: false };
  const past = rescheduleCollection(paused, '08:15', state.now);
  assert.deepEqual(past, { ...paused, time: '08:15', firstAt: Date.parse('2026-12-23T08:15:00+08:00') });
  assert.equal(planCollection(past, state.run, Date.parse('2026-12-23T08:15:00+08:00')), null);
  assert.equal(rescheduleCollection(target, '09:30', state.now), null);
  assert.equal(rescheduleCollection(target, '25:00', state.now), null);
  state.schedule = rescheduleCollection(target, '09:45', state.now);
  assert.ok(state.schedule);
  state.now = state.schedule.firstAt;
  await tick();
  assert.deepEqual(state.calls, [state.schedule]);
});

test('运行中保存新时间不会中断原任务，也不并发启动新的时点', async () => {
  const { state, tick } = runtime();
  let finish = () => {};
  const wait = new Promise<ScheduleResult>((resolve) => { finish = () => resolve(success); });
  const first = tick(() => wait);
  state.schedule = rescheduleCollection(target, '09:35', slot + 60_000);
  assert.ok(state.schedule);
  state.now = state.schedule.firstAt;
  await tick();
  assert.deepEqual(state.calls, [target]);
  assert.deepEqual(state.run, { at: slot, status: 'running' });
  finish();
  await first;
  await tick();
  assert.deepEqual(state.calls, [target, state.schedule]);
  assert.deepEqual(state.run, { at: state.now, ...success });
});

test('掉线、未授权、切店和忙碌都不抢占；到点后错过只记状态不补采', async () => {
  for (const blocker of ['service', 'authorization', 'shop', 'busy'] as const) {
    const { state, tick } = runtime();
    state.blocker = blocker;
    await tick();
    assert.equal(state.run, null);
    state.now += 60_000;
    await tick();
    assert.deepEqual(state.run, { at: slot, status: 'missed', blocker });
    state.blocker = null;
    await tick();
    assert.equal(state.calls.length, 0);
  }
});

test('页面中断后不把运行中当作成功，也不会重启同一个时段', async () => {
  const { state, tick } = runtime();
  state.run = { at: slot, status: 'running' };
  await tick();
  assert.deepEqual(state.run, { at: slot, status: 'interrupted' });
  assert.equal(state.calls.length, 0);
});

test('持久化保留明确的「全部」路径，拒绝未选择类目和非法时间', () => {
  assert.deepEqual(readSchedule(JSON.stringify({ ...target, token: 'fixture-only' })), target);
  const category = '家具 / 桌椅 / 全部';
  assert.deepEqual(readSchedule(JSON.stringify({ ...target, category })), { ...target, category });
  assert.equal(readSchedule(JSON.stringify({ ...target, category: '' })), null);
  assert.equal(readSchedule(JSON.stringify({ ...target, time: '24:00' })), null);
  assert.equal(readScheduleRun(JSON.stringify({ at: slot, status: 'archived', added: -1, duplicate: 0 })), null);
});

function realisticFixture(category = target.category, windowKey: 'realtime' | 'day' = 'realtime'): ShopBrowserCollected {
  const date = '2026-12-21';
  const period = { begin: date, end: date, label: '今日实时', key: windowKey, timezone: 'Asia/Shanghai' };
  const csv = [
    ['商品ID', '产品名称', '产品所属类目', '罗盘窗口数据', '选品来源'],
    ['7123456789012345678', '样本桌椅', category, JSON.stringify({ [windowKey]: { rank: 1, window: period, rankCategory: category } }), '抖音电商罗盘'],
  ].map((row) => row.map((value) => '"' + value.replace(/"/gu, '""') + '"').join(',')).join('\n');
  return {
    name: '罗盘短视频榜', csv,
    collection: {
      source: 'compass', categoryKey: '', categoryLabel: category, windows: [target.windowKey],
      date, finishedAt: '2026-12-22T09:31:00+08:00', scopeNote: '',
      metadata: projectCollectionMetadata({ shopName: target.shopName, date, complete: true }),
    },
  };
}

test('只申请固定范围，并沿真实业务日写入同一个历史合同；不把计划或完成时间冒充观测时刻', async () => {
  const active = new AbortController();
  const result = await collectScheduledHistory(target, active.signal, async (request, shop, signal) => {
    assert.deepEqual(request, { category: target.category, windowKey: target.windowKey, maxPages: target.maxPages });
    assert.equal(shop, target.shopName);
    assert.equal(signal, active.signal);
    return realisticFixture();
  }, async (request, signal) => {
    assert.equal(signal, active.signal);
    assert.equal(request.provenance, 'current');
    assert.equal(request.observations[0].businessDate, '2026-12-21');
    assert.equal(request.observations[0].collectedAt, null);
    assert.equal(request.observations[0].productId, '7123456789012345678');
    return { batchIds: ['stored'], status: 'complete', addedSnapshots: 1, duplicateSnapshots: 0 };
  }, assert.fail);
  assert.deepEqual(result, success);
});

test('定时采集按原样发送「全部」，接受官网的同范围写法且不改实际历史类目', async () => {
  const schedule = { ...target, category: target.category + ' / 全部' };
  const signal = new AbortController().signal;
  for (const reported of [schedule.category, target.category]) {
    const result = await collectScheduledHistory(schedule, signal, async (request) => {
      assert.equal(request.category, schedule.category);
      return realisticFixture(reported);
    }, async (request) => {
      assert.equal(request.observations[0].scope.category, reported);
      return { batchIds: ['stored'], status: 'complete', addedSnapshots: 1, duplicateSnapshots: 0 };
    }, assert.fail);
    assert.deepEqual(result, success);
  }
  let writes = 0;
  const wrong = await collectScheduledHistory(schedule, signal, async () => realisticFixture(target.category + ' / 办公椅'), async () => {
    writes += 1;
    throw new Error('不应写入错类目');
  }, () => undefined);
  assert.deepEqual(wrong, { status: 'archiveFailed' });
  assert.equal(writes, 0);
});

test('错类目、错窗口、采集失败或回执无效不能显示已入库', async () => {
  const active = new AbortController();
  const errors: unknown[] = [];
  let writes = 0;
  const noWrite = async () => {
    writes += 1;
    throw new Error('not expected');
  };
  const onError = (error: unknown) => { errors.push(error); };
  for (const result of [realisticFixture('办公 / 桌椅'), realisticFixture(target.category, 'day')]) {
    assert.deepEqual(await collectScheduledHistory(target, active.signal, async () => result, noWrite, onError), { status: 'archiveFailed' });
  }
  assert.deepEqual(await collectScheduledHistory(target, active.signal, async () => { throw new Error('offline'); }, noWrite, onError), { status: 'collectionFailed' });
  assert.equal(writes, 0);
  assert.deepEqual(await collectScheduledHistory(target, active.signal, async () => realisticFixture(), async () => {
    return { batchIds: [], status: 'complete', addedSnapshots: 0, duplicateSnapshots: 0 };
  }, onError), { status: 'archiveFailed' });
  assert.equal(errors.length, 4);
});
