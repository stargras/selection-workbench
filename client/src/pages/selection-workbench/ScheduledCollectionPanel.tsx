import { useEffect, useState, type Ref, type RefObject } from 'react';
import { localJson } from '../../lib/local-api';
import type { ScheduleSettings, ScheduleStatus } from '@shared/local.interface';
import { COLLECTOR_WINDOWS, WINDOW_LABELS } from './collector/collector-types';
import { readRankCategorySnapshot } from './collector/rank-category-snapshot';
import { LocalCategoryBrowser } from './LocalCategoryBrowser';

const initial:ScheduleSettings={enabled:true,time:'09:00',category:'',file:'daily.csv',windowKey:'week',account:''};
const showTime=(epoch:number)=>new Date(epoch).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
interface Props {active:boolean;panelRef:Ref<HTMLElement>;directoryRequest:RefObject<AbortController|null>;onOpenSetup:()=>void;onOpenAuthorization:()=>void}
export default function ScheduledCollectionPanel({active,panelRef,onOpenSetup}:Props){
  const [draft,setDraft]=useState(initial),[state,setState]=useState<ScheduleStatus>(),[note,setNote]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{if(!active)return;const controller=new AbortController();
    const read=(first:boolean)=>localJson<ScheduleStatus>('/api/schedule',{signal:controller.signal}).then(value=>{
      setState(value);if(first&&value.settings)setDraft(value.settings);
    }).catch(error=>{if(!controller.signal.aborted)setNote(error.message);});
    void read(true);const timer=setInterval(()=>void read(false),10000);return()=>{controller.abort();clearInterval(timer);};
  },[active]);
  const [choices,setChoices]=useState<string[]>([]);
  useEffect(()=>{if(active)setChoices([...(readRankCategorySnapshot(draft.windowKey)?.leafLabels??[])]);},[active,draft.windowKey]);
  const candidates=choices.filter(item=>!draft.category||item.includes(draft.category)).slice(0,100);
  async function save(settings:ScheduleSettings){setBusy(true);try{const value=await localJson<ScheduleStatus>('/api/schedule',{method:'PUT',body:JSON.stringify(settings)});
    setState(value);if(value.settings)setDraft(value.settings);setNote('已保存，新的计划立即生效。');}catch(error){setNote((error as Error).message);}finally{setBusy(false);}}
  return <section ref={panelRef} id="scheduled-collection-view" className="local-panel"><h2>定时采集</h2>
    <p>计划使用自己的店铺、统计窗口和类目，不改变手动选品。请保持电脑唤醒、本机服务运行。在线模式还需保留手动登录并已授权的专用官方窗口。</p>
    <form onSubmit={event=>{event.preventDefault();void save({...draft,enabled:true});}}>
      <label>定时数据源<select value={draft.source??'file'} onChange={e=>setDraft({...draft,source:e.target.value as 'file'|'compass',file:draft.file||'daily.csv'})}>
        <option value="file">已导出文件（默认）</option><option value="compass">罗盘在线榜单</option></select></label>
      <label>北京时间<input type="time" value={draft.time} required onChange={e=>setDraft({...draft,time:e.target.value})}/></label>
      <label>统计窗口<select value={draft.windowKey} onChange={e=>setDraft({...draft,windowKey:e.target.value as ScheduleSettings['windowKey'],category:''})}>
        {COLLECTOR_WINDOWS.map(key=><option key={key} value={key}>{WINDOW_LABELS[key]}</option>)}</select></label>
      <label>完整行业类目<input required list="local-categories" placeholder="按导出原文填写，保留「全部」" value={draft.category} onChange={e=>setDraft({...draft,category:e.target.value})}/></label>
      <datalist id="local-categories">{candidates.map(item=><option key={item} value={item}/>)}</datalist>
      {draft.source==='compass'?<label>每次最多页数<input type="number" min={1} max={20} required value={draft.pages??1} onChange={e=>setDraft({...draft,pages:Number(e.target.value)})}/></label>:
        <label>导出文件名<input required value={draft.file} onChange={e=>setDraft({...draft,file:e.target.value})}/></label>}
      <label>{draft.source==='compass'?'已授权的来源店铺（必填）':'来源店铺（选填，需 JSON 元数据）'}<input required={draft.source==='compass'} value={draft.account} onChange={e=>setDraft({...draft,account:e.target.value})}/></label>
      <button className="rec-primary" disabled={busy}>保存并启用</button></form>
    {active&&<LocalCategoryBrowser key={draft.windowKey} windowKey={draft.windowKey} onSelect={category=>setDraft({...draft,category})}/>}
    <p>下次：{state?.next?showTime(state.next):'未启用'}（北京时间）。窗口或类目不吻合会拒绝整批文件。</p>
    <div className="local-actions"><button disabled={!state?.settings?.enabled||busy} onClick={()=>{if(state?.settings)void save({...state.settings,enabled:false});}}>暂停任务</button>
      <button onClick={onOpenSetup}>查看收件目录及保存位置</button></div>
    <output aria-live="polite">{note}</output><h3>运行回执</h3>
    {state?.runs.length?<ul>{state.runs.map(run=><li key={run.slot}>{showTime(run.slot)} · {run.status} · {run.message}</li>)}</ul>:<p>暂无执行记录。</p>}
  </section>;
}
