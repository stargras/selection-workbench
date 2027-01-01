import { BASE_BATCH_WRITE_LIMIT, type HistoryTableKey } from './history-config';
import { deterministicUuidV4, stableHash } from './history-model';

export interface AddChunk {
  records: Record<string, unknown>[];
  clientToken: string;
}

export interface WriteReceiptOk {
  ok: true;
  recordIds: string[];
}

export interface WriteReceiptIssue {
  ok: false;
  reason: string;
}

export type WriteReceiptResult = WriteReceiptOk | WriteReceiptIssue;

export function chunkRecords<T>(records: readonly T[]): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < records.length; index += BASE_BATCH_WRITE_LIMIT) {
    chunks.push(records.slice(index, index + BASE_BATCH_WRITE_LIMIT));
  }
  return chunks;
}

function canonicalValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) {
    return `[${value.map((item: unknown) => canonicalValue(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const keys = Object.keys(source).sort();
    return `{${keys.map((key: string) => `${key}:${canonicalValue(source[key])}`).join(',')}}`;
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function canonicalRecord(record: Record<string, unknown>): string {
  const keys = Object.keys(record).sort();
  const parts: string[] = [];
  for (const key of keys) {
    const value = record[key];
    if (value === undefined || value === null) continue;
    parts.push(`${key}=${canonicalValue(value)}`);
  }
  return parts.join('\u0002');
}

export function writeChunkToken(
  table: HistoryTableKey,
  records: readonly Record<string, unknown>[],
  seed = '',
): string {
  const payload = records
    .map((record: Record<string, unknown>) => canonicalRecord(record))
    .join('\u0003');
  const digest = stableHash([payload]);
  return deterministicUuidV4(`base-write:${table}:${seed}:${records.length}:${digest}`);
}

export function planAddChunks(
  table: HistoryTableKey,
  records: readonly Record<string, unknown>[],
  seed = '',
): AddChunk[] {
  return chunkRecords(records).map((chunk) => ({
    records: chunk,
    clientToken: writeChunkToken(table, chunk, seed),
  }));
}

/** 严格校验写回执：结构、条数、非空字符串 ID、ID 不重复。 */
export function readWriteReceipt(response: unknown, expectedCount: number): WriteReceiptResult {
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    return { ok: false, reason: '回执结构异常' };
  }
  const rawRecords = (response as Record<string, unknown>)['records'];
  if (!Array.isArray(rawRecords)) return { ok: false, reason: '回执缺少 records' };
  if (rawRecords.length !== expectedCount) {
    return {
      ok: false,
      reason: `回执条数 ${rawRecords.length} 与请求 ${expectedCount} 不一致`,
    };
  }
  const recordIds: string[] = [];
  const seen = new Set<string>();
  for (const item of rawRecords) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, reason: '回执记录结构异常' };
    }
    const rawId = (item as Record<string, unknown>)['id'];
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id) return { ok: false, reason: '回执记录缺少有效 ID' };
    if (seen.has(id)) return { ok: false, reason: `回执记录 ID 重复：${id}` };
    seen.add(id);
    recordIds.push(id);
  }
  return { ok: true, recordIds };
}
