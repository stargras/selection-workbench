import { BadGatewayException, BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { database, serialized } from './database';

const api='https://open.feishu.cn/open-apis';
const columns=['快照ID','商品ID','商品名称','业务日期','行业类目','统计窗口','GMV原文'] as const;
type Row=Record<(typeof columns)[number],string>;
type Target={url:string;app:string;table:string};
export function parseTarget(raw:unknown):Target {
  try {
    if(typeof raw!=='string'||raw.length>2048)throw Error();
    const url=new URL(raw.trim());
    if(url.protocol!=='https:'||url.username||url.password||url.port||!/(^|\.)feishu\.cn$|(^|\.)larkoffice\.com$/.test(url.hostname))throw Error();
    const app=/^\/base\/([A-Za-z0-9]{8,120})\/?$/.exec(url.pathname)?.[1],table=url.searchParams.get('table')??'';
    if(!app||!/^tbl[A-Za-z0-9]{4,70}$/.test(table))throw Error();
    return {url:`${url.origin}/base/${app}?table=${table}`,app,table};
  } catch {throw new BadRequestException('请粘贴飞书国内版 /base/…?table=tbl… 的具体数据表链接；不支持文档、知识库或无 table 的链接。');}
}
function target(){
  const saved=database().prepare("SELECT value FROM settings WHERE key='feishu-target'").get();
  const raw=saved?.value||process.env.WORKBENCH_FEISHU_BASE_URL;
  return raw?parseTarget(raw):null;
}
export function feishuStatus(){const value=target();return {url:value?.url??'',configured:Boolean(process.env.WORKBENCH_FEISHU_APP_ID&&process.env.WORKBENCH_FEISHU_APP_SECRET),fields:columns};}
export function saveTarget(raw:unknown){
  const next=parseTarget(raw);
  database().prepare("INSERT INTO settings VALUES('feishu-target',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(next.url);
  return feishuStatus();
}
export function projectSnapshot(record:Record<string,unknown>):Row {
  const string=(key:string)=>typeof record[key]==='string'?String(record[key]):'';
  const time=Number(record['业务日期']);
  return {'快照ID':string('快照ID'),'商品ID':string('商品ID'),'商品名称':string('商品名称'),
    '业务日期':time>0&&Number.isFinite(time)?new Date(time+28800000).toISOString().slice(0,10):'',
    '行业类目':string('类目路径'),'统计窗口':string('统计窗口'),
    'GMV原文':string('GMV原文')};
}
export async function syncSnapshots(destination:Target, rows:Row[], credentials:{appId:string;secret:string},
  confirmed:string|undefined, transport:typeof fetch=fetch) {
  if(!credentials.appId||!credentials.secret)throw new ServiceUnavailableException('本机未配置飞书自建应用凭据。');
  const tablePath=`/bitable/v1/apps/${destination.app}/tables/${destination.table}`;
  let token='';
  const request=async(path:string,body?:unknown)=>{
    let raw;
    try{
      const response=await transport(api+path,{method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body)});
      if(!response.ok)throw Error();
      raw=await response.json();if(raw?.code!==0)throw Error();
    }catch{throw new BadGatewayException('飞书未返回成功回执。请核对授权、表结构及网络；不要盲目重试。');}
    return raw;
  };
  token=(await request('/auth/v3/tenant_access_token/internal',{app_id:credentials.appId,app_secret:credentials.secret})).tenant_access_token;
  if(typeof token!=='string'||!token)throw new BadGatewayException('飞书身份未确认。');
  const walk=async(path:string,consume:(item:any)=>void)=>{
    let cursor='';const seen=new Set<string>();
    for(let page=0;page<40;page++){
      const data=(await request(tablePath+path+(cursor?'&page_token='+encodeURIComponent(cursor):''))).data;
      if(!Array.isArray(data?.items)||typeof data.has_more!=='boolean')throw new BadGatewayException('表分页不完整，已停止。');
      data.items.forEach(consume);if(!data.has_more)return;
      cursor=data.page_token;if(!cursor||seen.has(cursor))throw new BadGatewayException('表分页不可核对。');seen.add(cursor);
    }
    throw new BadRequestException('目标表过大，请使用独立快照表。');
  };
  const fields=new Map<string,number>();
  await walk('/fields?page_size=100',item=>fields.set(item.field_name,item.type));
  if(columns.some(name=>fields.get(name)!==1))throw new BadRequestException('目标表需要同名的七个文本字段；不会自动改表结构。');
  const existing=new Set<string>();
  await walk('/records?page_size=500&field_names='+encodeURIComponent(JSON.stringify(['快照ID'])),item=>{
    const value=item.fields?.['快照ID'];
    const key=typeof value==='string'?value:Array.isArray(value)?value.map(part=>part?.text??'').join(''):'';
    if(!key && value!=null && value!=='')throw new ConflictException('目标表快照键无法解析，已停止。');
    if(key&&existing.has(key))throw new ConflictException('目标表已有重复快照键，先人工核对。');if(key)existing.add(key);
  });
  if(rows.some(row=>!row['快照ID']||!row['业务日期'])||new Set(rows.map(row=>row['快照ID'])).size!==rows.length)throw new BadRequestException('本地快照键或日期不完整');
  const missing=rows.filter(row=>!existing.has(row['快照ID'])).sort((left,right)=>left['快照ID'].localeCompare(right['快照ID']));
  const digest=createHash('sha256').update(JSON.stringify([destination.app,destination.table,missing])).digest('hex');
  const result={plan:digest,local:rows.length,existing:rows.length-missing.length,planned:missing.length,written:0};
  if(confirmed===undefined)return result;
  if(confirmed!==digest)throw new ConflictException('目标或快照已变化；请重新预览。');
  for(let start=0;start<missing.length;start+=100){
    const batch=missing.slice(start,start+100);
    const hash=createHash('sha256').update(JSON.stringify([destination.app,destination.table,batch])).digest('hex');
    const id=`${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-8${hash.slice(17,20)}-${hash.slice(20,32)}`;
    const data=(await request(tablePath+'/records/batch_create?client_token='+id,{records:batch.map(item=>({fields:item}))})).data;
    const ids=data?.records?.map((item:{record_id?:string})=>item.record_id);
    if(!Array.isArray(ids)||ids.length!==batch.length||ids.some(value=>typeof value!=='string'||!value)||new Set(ids).size!==ids.length)
      throw new BadGatewayException('新增回执不完整，可能有部分写入；请重新预览，勿盲目重试。');
    result.written+=ids.length;
  }
  return result;
}
let active=false;
export async function feishuTransfer(confirmed?:string){
  if(active)throw new ConflictException('已有同步操作，请稍后再试。');
  active=true;
  try{
    const {destination,rows}=await serialized(async()=>{
      const destination=target();if(!destination)throw new BadRequestException('尚未保存目标表。');
      const cutoff=Math.floor((Date.now()+28800000)/86400000)*86400000-28800000-6*86400000;
      const items=database().prepare("SELECT payload FROM records WHERE kind='snapshots' AND json_extract(payload,'$.业务日期')>=? ORDER BY id LIMIT 2001").all(cutoff);
      if(items.length>2000)throw new BadRequestException('超过单次 2000 条范围，请使用本机 CSV 导出。');
      return {destination,rows:items.map(item=>projectSnapshot(JSON.parse(String(item.payload))))};
    });
    return await syncSnapshots(destination,rows,{appId:process.env.WORKBENCH_FEISHU_APP_ID??'',secret:process.env.WORKBENCH_FEISHU_APP_SECRET??''},confirmed);
  }finally{active=false;}
}
