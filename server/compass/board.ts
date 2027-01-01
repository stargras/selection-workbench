import type { CompassSelection, CompassWindow } from '../../shared/compass.interface';

export interface Row {productId:string;rank:number;name:string;seller:string;price:string;change:string;gmv:string;qty:string;clicks:string;videos:string;url:string;image:string}
export interface BoardState {shop:string;category:string;windowKey:CompassWindow|'';board:boolean;blocked:boolean;busy:boolean;page:number|null;
  hasNext:boolean;period:{begin:string;end:string}|null;rows:Row[]}
export interface BoardPort {
  isOpen():boolean; open():Promise<void>; inspect():Promise<BoardState>; close():Promise<void>;
  read(selection:CompassSelection,check:()=>Promise<void>,signal:AbortSignal):Promise<BoardState[]>;
}
export const origin='https://compass.jinritemai.com';
export const rankUrl=origin+'/shop/chance/product-rank';
export const emptyState=():BoardState=>({shop:'',category:'',windowKey:'',board:false,blocked:false,busy:false,page:null,hasNext:false,period:null,rows:[]});

export function visibleBoard(expectedShop:string|null=null):BoardState {
  const out:BoardState={shop:'',category:'',windowKey:'',board:false,blocked:false,busy:false,page:null,hasNext:false,period:null,rows:[]};
  if(location.origin!=='https://compass.jinritemai.com')return out;
  const visible=(el:Element)=>{
    const rect=el.getBoundingClientRect(),style=getComputedStyle(el);
    return rect.width>0&&rect.height>0&&style.visibility!=='hidden'&&style.visibility!=='collapse'&&style.opacity!=='0'&&!el.closest('[inert],[hidden],[aria-hidden="true"]');
  };
  const shown=(selector:string,root:ParentNode=document)=>Array.from(root.querySelectorAll(selector)).filter(visible);
  const text=(el:Element|undefined|null)=>((el as HTMLElement)?.innerText??'').trim();
  const named=(selector:string)=>[...new Set(shown(selector).map(text).filter(Boolean))];
  const blockers=shown('[role="dialog"],.aurora-modal,.ecom-modal,[role="alert"],.aurora-result,.aurora-empty-description,h1,h2');
  out.blocked=blockers.some(el=>/请完成.{0,10}验证|安全验证|验证码|滑块验证|访问.{0,4}受限|暂无.{0,5}权限|无权访问|重新登录|登录已失效|访问过于频繁/.test(text(el)))||
    shown('iframe').some(frame=>/captcha|验证码|安全验证/i.test((frame.getAttribute('title')??'')+' '+(frame.getAttribute('src')??'')));
  if(out.blocked)return out;
  if(location.pathname.replace(/\/$/,'')!=='/shop/chance/product-rank')return out;
  const shops=named('[class*="userDropDown-"] [class^="userName-"]');
  if(shops.length===1)out.shop=shops[0].slice(0,160);
  const tabs=named('[role="tab"][aria-selected="true"]').map(item=>item.replace(/\s/g,''));
  out.board=tabs.includes('短视频榜');
  const labels:Record<string,CompassWindow>={'实时':'realtime','今日实时':'realtime','昨日':'day','近1天':'day','近7天':'week','近7日':'week','近七日':'week','近七天':'week','近30天':'month','近30日':'month','近三十天':'month','近三十日':'month'};
  const keys=[...new Set(tabs.map(t=>labels[t]).filter(Boolean))];
  if(keys.length===1)out.windowKey=keys[0];
  const selectors=shown('.aurora-cascader');
  if(selectors.length===1){
    const picker=selectors[0],display=text(picker)||String((picker.querySelector('input') as HTMLInputElement|null)?.value??'').trim();
    if(display && !/^(请选择|(?:请)?选择(?:行业)?类目|行业类目)[.…]*$/.test(display))out.category=display.replace(/\s*[\r\n]+\s*/g,' ').trim();
  }
  out.busy=shown('.aurora-spin-spinning,[aria-busy="true"]').length>0;
  if(!out.board||!out.windowKey||!out.shop)return out;
  const dates=(input:string)=>[...input.matchAll(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/g)].map(m=>`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`);
  const ranges=shown('.aurora-picker-range,.aurora-date-picker-range,[class*="dateRange-"],[class*="dateRange_"]').map(el=>{
    const inputs=shown('input',el).map(input=>(input as HTMLInputElement).value).join(' ');
    return dates(inputs||text(el));
  }).filter(list=>list.length===2);
  if(ranges.length && ranges.every(list=>list.join()===ranges[0].join()))out.period={begin:ranges[0][0],end:ranges[0][1]};
  const rankTables=shown('table').filter(table=>{
    const names=shown('thead th',table).map(text);
    return ['商品','排名','短视频用户支付金额','短视频点击次数'].every(name=>names.includes(name));
  });
  if(rankTables.length!==1)return out;
  const table=rankTables[0],columns=shown('thead th',table).map(text);
  const pagers=shown('.aurora-pagination-item-active');
  out.page=pagers.length===1&&/^\d+$/.test(text(pagers[0]))?Number(text(pagers[0])):null;
  const next=shown('.aurora-pagination-next');
  if(next.length!==1){out.page=null;return out;}
  out.hasNext=next.length===1 && !next[0].classList.contains('aurora-pagination-disabled') && next[0].getAttribute('aria-disabled')!=='true';
  if(!expectedShop||out.shop!==expectedShop)return out;
  const rowRoot=table.querySelector('tbody tr.aurora-table-row')?table:table.closest('.aurora-table-container,.aurora-table,.aurora-table-wrapper')??table;
  for(const tr of shown('tbody tr.aurora-table-row',rowRoot).slice(0,201)){
    const cell=(name:string)=>(tr as HTMLTableRowElement).cells[columns.indexOf(name)];
    const product=cell('商品'),ranked=cell('排名');
    const keys=/^(\d{1,64})_(\d+)$/.exec(tr.getAttribute('data-row-key')??'');
    const lines=text(product).split(/\n+/).map(line=>line.trim()).filter(Boolean);
    const shop=text(cell('店铺名称'));
    const change=text(ranked?.querySelector('[class*="changeRatioWrap-"],[class*="tagItem-"]'));
    const prefix=ranked?.querySelector('[class*="upIdentify-"]')?'上升':ranked?.querySelector('[class*="downIdentify-"]')?'下降':'';
    const rank=Number(text(ranked?.querySelector('[class^="rank-"]'))||keys?.[2]);
    const url=product?.querySelector<HTMLAnchorElement>('a[href]')?.href;
    let safe='';
    try{const link=new URL(url??'');if(link.origin==='https://haohuo.jinritemai.com'&&link.pathname==='/ecommerce/trade/detail/index.html'&&link.searchParams.get('id')===keys?.[1])safe=`${link.origin}${link.pathname}?id=${keys[1]}`;}catch{}
    out.rows.push({productId:keys?.[1]??'',rank,name:(lines[0]??'').slice(0,350),seller:shop.slice(0,160),
      price:(lines.find(line=>line.includes('价格带'))??'').replace(/^价格带[：:\s]*/,''),change:/^\d+$/.test(change)?prefix+change:change,
      gmv:text(cell('短视频用户支付金额')),qty:text(cell('短视频成交件数')),clicks:text(cell('短视频点击次数')),videos:text(cell('带货视频数')),url:safe,image:''});
  }
  return out;
}
