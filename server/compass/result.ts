import { BadRequestException, ConflictException } from '@nestjs/common';
import type { CompassEnvelope, CompassSelection, CompassWindow } from '../../shared/compass.interface';
import type { BoardState } from './board';

const windows={realtime:{label:'今日实时',days:1,dateType:1},day:{label:'昨日',days:1,dateType:20},
  week:{label:'近7天',days:7,dateType:21},month:{label:'近30天',days:30,dateType:23}};
export const chinaDate=(time:number)=>new Date(time+28800000).toISOString().slice(0,10);
export function selectionOf(input:CompassSelection):CompassSelection {
  if(!input||!Object.hasOwn(windows,input.windowKey)||typeof input.shop!=='string'||!input.shop.trim()||input.shop.length>160||
    typeof input.category!=='string'||!input.category.trim()||input.category.length>240||/[\u0000-\u001f]/.test(input.shop+input.category)||
    !Number.isInteger(input.pages)||input.pages<1||input.pages>20||!['follow','fixed'].includes(input.mode))
    throw new BadRequestException('需要已确认店铺、明确统计窗口、完整类目及 1–20 页范围。');
  return {shop:input.shop.trim(),category:input.category.trim(),windowKey:input.windowKey,pages:input.pages,mode:input.mode};
}
export function metricBand(raw:string){
  const parts=raw.replace(/[¥￥元件次个条,，\s]/g,'').split(/至|[-–—~～]/);
  if(!parts.length||parts.length>2)return null;
  if(parts.length===2 && /^\d+(?:\.\d+)?$/.test(parts[0]) && /[万亿]$/.test(parts[1]) &&
    Number(parts[0])>0 && Number(parts[0])<=Number(parts[1].slice(0,-1)))return null;
  const nums=parts.map(value=>{const match=/^(\d+(?:\.\d+)?)(万|亿)?$/.exec(value);return match?Number(match[1])*(match[2]==='亿'?1e8:match[2]==='万'?1e4:1):NaN;});
  const lo=nums[0],hi=nums.at(-1)!;
  return nums.every(Number.isFinite)&&hi>=lo?{lo,hi,mid:(lo+hi)/2,estimated:hi!==lo,text:raw}:null;
}
export const samePath=(left:string,right:string)=>left.trim().replace(/\s+\/\s+/gu,' / ')===right.trim().replace(/\s+\/\s+/gu,' / ');
function periodOf(period:BoardState['period'],key:CompassWindow,now:number){
  if(!period)return null;
  const iso=(value:string)=>/^\d{4}-\d\d-\d\d$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().startsWith(value);
  if(!iso(period.begin)||!iso(period.end)||Date.parse(period.end)-Date.parse(period.begin)!==(windows[key].days-1)*86400000||
    period.end!==chinaDate(key==='realtime'?now:now-86400000))throw new ConflictException('官方显示日期与所选统计窗口不一致，未载入。');
  return period;
}
export function buildEnvelope(pages:BoardState[],selection:CompassSelection,start:number,end:number):CompassEnvelope {
  if(!pages.length||pages.length>selection.pages||chinaDate(start)!==chinaDate(end))throw new ConflictException('没有可核对的完整分页，或采集跨越北京时间自然日。');
  const {windowKey,category,shop}=selection;const contract=windows[windowKey],period=periodOf(pages[0].period,windowKey,start);
  const ids=new Set<string>(),products:Record<string,unknown>[]=[];
  const window={key:windowKey,label:contract.label,begin:period?.begin??'',end:period?.end??'',timezone:'Asia/Shanghai',
    ...(period?{days:contract.days,dateType:contract.dateType,endOffset:windowKey==='realtime'?0:-1}:{})};
  for(const [index,page] of pages.entries()){
    if(page.blocked||page.busy||!page.board||page.shop!==shop||!samePath(page.category,category)||page.windowKey!==windowKey||
      page.page!==index+1||!page.rows.length||JSON.stringify(page.period)!==JSON.stringify(pages[0].period)||
      (index<pages.length-1&&!page.hasNext))throw new ConflictException('官方榜单范围、日期或页序发生变化，整批未载入。');
    for(const item of page.rows){
      if(!/^\d{1,64}$/.test(item.productId)||!item.name||item.rank!==ids.size+1||ids.has(item.productId)||ids.size>=200)
        throw new ConflictException('商品 ID 缺失/重复、名次不连续或超过单榜 200 条，整批未载入。');
      ids.add(item.productId);
      const delta=/^(上升|下降)(\d+)$/.exec(item.change);
      const rankProduct={priceBand:item.price,shopName:item.seller,detailUrl:item.url};
      products.push({productId:item.productId,name:item.name,categoryName:category,categoryPaths:[category],shopName:item.seller,
        priceBin:item.price,detailUrl:item.url,sourcePages:[{window:windowKey,page:page.page}],windows:{[windowKey]:{window,rank:item.rank,
          rankCategory:category,sourcePage:page.page,rankProduct,rankChangeText:item.change,rankChange:item.change==='持平'?0:delta?Number(delta[2])*(delta[1]==='下降'?-1:1):null,
          newOnRank:/^(新上榜|新入榜|首次上榜)$/.test(item.change)?true:null,gmv:metricBand(item.gmv),qty:metricBand(item.qty),clicks:metricBand(item.clicks),videos:metricBand(item.videos),
          rawDisplay:{gmv:item.gmv,qty:item.qty,clicks:item.clicks,videos:item.videos}}}});
    }
  }
  const bounded=pages.at(-1)!.hasNext;
  if(bounded&&pages.length!==selection.pages)throw new ConflictException('尚有后续页，但未读满计划页数。');
  return {version:1,name:`罗盘短视频榜 · ${contract.label} · ${category}`,csv:'',products,metadata:{surface:'official-visible-board',shopName:shop,category,windowKey,
    date:chinaDate(end),finishedAt:new Date(end).toISOString(),complete:true,bounded,collected:products.length,pagesRead:pages.length,period,
    preview:pages.flatMap(page=>page.rows).slice(0,3).map(({rank,productId,name,gmv})=>({rank,productId,name,gmv})),
    warnings:period?[]:['页面未显示可核实的起止日期；仅记录本次观测，不推算统计区间。'],
    reports:[{window:windowKey,categoryName:category,begin:window.begin,end:window.end,startPage:1,endPage:pages.length,
      pageSequence:pages.map(page=>page.page),rangeComplete:true,fullRankCovered:!bounded,truncated:bounded}]}};
}
