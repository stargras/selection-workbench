import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { temporaryData,removeTemporary } from '../support/service.mjs';
const require=createRequire(import.meta.url);
test('SQLite 上七日清理先只读，再只删归属明确的过期事实，保留当天批次与人工跟进',async()=>{
  const dir=await temporaryData();process.env.WORKBENCH_DATA_DIR=dir;
  const {database,serialized}=require('../../dist/api/server/local/database.js');
  const {HistoryBaseRepository}=require('../../dist/api/server/modules/selection-history/history-base.repository.js');
  const {runHistoryRetention}=require('../../dist/api/server/modules/selection-history/history-retention.js');
  const db=database(),store=new HistoryBaseRepository(),now=new Date('2026-12-23T04:00:00Z');
  const old=Date.parse('2026-12-14T00:00:00+08:00'),fresh=Date.parse('2026-12-23T00:00:00+08:00');
  const add=(kind,key,record)=>db.prepare('INSERT INTO records(kind,stable,payload) VALUES(?,?,?)').run(kind,key,JSON.stringify(record));
  const count=()=>db.prepare('SELECT count(*) AS n FROM records').get().n;
  try{
    add('batches','old',{批次ID:'old',业务日期:old,入库时间:old});
    add('snapshots','s1',{批次ID:'old',业务日期:old});
    add('batches','new',{批次ID:'new',业务日期:fresh,入库时间:fresh});
    add('signals','stale',{区间截止:old,更新时间:old});
    add('followups','manual',{商品ID:'810001',更新时间:old});
    const preview=await serialized(()=>runHistoryRetention(store,now,'preview'));
    assert.deepEqual(preview.deleted,{batches:0,snapshots:0,signals:0});assert.equal(count(),5);
    const applied=await serialized(()=>runHistoryRetention(store,now,'delete'),true);
    assert.deepEqual(applied.deleted,{batches:1,snapshots:1,signals:1});assert.equal(count(),2);
    assert.deepEqual(db.prepare('SELECT stable FROM records ORDER BY stable').all().map(row=>row.stable),['manual','new']);
  }finally{db.close();await removeTemporary(dir);}
});
