import type { BaseFilter, BaseRecordRow, HistoryBaseRepository, SearchPageResult } from './history-base.repository';
import { BASE_BATCH_WRITE_LIMIT } from './history-config';
import { readDateMs, readText } from './history-mapper';
import { sevenDayDates, shanghaiDateOf, shanghaiDayStartMs, todayInShanghai } from './history-model';

const BATCH_SCAN_SIZE = 24;
const MAX_SNAPSHOT_PAGES = 8;
const MAX_SIGNAL_PAGES = 6;
const EARLIEST_VALID_DATE_MS = Date.UTC(2000, 0, 1);

export type HistoryRetentionTable = 'batches' | 'snapshots' | 'signals';
export type HistoryRetentionMode = 'preview' | 'delete';
type RetentionStore = Pick<HistoryBaseRepository, 'searchPage' | 'deleteRetentionRecords'>;

const BATCH_FIELDS = ['批次ID', '业务日期', '入库时间'];
const SNAPSHOT_FIELDS = ['批次ID', '业务日期'];
const SIGNAL_FIELDS = ['区间截止', '更新时间'];

export function historyRetentionStart(now: Date): string {
  return sevenDayDates(todayInShanghai(now))[0];
}

export function outOfHistoryRetentionDate(businessDates: readonly string[], now: Date): string {
  const end = todayInShanghai(now);
  const start = historyRetentionStart(now);
  return businessDates.find((date) => date < start || date > end) ?? '';
}

function olderThan(fields: readonly string[], cutoff: number): BaseFilter {
  return {
    conjunction: 'and',
    conditions: fields.map((fieldName) => ({
      fieldName, operator: 'isLess', value: ['ExactDate', String(cutoff)],
    })),
  };
}

function byBatch(batchId: string): BaseFilter {
  return { conjunction: 'and', conditions: [{ fieldName: '批次ID', operator: 'is', value: [batchId] }] };
}

function timestamp(row: BaseRecordRow, field: string): number | null {
  const value = readDateMs(row.record[field]);
  return value !== null && Number.isSafeInteger(value) && value >= EARLIEST_VALID_DATE_MS && value <= 8.64e15
    ? value : null;
}

function expired(row: BaseRecordRow, fields: readonly string[], cutoff: number): boolean {
  return fields.every((field) => {
    const value = timestamp(row, field);
    return value !== null && value < cutoff;
  });
}

function businessDate(row: BaseRecordRow): string {
  const value = timestamp(row, '业务日期');
  return value === null ? '' : shanghaiDateOf(new Date(value).toISOString());
}

async function collectPages(
  search: (cursor: string | undefined) => Promise<SearchPageResult>,
  maxPages: number,
): Promise<{ rows: BaseRecordRow[]; complete: boolean }> {
  const identities = new Set<string>();
  const cursors = new Set<string>();
  const rows: BaseRecordRow[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await search(cursor);
    for (const row of result.records) {
      if (identities.has(row.id)) throw new Error('历史清理分页返回了重复记录，已停止。');
      identities.add(row.id);
      rows.push(row);
    }
    if (!result.hasMore) return { rows, complete: true };
    if (!result.pageToken || cursors.has(result.pageToken)) {
      throw new Error('历史清理分页游标不可核实，已停止。');
    }
    cursors.add(result.pageToken);
    cursor = result.pageToken;
  }
  return { rows, complete: false };
}

export async function runHistoryRetention(store: RetentionStore, now: Date, mode: HistoryRetentionMode) {
  const startDate = historyRetentionStart(now);
  const cutoff = shanghaiDayStartMs(startDate);
  if (!cutoff) throw new Error('历史保留日期无效，已停止。');
  const eligible = { batches: 0, snapshots: 0, signals: 0 };
  const deleted = { batches: 0, snapshots: 0, signals: 0 };
  let skipped = 0;
  const remove = async (table: HistoryRetentionTable, rows: BaseRecordRow[]) => {
    eligible[table] += rows.length;
    if (mode !== 'delete') return;
    for (let index = 0; index < rows.length; index += BASE_BATCH_WRITE_LIMIT) {
      const ids = rows.slice(index, index + BASE_BATCH_WRITE_LIMIT).map(({ id }) => id);
      await store.deleteRetentionRecords(table, ids);
      deleted[table] += ids.length;
    }
  };

  const batches = await store.searchPage('batches', {
    strict: true, pageSize: BATCH_SCAN_SIZE, fieldNames: BATCH_FIELDS,
    filter: olderThan(['业务日期', '入库时间'], cutoff), sort: [{ fieldName: '业务日期' }],
  });
  const signals = await collectPages((pageToken) => store.searchPage('signals', {
    strict: true, pageToken, fieldNames: SIGNAL_FIELDS,
    filter: olderThan(SIGNAL_FIELDS, cutoff), sort: [{ fieldName: '区间截止' }],
  }), MAX_SIGNAL_PAGES);
  const expiredSignals = signals.rows.filter((row) => expired(row, SIGNAL_FIELDS, cutoff));
  skipped += signals.rows.length - expiredSignals.length;

  for (const batch of batches.records) {
    const batchId = readText(batch.record['批次ID']).trim();
    if (!batchId || !expired(batch, ['业务日期', '入库时间'], cutoff)) {
      skipped += 1;
      continue;
    }
    const filter = byBatch(batchId);
    const owners = await store.searchPage('batches', { strict: true, pageSize: 2, filter, fieldNames: BATCH_FIELDS });
    if (owners.hasMore || owners.records.length !== 1 || owners.records[0].id !== batch.id ||
        !expired(owners.records[0], ['业务日期', '入库时间'], cutoff)) {
      skipped += 1;
      continue;
    }
    const ownerDate = businessDate(owners.records[0]);
    const snapshots = await collectPages((pageToken) => store.searchPage('snapshots', {
      strict: true, pageToken, filter, fieldNames: SNAPSHOT_FIELDS,
    }), MAX_SNAPSHOT_PAGES);
    if (!snapshots.complete || snapshots.rows.some((row) =>
      readText(row.record['批次ID']).trim() !== batchId || businessDate(row) !== ownerDate,
    )) {
      skipped += 1;
      continue;
    }
    await remove('snapshots', snapshots.rows);
    if (mode === 'delete') {
      const remaining = await store.searchPage('snapshots', { strict: true, pageSize: 1, filter, fieldNames: SNAPSHOT_FIELDS });
      if (remaining.records.length || remaining.hasMore) {
        skipped += 1;
        continue;
      }
    }
    await remove('batches', [batch]);
  }
  await remove('signals', expiredSignals);
  return { mode, startDate, eligible, deleted, skipped, hasBacklog: batches.hasMore || !signals.complete };
}
