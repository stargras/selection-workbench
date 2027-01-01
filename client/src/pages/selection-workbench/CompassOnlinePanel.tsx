import { useEffect, useRef, useState } from 'react';
import type { CompassEnvelope, CompassSelection, CompassStatus, CompassWindow } from '@shared/compass.interface';
import { localJson } from '../../lib/local-api';
import { COLLECTOR_WINDOWS, WINDOW_LABELS } from './collector/collector-types';
import { parseCollectorImport } from './collector/collector-import';
import { collectionScopeNote, projectCollectionMetadata } from './collector/collector-presentation';
import { WorkbenchSource } from './data-source';
import { workbenchCommand } from './interface';
import { LocalCategoryBrowser } from './LocalCategoryBrowser';

const api='/api/compass/';
const post=(body:unknown={})=>({method:'POST',body:JSON.stringify(body)});
const phaseText:Record<CompassStatus['phase'],string>={closed:'未打开官方窗口',waiting:'请在官方窗口手动登录，并进入商品榜单',
  blocked:'官网要求验证或无权查看：请手动处理',detected:'检测到店铺，尚未授权',authorized:'当前店铺已授权'};
export default function CompassOnlinePanel({active}:{active:boolean}){
  const [status,setStatus]=useState<CompassStatus>(),[notice,setNotice]=useState(''),[acting,setActing]=useState(false);
  const [mode,setMode]=useState<CompassSelection['mode']>('follow'),[windowKey,setWindow]=useState<CompassWindow>('week'),
    [category,setCategory]=useState(''),[pages,setPages]=useState(1),[receipt,setReceipt]=useState<CompassEnvelope['metadata']>();
  const mounted=useRef(false),pollRevision=useRef(0),manualAbort=useRef<AbortController|null>(null),busy=useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;manualAbort.current?.abort();};},[]);
  async function refresh(){
    const revision=++pollRevision.current;
    try{const value=await localJson<CompassStatus>(api+'status');if(mounted.current&&revision===pollRevision.current)setStatus(value);}
    catch(error){if(mounted.current&&revision===pollRevision.current){setStatus(undefined);setNotice((error as Error).message);}}
  }
  useEffect(()=>{if(!active)return;void refresh();
    const timer=setInterval(()=>{if(!busy.current&&document.visibilityState==='visible')void refresh();},5000);
    return()=>{clearInterval(timer);pollRevision.current++;manualAbort.current?.abort();};
  },[active]);
  async function act(action:()=>Promise<void>){
    if(busy.current)return;busy.current=true;pollRevision.current++;setActing(true);setNotice('');
    try{await action();}catch(error){if(mounted.current)setNotice((error as Error).name==='AbortError'?'已取消，未载入新数据。':(error as Error).message);}
    finally{busy.current=false;if(mounted.current){setActing(false);void refresh();}}
  }
  const selectionWindow=mode==='follow'?status?.windowKey:windowKey;
  const selectionCategory=(mode==='follow'?status?.category:category)?.trim()??'';
  async function collect(){
    if(!status||!selectionWindow||!selectionCategory)return;
    const selection:CompassSelection={mode,shop:status.shop,windowKey:selectionWindow,category:selectionCategory,pages};
    const controller=new AbortController();manualAbort.current=controller;
    let completed:CompassEnvelope['metadata']|undefined;
    const detach=WorkbenchSource.register({version:1,load:async({signal}:{signal:AbortSignal})=>{
      const stop=AbortSignal.any([controller.signal,signal]);
      const data=await localJson<CompassEnvelope>(api+'collect',{...post(selection),signal:stop});
      stop.throwIfAborted();
      const imported=parseCollectorImport(JSON.stringify(data),'official-board.json');
      if(data.metadata.surface!=='official-visible-board'||data.metadata.shopName!==selection.shop||data.metadata.windowKey!==selection.windowKey||
        data.metadata.category!==selection.category||!data.metadata.collected)throw Error('回执与本次请求不一致，未载入。');
      completed=data.metadata;
      return {name:imported.name,csv:imported.csv,collection:{source:'compass',categoryKey:selection.category,categoryLabel:selection.category,
        windows:[selection.windowKey],metadata:projectCollectionMetadata(data.metadata),scopeNote:collectionScopeNote(data.metadata)}};
    }});
    try{await workbenchCommand.loadCollection();if(completed&&mounted.current){setReceipt(completed);setNotice('已载入大盘。归档结果请查看「历史数据管理」。');}}
    finally{detach();manualAbort.current=null;}
  }
  if(status?.desktopRequired)return <div className="compass-online"><h3>罗盘登录需要桌面窗口</h3>
    <p>此容器不连接宿主机浏览器。需要在线采集时，请在运营电脑启动桌面入口并手动登录；已有合法导出文件时，切换到「免登录体验 / 文件导入」。</p></div>;
  return <div className="compass-online"><h3>运营在线采集 · 罗盘短视频榜</h3>
    <p>首次使用：打开专用官方窗口 → 自己登录 → 返回确认店铺 → 采集。工作台不要求输入密码、验证码或 Cookie。</p>
    <div className="local-actions"><button disabled={acting} onClick={()=>void act(async()=>{await localJson(api+'open',post());})}>打开罗盘官方登录窗口</button>
      <button disabled={acting} onClick={()=>void refresh()}>刷新官方窗口状态</button>
      {status?.phase==='detected'&&<button disabled={acting} onClick={()=>void act(async()=>{await localJson(api+'confirm',post({shop:status.shop}));})}>授权当前店铺：{status.shop}</button>}
      {status&&status.phase!=='closed'&&<button disabled={acting} onClick={()=>void act(async()=>{await localJson(api+'close',post());setReceipt(undefined);})}>撤销授权并关闭专用窗口</button>}</div>
    <p role="status">{status?phaseText[status.phase]:'正在核对本机服务…'}{status?.shop&&` · ${status.shop}`}</p>
    <div className="local-actions"><label>采集范围<select value={mode} disabled={acting} onChange={e=>setMode(e.target.value as CompassSelection['mode'])}>
      <option value="follow">跟随官方窗口选择</option><option value="fixed">在工作台指定窗口和类目</option></select></label>
      {mode==='fixed'&&<><label>统计窗口<select disabled={acting} value={windowKey} onChange={e=>{setWindow(e.target.value as CompassWindow);setCategory('');}}>
        {COLLECTOR_WINDOWS.map(key=><option key={key} value={key}>{WINDOW_LABELS[key]}</option>)}</select></label>
        <label>完整类目路径<input disabled={acting} value={category} maxLength={240} onChange={e=>setCategory(e.target.value)} placeholder="例如：个护家清 / 个人护理 / 全部"/></label></>}
      <label>最多页数<input type="number" min={1} max={20} value={pages} disabled={acting} onChange={e=>setPages(Number(e.target.value))}/></label></div>
    {mode==='fixed'&&!acting&&<LocalCategoryBrowser key={windowKey} windowKey={windowKey} onSelect={setCategory}/>}
    <p>本次范围：{selectionWindow?WINDOW_LABELS[selectionWindow]:'窗口待核'} · {selectionCategory||'类目待核'}。最多 200 条，不满不补。</p>
    <div className="local-actions"><button className="rec-primary" disabled={acting||status?.phase!=='authorized'||!selectionWindow||!selectionCategory||
      (mode==='follow'&&!status?.board)||!Number.isInteger(pages)||pages<1||pages>20} onClick={()=>void act(collect)}>采集并载入大盘</button>
      {acting&&manualAbort.current&&<button onClick={()=>manualAbort.current?.abort()}>取消本次采集</button>}</div>
    <output aria-live="polite">{notice}</output>{receipt&&<p><b>上一次成功回执：</b>{receipt.shopName} · {receipt.category} · {WINDOW_LABELS[receipt.windowKey]} ·
      {' '}{receipt.pagesRead} 页 / {receipt.collected} 条 · {receipt.bounded?'仅所选页':'已到榜尾'} · {receipt.period?`${receipt.period.begin} 至 ${receipt.period.end}`:'统计起止待核'} ·
      {' '}{new Date(receipt.finishedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}（北京时间）</p>}
    {receipt&&<details><summary>对照官网前 {receipt.preview.length} 款：商品 ID、名次及支付金额</summary>
      <ol>{receipt.preview.map(product=><li key={product.productId}>第 {product.rank} 名 · {product.name} · ID {product.productId} · {product.gmv||'支付金额未显示'}</li>)}</ol></details>}
  </div>;
}
