import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { BrowserContext, Page } from 'playwright-core';
import { dataDir } from '../local/database';
import type { CompassSelection } from '../../shared/compass.interface';
import { emptyState, origin, rankUrl, visibleBoard, type BoardPort, type BoardState } from './board';
import { samePath } from './result';

const windowTabs={realtime:/^(实时|今日实时)$/,day:/^(昨日|近\s*1\s*天)$/,week:/^近\s*(7|七)\s*[天日]$/,month:/^近\s*(30|三十)\s*[天日]$/};
const identity=(page:BoardState)=>JSON.stringify(page.rows.map(item=>[item.productId,item.rank,item.name,item.seller,item.gmv,item.qty,item.clicks,item.price,item.videos,item.change]));
function isRankPage(page:Page){
  try {const url=new URL(page.url());return url.origin===origin && url.pathname.replace(/\/$/,'')==='/shop/chance/product-rank';}catch{return false;}
}
async function observe(page:Page,shop:string|null=null){
  if(!isRankPage(page))return emptyState();
  try{return await page.evaluate(visibleBoard,shop);}catch{return emptyState();}
}
export function matchMenuLabel(remainder:string,labels:string[]) {
  const options=labels.filter(label=>label && (label===remainder||remainder.startsWith(label+'/')));
  if(options.length!==1)throw new ConflictException('类目路径缺失或有歧义。请按各级真实标题填写，以空格 / 空格分层（例如 五金/工具 是一个标题）。');
  return options[0];
}
async function selectCategory(page:Page,category:string,signal:AbortSignal) {
  await page.locator('.aurora-cascader:visible').click({timeout:5000});
  const explicit=category.includes(' / ')?category.split(/\s+\/\s+/u):null;
  const verified:string[]=[];let remainder=category;
  for(let depth=0;depth<8;depth++){
    signal.throwIfAborted();
    const menu=page.locator('.aurora-cascader-menu:visible').nth(depth);
    await menu.locator('li[title]:visible').first().waitFor({state:'visible',timeout:4500});
    const label=explicit?explicit[depth]:matchMenuLabel(remainder,await menu.locator('li[title]:visible').evaluateAll(
      items=>items.filter(item=>item.getAttribute('aria-disabled')!=='true').map(item=>item.getAttribute('title')??'')));
    await menu.getByTitle(label,{exact:true}).click({timeout:4500});verified.push(label);
    if(explicit?depth===explicit.length-1:remainder===label){
      if(await page.locator('.aurora-cascader-menu:visible').count())await page.keyboard.press('Escape');
      return verified;
    }
    if(!explicit)remainder=remainder.slice(label.length+1);
  }
  throw new ConflictException('类目超过可核实层级，未采集。');
}
async function ready(page:Page,selection:CompassSelection,number:number,preceding:number,oldRows:string,signal:AbortSignal,
  matches:(category:string)=>boolean){
  const deadline=Date.now()+12000;
  let prior='',since=0;
  while(Date.now()<deadline){
    signal.throwIfAborted();const scope=await observe(page,selection.shop);
    if(scope.blocked||!scope.shop||scope.shop!==selection.shop)throw new ConflictException('官方窗口需要登录/验证或店铺已改变。');
    if(!scope.board||scope.windowKey!==selection.windowKey||!matches(scope.category)){
      if(number>1)throw new ConflictException('翻页时官方榜单范围改变，未载入。');
      prior='';await wait(180,undefined,{signal});continue;
    }
    const key=identity(scope);
    const looksReady=!scope.busy && scope.page===number && scope.rows.length>0 && key!==oldRows &&
      scope.rows.every((item,index)=>item.rank===preceding+index+1 && item.productId && item.name);
    if(looksReady){
      if(key===prior && Date.now()-since>=600)return scope;
      if(key!==prior){prior=key;since=Date.now();}
    }else prior='';
    await wait(180,undefined,{signal});
  }
  throw new ConflictException(`第 ${number} 页没有稳定、可核对的商品；请核对官方短视频榜、类目、分页及权限。`);
}
export async function readRankingPage(page:Page,selection:CompassSelection,check:()=>Promise<void>,signal:AbortSignal){
  const until=Date.now()+12000;
  let initial=await observe(page);
  while(!initial.shop && !initial.blocked && Date.now()<until && isRankPage(page)){
    await wait(200,undefined,{signal});initial=await observe(page);
  }
  if(initial.blocked||initial.shop!==selection.shop)throw new ConflictException('新榜单窗口无法核对同一已授权店铺，请在官方窗口处理登录或权限。');
  let stale='';
  const changing=async(action:()=>Promise<void>)=>{
    const before=await observe(page,selection.shop);
    if(before.blocked||before.shop!==selection.shop)throw new ConflictException('店铺或权限已变化。');
    if(before.rows.length)stale=identity(before);
    signal.throwIfAborted();await action();signal.throwIfAborted();
  };
  if(!initial.board)await changing(()=>page.getByRole('tab',{name:'短视频榜',exact:true}).click({timeout:5000}));
  const periodTab=page.getByRole('tab',{name:windowTabs[selection.windowKey]});
  if(await periodTab.getAttribute('aria-selected',{timeout:5000})!=='true')
    await changing(()=>periodTab.click({timeout:5000}));
  const current=await observe(page);
  let selectedLevels:string[]=[];
  if(!samePath(current.category,selection.category)){
    await changing(async()=>{
      selectedLevels=await selectCategory(page,selection.category,signal);
    });
  }
  const matches=(actual:string)=>samePath(actual,selection.category)||(selectedLevels.length>0&&
    [selectedLevels.join('/'),selectedLevels.join(' / ')].includes(actual.trim()));
  if(((await observe(page)).page??1)>1)await changing(()=>page.locator('.aurora-pagination-item-1:visible').click({timeout:5000}));
  const pages:BoardState[]=[];let count=0;
  for(let number=1;number<=selection.pages;number++){
    await check();const snapshot=await ready(page,selection,number,count,stale,signal,matches);
    pages.push(snapshot);count+=snapshot.rows.length;
    if(!snapshot.hasNext||number===selection.pages)break;
    stale=identity(snapshot);
    await page.locator('.aurora-pagination-next:visible').click({timeout:5000});
  }
  const final=await observe(page,selection.shop),last=pages.at(-1)!;
  if(final.blocked||final.busy||final.shop!==last.shop||!final.board||final.windowKey!==last.windowKey||
    !samePath(final.category,last.category)||final.page!==last.page||final.hasNext!==last.hasNext||identity(final)!==identity(last)||
    JSON.stringify(final.period)!==JSON.stringify(last.period))throw new ConflictException('提交前官方榜单发生变化，请重新采集。');
  await check();return pages.map(snapshot=>({...snapshot,category:selection.category}));
}
export class OfficialBrowser implements BoardPort {
  private context:BrowserContext|null=null;
  private control:Page|null=null;
  private readonly workers=new WeakSet<Page>();
  isOpen(){return this.context!==null;}
  private mainPage(){
    if(!this.context)return null;
    const pages=this.context.pages().filter(page=>!this.workers.has(page));
    const ranks=pages.filter(isRankPage);
    if(ranks.length>1)throw new ConflictException('有多个官方榜单窗口；请只保留要授权的一个。');
    return ranks[0]??(this.control&&!this.control.isClosed()?this.control:pages.at(-1))??null;
  }
  async open(){
    if(!this.context){
      const dir=join(dataDir,'compass-browser');
      await mkdir(dir,{recursive:true,mode:0o700});
      const { chromium }=await import('playwright-core');
      const options={headless:false,chromiumSandbox:true,viewport:null,acceptDownloads:false,timeout:20000};
      try {
        try{this.context=await chromium.launchPersistentContext(join(dir,'chrome'),{...options,channel:'chrome'});}
        catch(error){if(process.platform!=='win32'||!/not found|doesn.t exist/i.test(String(error)))throw error;
          this.context=await chromium.launchPersistentContext(join(dir,'edge'),{...options,channel:'msedge'});}
      }catch{throw new ServiceUnavailableException('无法启动独立官方浏览器。请在装有 Chrome（Windows 可用 Edge）的本机桌面终端运行 npm run desktop，打开终端打印的地址后重试。免登录入口不受影响。');}
      const context=this.context;
      context.on('close',()=>{if(this.context===context){this.context=null;this.control=null;}});
    }
    const page=this.mainPage()??await this.context.newPage();this.control=page;
    if(!isRankPage(page))await page.goto(rankUrl,{waitUntil:'domcontentloaded',timeout:20000}).catch(()=>{
      throw new ServiceUnavailableException('官方榜单未打开，请检查网络后重试。');});
    await page.bringToFront();
  }
  async inspect(){const page=this.mainPage();return page?observe(page):emptyState();}
  async read(selection:CompassSelection,check:()=>Promise<void>,signal:AbortSignal){
    if(!this.context)throw new ConflictException('官方浏览器未连接。');
    const page=await this.context.newPage();this.workers.add(page);
    const stop=()=>{void page.close().catch(()=>{});};signal.addEventListener('abort',stop,{once:true});
    try{
      signal.throwIfAborted();await page.goto(rankUrl,{waitUntil:'domcontentloaded',timeout:20000});
      return await readRankingPage(page,selection,check,signal);
    }catch(error){
      if(signal.aborted)throw new ConflictException('在线任务已取消或超时，未载入。');
      if(error instanceof ConflictException)throw error;
      throw new ConflictException('无法核对官方页上的统计窗口、完整类目或分页控件。请检查官网或改用导出文件。');
    }finally{signal.removeEventListener('abort',stop);await page.close().catch(()=>{});}
  }
  async close(){const context=this.context;this.context=null;this.control=null;if(context)await context.close().catch(()=>{});}
}
