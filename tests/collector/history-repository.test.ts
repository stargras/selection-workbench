import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BASE_BATCH_WRITE_LIMIT } from '../../server/modules/selection-history/history-config.ts';
import {
  chunkRecords,
  planAddChunks,
  readWriteReceipt,
  writeChunkToken,
} from '../../server/modules/selection-history/history-write-guard.ts';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SCOPE_KEY = JSON.stringify([
  '抖音电商罗盘',
  '短视频每日累计',
  'realtime',
  '智能家居 / 家装建材',
  '罗盘短视频商品榜',
  'CNY',
  'Asia/Shanghai',
]);

type WriteRecord = Record<string, unknown>;

function snapshotRecord(index: number, overrides: WriteRecord = {}): WriteRecord {
  return {
    快照ID: `hs_${index}`,
    批次ID: 'csv-2026-12-14',
    商品ID: `36123456789012${String(index).padStart(5, '0')}`,
    可比口径键: SCOPE_KEY,
    GMV原文: '100-200',
    GMV下界: 100,
    GMV上界: 200,
    ...overrides,
  };
}

function signalRecord(index: number, overrides: WriteRecord = {}): WriteRecord {
  return {
    信号ID: `hg_${index}`,
    商品ID: `36123456789012${String(index).padStart(5, '0')}`,
    指标: 'gmv',
    可比口径键: SCOPE_KEY,
    方向: '上升',
    ...overrides,
  };
}

function payloadOf(chunk: { records: WriteRecord[] }): string {
  return JSON.stringify(chunk.records);
}

test('同批分块重试：相同内容同 token，剩余集合不复用旧分块 token', () => {
  const seed = 'snapshots:csv-2026-12-14';
  const records = Array.from(
    { length: BASE_BATCH_WRITE_LIMIT * 2 + 37 },
    (_, index: number) => snapshotRecord(index),
  );
  const first = planAddChunks('snapshots', records, seed);
  assert.equal(first.length, 3);
  for (const chunk of first) {
    assert.match(chunk.clientToken, UUID_V4);
    assert.equal(chunk.records.length, chunk === first[2] ? 37 : BASE_BATCH_WRITE_LIMIT);
  }

  assert.deepEqual(
    planAddChunks('snapshots', records, seed).map((chunk) => chunk.clientToken),
    first.map((chunk) => chunk.clientToken),
  );

  const remaining = records.slice(BASE_BATCH_WRITE_LIMIT);
  const retry = planAddChunks('snapshots', remaining, seed);
  assert.equal(retry.length, 2);
  assert.equal(retry[0].clientToken, first[1].clientToken);
  assert.equal(retry[1].clientToken, first[2].clientToken);
  assert.notEqual(retry[0].clientToken, first[0].clientToken);
  assert.notEqual(payloadOf(retry[0]), payloadOf(first[0]));

  const seen = new Map<string, string>();
  for (const chunk of [...first, ...retry]) {
    const owner = seen.get(chunk.clientToken);
    if (owner) assert.equal(owner, payloadOf(chunk));
    seen.set(chunk.clientToken, payloadOf(chunk));
  }
});

test('signals 同 scope/date 换分块集合即换 token，不复用旧 token', () => {
  const seed = `signals:${SCOPE_KEY}:2026-12-14`;
  const records = Array.from(
    { length: BASE_BATCH_WRITE_LIMIT + 20 },
    (_, index: number) => signalRecord(index),
  );
  const first = planAddChunks('signals', records, seed);
  assert.equal(first.length, 2);
  assert.notEqual(first[0].clientToken, first[1].clientToken);

  const shrunk = planAddChunks('signals', records.slice(10, BASE_BATCH_WRITE_LIMIT), seed);
  assert.equal(shrunk.length, 1);
  assert.notEqual(shrunk[0].clientToken, first[0].clientToken);
  assert.notEqual(shrunk[0].clientToken, first[1].clientToken);

  const grown = planAddChunks('signals', [...records, signalRecord(9999)], seed);
  assert.equal(grown[0].clientToken, first[0].clientToken);
  assert.notEqual(grown[1].clientToken, first[1].clientToken);
});

