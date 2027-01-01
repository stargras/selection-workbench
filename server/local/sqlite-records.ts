import { BadRequestException } from '@nestjs/common';
import { database } from './database';
import type { BaseFilter, BaseRecordRow, SearchPageResult } from '../modules/selection-history/history-base.repository';
import type { BaseFields } from '../modules/selection-history/history-mapper';
import type { HistoryTableKey } from '../modules/selection-history/history-config';
import type { HistoryRetentionTable } from '../modules/selection-history/history-retention';

const keys = { batches: '批次ID', snapshots: '快照ID', signals: '信号ID', followups: '商品ID' };
type Options = { filter?: BaseFilter; pageToken?: string; pageSize?: number; fieldNames?: string[]; strict?: boolean; sort?: {fieldName: string;desc?: boolean}[] };
export class SqliteRecords {
  async searchPage(table: HistoryTableKey, options: Options): Promise<SearchPageResult> {
    const params: (string|number)[] = [table];
    const operators: Record<string,string> = {is: '=', isGreater: '>', isLess: '<'};
    const condition = options.filter?.conditions.map(item => {
      const op = operators[item.operator];
      if (!op) throw new BadRequestException('未支持的历史查询');
      params.push('$.'+item.fieldName, op === '=' ? item.value[0] : Number(item.value.at(-1)));
      return `json_extract(payload, ?) ${op} ?`;
    });
    const where = condition?.length ? ' AND (' + condition.join(options.filter?.conjunction === 'or' ? ' OR ' : ' AND ') + ')' : '';
    const order = (options.sort ?? []).map(item => { params.push('$.'+item.fieldName); return `json_extract(payload, ?) ${item.desc ? 'DESC' : 'ASC'}, `; }).join('');
    const size = Math.max(1,Math.min(500,options.pageSize ?? 500));
    const offset = Number(options.pageToken ?? '0');
    if (!Number.isSafeInteger(offset) || offset < 0) throw new BadRequestException('无效游标');
    const rows = database().prepare(`SELECT id,payload FROM records WHERE kind=?${where} ORDER BY ${order}id LIMIT ? OFFSET ?`).all(...params,size+1,offset);
    const hasMore = rows.length > size;
    return {records:rows.slice(0,size).map(row=>({id:String(row.id),record:JSON.parse(String(row.payload))})),hasMore,pageToken:hasMore? String(offset+size):undefined};
  }
  async readAll(table: HistoryTableKey, filter: BaseFilter, fieldNames?: string[], maxPages=40) {
    const rows: BaseRecordRow[] = [];
    let pageToken: string | undefined;
    for (let page=0;page<maxPages;page++) {
      const next=await this.searchPage(table,{filter,fieldNames,pageToken}); rows.push(...next.records);
      if (!next.hasMore) return rows;
      pageToken=next.pageToken;
    }
    throw new BadRequestException('查询过大，请缩小日期或商品范围');
  }
  async addRecords(table: HistoryTableKey, records: BaseFields[], _seed='') {
    const insert = database().prepare('INSERT INTO records(kind,stable,payload) VALUES(?,?,?)');
    for (const record of records) {
      const stable=record[keys[table]];
      if (typeof stable !== 'string'||!stable) throw new BadRequestException('缺少稳定业务键');
      const stamped = table === 'batches' ? { ...record, 入库时间: Date.now() }
        : table === 'signals' || table === 'followups' ? { ...record, 更新时间: Date.now() } : record;
      insert.run(table,stable,JSON.stringify(stamped));
    }
    return records.length;
  }
  async updateRecords(table: HistoryTableKey, records:{id:string;record:BaseFields}[]) {
    const db = database();
    for (const row of records) {
      const old=db.prepare('SELECT payload FROM records WHERE kind=? AND id=?').get(table,row.id);
      if (!old) throw new BadRequestException('未找到要更新的记录');
      const merged={...JSON.parse(String(old.payload)),...row.record};
      if (table === 'signals' || table === 'followups') merged['更新时间'] = Date.now();
      db.prepare('UPDATE records SET payload=? WHERE kind=? AND id=?').run(JSON.stringify(merged),table,row.id);
    }
  }
  async deleteRetentionRecords(table:HistoryRetentionTable, ids:string[]) {
    if (!['batches','snapshots','signals'].includes(table)) throw new BadRequestException('不允许清理此表');
    for (const id of ids) database().prepare('DELETE FROM records WHERE kind=? AND id=?').run(table,id);
  }
}
