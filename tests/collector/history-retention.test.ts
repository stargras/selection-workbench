import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  outOfHistoryRetentionDate,
  historyRetentionStart,
  runHistoryRetention,
  type HistoryRetentionTable,
} from '../../server/modules/selection-history/history-retention.ts';
import type { BaseRecordRow, HistoryBaseRepository } from '../../server/modules/selection-history/history-base.repository.ts';

const now = new Date('2026-12-22T01:30:00+08:00');
const time = (date: string) => Date.parse(date + 'T00:00:00+08:00');
const batch = (id: string, batchId: string, date: string, storedAt?: string): BaseRecordRow => ({
  id, record: { 批次ID: batchId, 业务日期: time(date), 入库时间: storedAt ? time(storedAt) : undefined },
});
const snapshot = (id: string, batchId: string, date: string): BaseRecordRow => ({
  id, record: { 批次ID: batchId, 业务日期: time(date) },
});
const signal = (id: string, end: string, updatedAt?: string): BaseRecordRow => ({
  id, record: { 区间截止: time(end), 更新时间: updatedAt ? time(updatedAt) : undefined },
});

type FixtureTables = Record<HistoryRetentionTable | 'followups', BaseRecordRow[]>;

function store(input: Partial<FixtureTables> = {}, looseDateFilter = false) {
  const tables: FixtureTables = { batches: [], snapshots: [], signals: [], followups: [], ...input };
  const writes: Array<{ table: HistoryRetentionTable; ids: string[] }> = [];
  const reads: string[] = [];
  const searchPage: HistoryBaseRepository['searchPage'] = async (table, options) => {
    reads.push(table);
    assert.equal(options.strict, true, '删除流程必须使用严格分页核对');
    const filtered = tables[table].filter(({ record }) => (options.filter?.conditions ?? []).every((condition) => {
      if (condition.operator === 'is') return record[condition.fieldName] === condition.value[0];
      if (condition.operator === 'isLess') return looseDateFilter || Number(record[condition.fieldName]) < Number(condition.value[1]);
      throw new Error('意外查询条件');
    }));
    const start = Number(options.pageToken ?? 0);
    const next = start + (options.pageSize ?? 500);
    return { records: filtered.slice(start, next), hasMore: next < filtered.length, pageToken: next < filtered.length ? String(next) : undefined };
  };
  const deleteRetentionRecords: HistoryBaseRepository['deleteRetentionRecords'] = async (table, ids) => {
    assert.ok(ids.length > 0 && ids.length <= 500);
    writes.push({ table, ids });
    tables[table] = tables[table].filter((row) => !ids.includes(row.id));
  };
  return { searchPage, deleteRetentionRecords, tables, writes, reads };
}

test('滚动窗口按北京时间算自然日，保留含今天的七天整', () => {
  assert.equal(historyRetentionStart(new Date('2026-12-21T15:59:59Z')), '2026-12-15');
  assert.equal(historyRetentionStart(new Date('2026-12-21T16:00:00Z')), '2026-12-16');
  assert.equal(historyRetentionStart(new Date('2027-01-01T00:00:00+08:00')), '2026-12-26');
  assert.equal(outOfHistoryRetentionDate(['2026-12-16', '2026-12-22'], now), '');
  assert.equal(outOfHistoryRetentionDate(['2026-12-16', '2026-12-15'], now), '2026-12-15');
  assert.equal(outOfHistoryRetentionDate(['2026-12-22', '2026-12-23'], now), '2026-12-23');
});

