import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { temporaryData,removeTemporary } from '../support/service.mjs';
import { exportCsv } from '../support/fixture.mjs';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
test('定时改时、固定收件目录、口径校验、重复触发与睡眠错过',async()=>{
  const dir=await temporaryData();process.env.WORKBENCH_DATA_DIR=dir;
  const scheduler=require('../../dist/api/server/local/schedule.js');
  const {database,inbox}=require('../../dist/api/server/local/database.js');
  const {HistoryBaseRepository}=require('../../dist/api/server/modules/selection-history/history-base.repository.js');
  const {SelectionHistoryService}=require('../../dist/api/server/modules/selection-history/selection-history.service.js');
  const service=new SelectionHistoryService(new HistoryBaseRepository());
  const morning=Date.parse('2026-12-20T00:00:00Z');
  const config={enabled:true,time:'09:00',file:'rank.csv',category:'家居 / 收纳',windowKey:'week',account:''};
  try{
    assert.throws(()=>scheduler.saveSchedule({...config,file:'../rank.csv'},morning));
    assert.equal(scheduler.saveSchedule(config,morning).next,morning+3600000);
    const updated=scheduler.saveSchedule({...config,time:'10:00'},morning);assert.equal(updated.next,morning+7200000);
    await writeFile(join(inbox,'rank.csv'),exportCsv());
    const parsed=await scheduler.readScheduledFile(config);assert.equal(parsed.observations.length,1);
    await assert.rejects(scheduler.readScheduledFile({...config,windowKey:'day'}),/不匹配/);
    await assert.rejects(scheduler.readScheduledFile({...config,account:'其他店铺'}),/不匹配/);
    await Promise.all([scheduler.tick(service,updated.next),scheduler.tick(service,updated.next)]);
    let state=scheduler.scheduleStatus();assert.equal(state.runs.length,1);assert.equal(state.runs[0].status,'archived',state.runs[0].message);
    await scheduler.tick(service,state.next+180000);state=scheduler.scheduleStatus();assert.equal(state.runs[0].status,'missed');
    assert.equal(database().prepare("SELECT count(*) AS n FROM records WHERE kind='snapshots'").get().n,1);
    assert.equal(scheduler.saveSchedule({...config,enabled:false},morning).next,null);
  }finally{database().close();await removeTemporary(dir);}
});
