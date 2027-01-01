import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { compassHtml } from './compass-page.mjs';
const require=createRequire(import.meta.url);
const {readRankingPage}=require('../../dist/api/server/compass/browser.js');
const {rankUrl}=require('../../dist/api/server/compass/board.js');
export async function browserCompassFixture(browser){
  const context=await browser.newContext({serviceWorkers:'block'});const page=await context.newPage();
  try{
    await context.route('**/*',route=>route.request().url()===rankUrl?route.fulfill({status:200,contentType:'text/html;charset=utf-8',body:compassHtml()}):route.abort());
    await page.goto(rankUrl);
    await page.evaluate(()=>{
      const next=document.querySelector('.aurora-pagination-next');
      next.classList.remove('aurora-pagination-disabled');next.setAttribute('aria-disabled','false');
      next.addEventListener('click',()=>{
        document.querySelector('.aurora-pagination-item-active').textContent='2';
        document.querySelector('tbody tr').setAttribute('data-row-key','810002_2');
        document.querySelector('.rank-fixture').textContent='2';next.setAttribute('aria-disabled','true');
      });
    });
    const request={shop:'甲店',category:'个护家清 / 个人护理 / 全部',windowKey:'week',pages:2,mode:'follow'};
    const pages=await readRankingPage(page,request,async()=>{},AbortSignal.timeout(25000));
    assert.deepEqual(pages.map(sample=>[sample.page,sample.rows[0].productId]),[[1,'810001'],[2,'810002']]);
  }finally{await context.close();}
}