test('不同表/内容变化 token 不同，顺序稳定且合法 UUIDv4', () => {
  const records = [snapshotRecord(1), snapshotRecord(2)];
  const snapshotToken = writeChunkToken('snapshots', records, 'seed');
  assert.match(snapshotToken, UUID_V4);

  assert.notEqual(writeChunkToken('signals', records, 'seed'), snapshotToken);
  assert.notEqual(writeChunkToken('batches', records, 'seed'), snapshotToken);
  assert.notEqual(
    writeChunkToken('snapshots', [snapshotRecord(1, { GMV下界: 101 })], 'seed'),
    writeChunkToken('snapshots', [snapshotRecord(1)], 'seed'),
  );
  assert.notEqual(
    writeChunkToken('snapshots', [...records].reverse(), 'seed'),
    snapshotToken,
  );

  const chunk = planAddChunks('signals', [signalRecord(7)], 'seed')[0];
  assert.equal(
    chunk.clientToken,
    writeChunkToken('signals', [signalRecord(7)], 'seed'),
  );
  assert.equal(chunk.clientToken, planAddChunks('signals', [signalRecord(7)], 'seed')[0].clientToken);
});

test('回执空/缺项/条数不符/无 ID/重复 ID 一律拒绝', () => {
  const rejected: Array<[unknown, number]> = [
    [null, 1],
    [undefined, 1],
    ['ok', 1],
    [[{ id: 'rec_a' }], 1],
    [{}, 1],
    [{ records: null }, 1],
    [{ records: {} }, 1],
    [{ records: [] }, 1],
    [{ records: [{ id: 'rec_a' }] }, 2],
    [{ records: [{ id: 'rec_a' }, { id: 'rec_b' }, { id: 'rec_c' }] }, 2],
    [{ records: [null] }, 1],
    [{ records: ['rec_a'] }, 1],
    [{ records: [{}] }, 1],
    [{ records: [{ id: '' }] }, 1],
    [{ records: [{ id: '   ' }] }, 1],
    [{ records: [{ id: 123 }] }, 1],
    [{ records: [{ id: 'rec_a' }, { id: ' rec_a ' }] }, 2],
  ];
  for (const [response, expected] of rejected) {
    const receipt = readWriteReceipt(response, expected);
    assert.equal(receipt.ok, false);
    if (receipt.ok === false) {
      assert.equal(typeof receipt.reason, 'string');
      assert.ok(receipt.reason.length > 0);
    }
  }
});

test('完整回执通过并返回全部记录 ID', () => {
  const receipt = readWriteReceipt(
    { records: [{ id: 'rec_a' }, { id: 'rec_b' }] },
    2,
  );
  assert.equal(receipt.ok, true);
  if (receipt.ok === true) assert.deepEqual(receipt.recordIds, ['rec_a', 'rec_b']);

  const emptyScope = readWriteReceipt({ records: [] }, 0);
  assert.equal(emptyScope.ok, true);
});

test('更新批量按块提交，回执同合同，分块保持原顺序', () => {
  const updates = Array.from(
    { length: BASE_BATCH_WRITE_LIMIT + 5 },
    (_, index: number) => ({
      id: `rec_${index}`,
      record: { 归档状态: '已入库', 快照ID: `hs_${index}` },
    }),
  );
  const chunks = chunkRecords(updates);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].length, BASE_BATCH_WRITE_LIMIT);
  assert.equal(chunks[1].length, 5);
  assert.deepEqual(chunks.flat(), updates);

  for (const chunk of chunks) {
    const ids = chunk.map((item: { id: string }) => item.id);
    assert.equal(readWriteReceipt({ records: ids.map((id: string) => ({ id })) }, chunk.length).ok, true);
    assert.equal(readWriteReceipt({ records: ids.slice(1).map((id: string) => ({ id })) }, chunk.length).ok, false);
  }
});

test('正常幂等：同内容重复提交同 token，内容变化不沿用旧 token', () => {
  const seed = `signals:${SCOPE_KEY}:2026-12-14`;
  const records = [signalRecord(1), signalRecord(2)];
  const first = planAddChunks('signals', records, seed);
  const again = planAddChunks('signals', records, seed);
  assert.deepEqual(
    again.map((chunk) => chunk.clientToken),
    first.map((chunk) => chunk.clientToken),
  );

  const changed = planAddChunks('signals', [signalRecord(1), signalRecord(2, { 方向: '下降' })], seed);
  assert.notEqual(changed[0].clientToken, first[0].clientToken);
});
