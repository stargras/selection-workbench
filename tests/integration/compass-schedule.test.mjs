import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {temporaryData,removeTemporary} from '../support/service.mjs';
import {exportCsv,shanghaiDay} from '../support/fixture.mjs';
const require=createRequire(import.meta.url);
test('在线定时从官网来源重新取数；未授权时不偷读同名文件；改计划后不写过时结果',async()=>{
  const dir=await temporaryData();process.env.WORKBENCH_DATA_DIR=dir;
  const {database,inbox}=require('../../dist/api/server/local/database.js');
  const {saveSchedule,scheduleStatus,tick}=require('../../dist/api/server/local/schedule.js');
  const {HistoryBaseRepository}=require('../../dist/api/server/modules/selection-history/history-base.repository.js');
  const {SelectionHistoryService}=require('../../dist/api/server/modules/selection-history/selection-history.service.js');
  const {buildEnvelope}=require('../../dist/api/server/compass/result.js');
  const service=new SelectionHistoryService(new HistoryBaseRepository()),day=86400000;
  const morning=Date.parse(shanghaiDay()+'T00:00:00+08:00');
  const settings={enabled:true,time:'09:00',windowKey:'week',category:'个护家清 / 个人护理 / 全部',file:'daily.csv',account:'甲店',pages:1,source:'compass'};
  let calls=0;
  const sample=(selection,id='810001')=>{
    assert.equal(selection.mode,'fixed');
    const period={begin:shanghaiDay(Date.now()-7*day),end:shanghaiDay(Date.now()-day)};
    return buildEnvelope([{...selection,board:true,blocked:false,busy:false,hasNext:false,page:1,period,
      rows:[{productId:id,rank:1,name:'护理用品',gmv:'10-20',change:'持平',clicks:'',qty:'',price:'',image:'',videos:'',seller:'',url:''}]}],
      selection,Date.now(),Date.now());
  };
  try{
    let slot=saveSchedule(settings,morning).next;
    await writeFile(join(inbox,'daily.csv'),exportCsv());
    await tick(service,slot);assert.equal(scheduleStatus().runs[0].status,'failed');
    assert.equal(database().prepare('SELECT COUNT(*) AS n FROM records').get().n,0);
    slot=saveSchedule({...settings,time:'10:00'},morning).next;
    const live={collect:async selection=>{calls++;return sample(selection);}};
    await Promise.all([tick(service,slot,live),tick(service,slot,live)]);
    assert.equal(calls,1);assert.match(scheduleStatus().runs[0].message,/官方网页.*新增 1/);
    const before=database().prepare("SELECT COUNT(*) AS n FROM records WHERE kind='snapshots'").get().n;
    slot=saveSchedule({...settings,time:'11:00'},morning).next;
    let release,entered;
    const waiting=new Promise(resolve=>{entered=resolve;});
    const running=tick(service,slot,{collect:async selection=>{entered();await new Promise(resolve=>{release=resolve;});return sample(selection,'810002');}});
    await waiting;saveSchedule({...settings,enabled:false},morning);release();await running;
    assert.equal(scheduleStatus().runs[0].status,'cancelled');
    assert.equal(database().prepare("SELECT COUNT(*) AS n FROM records WHERE kind='snapshots'").get().n,before);
  }finally{database().close();await removeTemporary(dir);}
});
