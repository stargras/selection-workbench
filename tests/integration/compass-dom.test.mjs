import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import { JSDOM } from 'jsdom';
import { compassHtml } from '../support/compass-page.mjs';
const require=createRequire(import.meta.url);
const {visibleBoard,rankUrl}=require('../../dist/api/server/compass/board.js');
const {matchMenuLabel}=require('../../dist/api/server/compass/browser.js');
const {buildEnvelope}=require('../../dist/api/server/compass/result.js');
const {readExport}=require('../../dist/api/server/local/inbox-parser.cjs');
function open(url=rankUrl){
  const dom=new JSDOM(compassHtml(),{url,runScripts:'outside-only'}),{window}=dom;
  Object.defineProperty(window.HTMLElement.prototype,'innerText',{get(){return this.textContent;}});
  window.HTMLElement.prototype.getBoundingClientRect=function(){return this.hidden||this.closest('[hidden]')?{width:0,height:0}:{width:120,height:32};};
  return {dom:window.document,read:(shop='甲店')=>window.eval(`(${visibleBoard.toString()})(${JSON.stringify(shop)})`),close:()=>window.close()};
}
test('官方可见 DOM → 双表头布局 → 一条近七日真实协议观测，金额与来源不串批',async()=>{
  const page=open();
  try{
    const board=page.read();assert.deepEqual([board.shop,board.windowKey,board.category,board.page,board.rows[0].productId],
      ['甲店','week','个护家清 / 个人护理 / 全部',1,'810001']);
    const instant=Date.parse('2026-12-20T02:30:00Z');
    const result=buildEnvelope([board],{shop:board.shop,windowKey:'week',category:board.category,pages:1,mode:'follow'},instant,instant);
    const {archive,account}=await readExport(JSON.stringify(result),'official-board.json');
    assert.equal(account,'甲店');assert.equal(archive.observations.length,1);
    const point=archive.observations[0];assert.equal(point.productId,'810001');assert.equal(point.businessDate,'2026-12-19');
    assert.equal(point.scope.verification,'verified');assert.equal(point.scope.windowKey,'week');assert.equal(point.metrics.gmv.lo,12000);
    assert.equal(point.metrics.clicks.lo,null);
    board.period=null;
    const undated=buildEnvelope([board],{shop:board.shop,windowKey:'week',category:board.category,pages:1,mode:'follow'},instant,instant);
    const unknown=(await readExport(JSON.stringify(undated),'official-board.json')).archive.observations[0];
    assert.equal(unknown.scope.windowEnd,'');assert.equal(unknown.scope.verification,'pending');
  }finally{page.close();}
});
test('非官方来源、权限遮罩、隐藏行或多个类目不视为已核实数据',()=>{
  const off=open('https://example.invalid/shop/chance/product-rank'),on=open();
  try{
    assert.equal(off.read().shop,'');assert.equal(off.read().rows.length,0);
    assert.equal(on.read('乙店').rows.length,0);assert.equal(on.read(null).rows.length,0);
    on.dom.body.insertAdjacentHTML('afterbegin','<div role="dialog">请完成安全验证</div>');
    assert.equal(on.read().blocked,true);assert.equal(on.read().rows.length,0);
    on.dom.querySelector('[role=dialog]').remove();on.dom.querySelector('tbody tr').hidden=true;
    assert.equal(on.read().rows.length,0);
    on.dom.body.insertAdjacentHTML('afterbegin','<div class="aurora-cascader">其他</div>');assert.equal(on.read().category,'');
  }finally{on.close();off.close();}
});
test('类目标题中的斜杠不随意拆分，拒绝有歧义的紧凑路径',()=>{
  assert.equal(matchMenuLabel('五金/工具/全部',['五金/工具','家居']),'五金/工具');
  assert.throws(()=>matchMenuLabel('五金/工具/全部',['五金/工具','五金']),/歧义/);
});
