import { Injectable } from '@nestjs/common';
import { SqliteRecords } from '../../local/sqlite-records';
import { mapBatchRow, mapSnapshotRow, mapFollowupRow, readText, type BaseFields, type MappedBatchRow } from './history-mapper';
import type { HistoryTableKey } from './history-config';
import type { HistoryBatch, HistorySnapshot, HistoryFollowup } from '../../../shared/history.interface';
const DAY_MS = 86400000;
export interface BaseRecordRow {
  id: string;
  record: BaseFields;
}

export interface SearchPageResult {
  records: BaseRecordRow[];
  hasMore: boolean;
  pageToken?: string;
}

export interface BaseFilter {
  conjunction: 'and' | 'or';
  conditions: Array<{ fieldName: string; operator: string; value: string[] }>;
}

export function textCondition(fieldName: string, value: string): BaseFilter['conditions'][number] {
  return { fieldName, operator: 'is', value: [value] };
}

/**
 * 日期过滤为半开区间 [起日 00:00, 末日次日 00:00)，末日整天包含在内。
 * 插件 DateTime 只支持 isGreater / isLess，故上界传末日次日 00:00 作排他上界。
 */
export function dateRangeConditions(
  fieldName: string,
  startDayMs: number,
  endDayMs: number,
): BaseFilter['conditions'] {
  return [
    { fieldName, operator: 'isGreater', value: ['ExactDate', String(startDayMs - 1)] },
    { fieldName, operator: 'isLess', value: ['ExactDate', String(endDayMs + DAY_MS)] },
  ];
}

@Injectable()
export class HistoryBaseRepository extends SqliteRecords {
  async findByField(
    table: HistoryTableKey,
    fieldName: string,
    value: string,
    fieldNames?: string[],
  ): Promise<BaseRecordRow | null> {
    const rows = await this.readAll(
      table,
      { conjunction: 'and', conditions: [textCondition(fieldName, value)] },
      fieldNames,
      5,
    );
    return rows[0] ?? null;
  }

  async listBatches(startMs: number, endMs: number): Promise<MappedBatchRow[]> {
    const rows = await this.readAll('batches', {
      conjunction: 'and',
      conditions: dateRangeConditions('业务日期', startMs, endMs),
    });
    return rows.map((row) => mapBatchRow(row.id, row.record));
  }

  async findBatch(batchId: string): Promise<MappedBatchRow | null> {
    const row = await this.findByField('batches', '批次ID', batchId);
    return row ? mapBatchRow(row.id, row.record) : null;
  }

  async listBatchPage(cursor: string | undefined, pageSize: number): Promise<{
    items: HistoryBatch[];
    nextCursor?: string;
    hasMore: boolean;
  }> {
    const result = await this.searchPage('batches', {
      pageToken: cursor,
      pageSize,
      sort: [{ fieldName: '业务日期', desc: true }],
    });
    return {
      items: result.records.map((row) => mapBatchRow(row.id, row.record).batch),
      nextCursor: result.hasMore ? result.pageToken : undefined,
      hasMore: result.hasMore,
    };
  }

  async listSnapshotIdsByBatch(batchId: string): Promise<Set<string>> {
    const rows = await this.readAll(
      'snapshots',
      { conjunction: 'and', conditions: [textCondition('批次ID', batchId)] },
      ['快照ID'],
    );
    const ids = new Set<string>();
    for (const row of rows) {
      const id = readText(row.record['快照ID']);
      if (id) ids.add(id);
    }
    return ids;
  }

  /** 读同口径时间窗内的全部快照（完整分页），供信号按真实历史计算。 */
  async listSnapshotsForScope(
    scopeKey: string,
    startDayMs: number,
    endDayMs: number,
  ): Promise<HistorySnapshot[]> {
    const rows = await this.readAll('snapshots', {
      conjunction: 'and',
      conditions: [
        textCondition('可比口径键', scopeKey),
        ...dateRangeConditions('业务日期', startDayMs, endDayMs),
      ],
    });
    return rows.map((row) => mapSnapshotRow(row.id, row.record));
  }

  /** 读同口径已有信号 ID，避免重复写入（Base 无唯一约束）。 */
  async listSignalIdsByScope(scopeKey: string): Promise<Set<string>> {
    const rows = await this.readAll(
      'signals',
      { conjunction: 'and', conditions: [textCondition('可比口径键', scopeKey)] },
      ['信号ID'],
    );
    const ids = new Set<string>();
    for (const row of rows) {
      const id = readText(row.record['信号ID']);
      if (id) ids.add(id);
    }
    return ids;
  }

  async findFollowup(productId: string): Promise<HistoryFollowup | null> {
    const row = await this.findByField('followups', '商品ID', productId);
    return row ? mapFollowupRow(row.id, row.record) : null;
  }

  async findFollowupRow(productId: string): Promise<{ recordId: string; followup: HistoryFollowup } | null> {
    const row = await this.findByField('followups', '商品ID', productId);
    if (!row) return null;
    return { recordId: row.id, followup: mapFollowupRow(row.id, row.record) };
  }
}
