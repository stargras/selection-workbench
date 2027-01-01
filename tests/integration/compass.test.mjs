import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const { CompassCollector }=require('../../dist/api/server/compass/collector.js');
const { metricBand }=require('../../dist/api/server/compass/result.js');
const scope={shop:'甲店',windowKey:'week',category:'个护家清 / 个人护理 / 全部'};
const row={productId:'810001',rank:1,name:'护理样品',seller:'',price:'10–20',change:'持平',gmv:'1.2万-2万',qty:'10–20',clicks:'—',videos:'1',url:'',image:''};
const state=()=>({...scope,board:true,blocked:false,busy:false,page:1,hasNext:false,period:null,rows:[{...row}]});
function fixture(){
  let current=state();let starts=0,reads=0;
  const port={open:async()=>{starts++;},isOpen:()=>starts>0,inspect:async()=>current,close:async()=>{starts=0;},
    read:async(selection,check)=>{reads++;await check();return [{...current,category:selection.category,windowKey:selection.windowKey}];}};
  const reader=new CompassCollector(port);
  return {reader,port,change:update=>{current={...current,...update};},counts:()=>[starts,reads]};
}
test('容器明确提示使用宿主桌面，拒绝启动官方窗口且不接触浏览器',async()=>{
  const {port,counts}=fixture(),reader=new CompassCollector(port,true);
  assert.equal((await reader.status()).desktopRequired,true);
  await assert.rejects(reader.open(),/桌面/);
  assert.deepEqual(counts(),[0,0]);
});
test('免登录状态不会启动浏览器；真实来源必须按可见店铺确认，不能把离线文件当成在线结果',async()=>{
  const {reader,counts}=fixture();
  assert.equal((await reader.status()).phase,'closed');assert.deepEqual(counts(),[0,0]);
  await assert.rejects(reader.collect({...scope,pages:1,mode:'follow'}));
  await reader.open();await assert.rejects(reader.confirm('乙店'));await reader.confirm('甲店');
  const envelope=await reader.collect({...scope,pages:1,mode:'follow'});
  assert.equal(envelope.metadata.shopName,'甲店');assert.equal(envelope.products[0].productId,'810001');
  assert.equal(envelope.products[0].windows.week.gmv.lo,12000);assert.equal(envelope.metadata.surface,'official-visible-board');
  assert.equal(envelope.products[0].windows.week.window.end,'');
  await reader.close();await assert.rejects(reader.collect({...scope,pages:1,mode:'fixed'}));
});
test('授权不跟随换店、登录验证或中途改类目；不提交半批',async()=>{
  const {reader,port,change}=fixture();await reader.open();await reader.confirm('甲店');
  port.read=async(selection,check)=>{change({category:'其他'});await check();return [state()];};
  await assert.rejects(reader.collect({...scope,pages:1,mode:'follow'}),/变|一致/);
  change({shop:'乙店'});assert.equal((await reader.status()).phase,'detected');
  await assert.rejects(reader.collect({...scope,pages:1,mode:'fixed'}));
  change({blocked:true});await assert.rejects(reader.confirm('乙店'));
});
test('固定计划可读独立类目；返回类目、日期范围、页序和跨页 ID 不一致则不入库',async()=>{
  const {reader,port}=fixture();await reader.open();await reader.confirm('甲店');
  const wanted={...scope,category:'家居 / 收纳',mode:'fixed',pages:2};
  const valid=await reader.collect(wanted);assert.equal(valid.products[0].categoryName,wanted.category);
  port.read=async()=>[state()];await assert.rejects(reader.collect(wanted));
  port.read=async()=>[{...state(),hasNext:true},{...state(),page:2,rows:[{...row,rank:2}]}];
  await assert.rejects(reader.collect({...scope,pages:2,mode:'follow'}),/重复|商品/);
  port.read=async()=>[{...state(),hasNext:true}];await assert.rejects(reader.collect({...scope,pages:2,mode:'follow'}));
  port.read=async()=>[{...state(),period:{begin:'2023-02-30',end:'2023-03-08'}}];await assert.rejects(reader.collect({...scope,pages:1,mode:'follow'}),/日期/);
  assert.equal(metricBand('未知'),null);assert.equal(metricBand('20-10'),null);
});
test('撤销与采集互斥：旧授权下进行中的返回不能被交付',async()=>{
  const {reader,port}=fixture();await reader.open();await reader.confirm(scope.shop);
  let enter,release;const entered=new Promise(resolve=>{enter=resolve;});
  port.read=async()=>{enter();await new Promise(resolve=>{release=resolve;});return [state()];};
  const pending=reader.collect({...scope,pages:1,mode:'follow'});await entered;
  await assert.rejects(reader.collect({...scope,pages:1,mode:'follow'}),/已有在线操作/);
  await reader.close();release();await assert.rejects(pending);
});