test('预演只计数，确认执行时按批删除，不碰近七日、近期入库、未知入库和人工跟进', async () => {
  const base = store({
    batches: [
      batch('old', 'expired', '2026-12-15', '2026-12-15'),
      batch('edge', 'in-window', '2026-12-16', '2026-12-16'),
      batch('recent-upload', 'recently-stored', '2026-12-14', '2026-12-17'),
      batch('unknown-time', 'unknown', '2026-12-04'),
    ],
    snapshots: [
      snapshot('expired-item', 'expired', '2026-12-15'),
      snapshot('same-day-item', 'in-window', '2026-12-16'),
      snapshot('recently-stored-item', 'recently-stored', '2026-12-14'),
      snapshot('unverified-item', 'unknown', '2026-12-04'),
      snapshot('orphan-item', 'missing-batch', '2026-12-10'),
    ],
    signals: [
      signal('expired-signal', '2026-12-14', '2026-12-15'),
      signal('active-signal', '2026-12-16', '2026-12-16'),
      signal('recent-signal', '2026-12-15', '2026-12-17'),
      signal('unknown-signal', '2026-12-13'),
    ],
    followups: [{ id: 'operator-note', record: {} }],
  }, true);
  const preview = await runHistoryRetention(base, now, 'preview');
  assert.deepEqual(preview.eligible, { batches: 1, snapshots: 1, signals: 1 });
  assert.deepEqual(preview.deleted, { batches: 0, snapshots: 0, signals: 0 });
  assert.deepEqual(base.writes, []);
  const actual = await runHistoryRetention(base, now, 'delete');
  assert.deepEqual(actual.deleted, preview.eligible);
  assert.deepEqual(base.writes, [
    { table: 'snapshots', ids: ['expired-item'] },
    { table: 'batches', ids: ['old'] },
    { table: 'signals', ids: ['expired-signal'] },
  ]);
  assert.equal(base.reads.includes('followups'), false);
  assert.equal(base.tables.followups.length, 1);
  assert.equal(base.tables.snapshots.length, 4);
  assert.deepEqual((await runHistoryRetention(base, now, 'delete')).deleted, preview.deleted);
});

test('关联批次重复或发现较新的商品快照时，保留该批全部记录', async () => {
  const base = store({
    batches: [
      batch('dup-old', 'dup', '2026-12-15', '2026-12-15'),
      batch('dup-new', 'dup', '2026-12-15', '2026-12-20'),
      batch('mixed', 'mixed', '2026-12-15', '2026-12-15'),
    ],
    snapshots: [snapshot('old', 'mixed', '2026-12-15'), snapshot('fresh', 'mixed', '2026-12-17')],
  });
  const result = await runHistoryRetention(base, now, 'delete');
  assert.equal(result.skipped, 2);
  assert.deepEqual(base.writes, []);
});

test('多页快照按最多 500 条拆分，清空后才删除批次记录', async () => {
  const rows = Array.from({ length: 515 }, (_, index) => snapshot('row-' + index, 'paged', '2026-12-14'));
  const base = store({ batches: [batch('batch', 'paged', '2026-12-14', '2026-12-15')], snapshots: rows });
  const result = await runHistoryRetention(base, now, 'delete');
  assert.deepEqual(base.writes.map((write) => [write.table, write.ids.length]), [
    ['snapshots', 500], ['snapshots', 15], ['batches', 1],
  ]);
  assert.deepEqual(result.deleted, { batches: 1, snapshots: 515, signals: 0 });
});

test('删除失败或回读仍有快照，不继续删其批次', async () => {
  const base = store({
    batches: [batch('batch', 'safe', '2026-12-14', '2026-12-14')],
    snapshots: [snapshot('item', 'safe', '2026-12-14')],
  });
  const failed = { ...base, deleteRetentionRecords: async () => { throw new Error('删除回执异常'); } };
  await assert.rejects(runHistoryRetention(failed, now, 'delete'), /删除回执异常/);
  const stale = { ...base, deleteRetentionRecords: async () => undefined };
  const outcome = await runHistoryRetention(stale, now, 'delete');
  assert.equal(outcome.skipped, 1);
  assert.equal(outcome.deleted.batches, 0);
});

test('分页声称有下一页却无游标，拒绝操作不完整结果', async () => {
  const base = store({ batches: [batch('batch', 'safe', '2026-12-14', '2026-12-14')] });
  const malformed: HistoryBaseRepository['searchPage'] = (table, options) => table === 'snapshots'
    ? Promise.resolve({ records: [snapshot('item', 'safe', '2026-12-14')], hasMore: true })
    : base.searchPage(table, options);
  await assert.rejects(runHistoryRetention({ ...base, searchPage: malformed }, now, 'delete'), /分页游标不可核实/);
  assert.deepEqual(base.writes, []);
});
