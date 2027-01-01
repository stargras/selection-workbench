import { useEffect, useState, type Ref, type RefObject } from 'react';
import { localJson } from '../../lib/local-api';
import type { LocalStatus } from '@shared/local.interface';
import type { EvidenceExplanation, EvidenceInput, HistoryResult } from '@shared/protocol-contract';
import { evidenceItemLabel } from './service-report/pool-report-evidence';
import { saveRankCategorySnapshot } from './collector/rank-category-snapshot';
import { isCollectorWindow } from './collector/collector-types';
import OptionalFeishu from './OptionalFeishu';
import CompassOnlinePanel from './CompassOnlinePanel';

interface Props {active:boolean;observeStatus:boolean;directoryRequest:RefObject<AbortController|null>;onOpenSetup:()=>void}
export default function CollectorPanel({active,onOpenSetup}:Props) {
  const [entry,setEntry]=useState<'offline'|'online'>('offline');
  const [review,setReview]=useState('');
  const [explanation,setExplanation]=useState<EvidenceExplanation|null>(null);
  const [history,setHistory]=useState<HistoryResult|null>(null);
  const [checking,setChecking]=useState(false);
  async function checkExample(request?:EvidenceInput){
    setChecking(true);setReview('');setExplanation(null);
    try{
      if(request){
        setExplanation(await localJson<EvidenceExplanation>('/api/v1/evidence-explanations',{method:'POST',body:JSON.stringify(request)}));
      }else{
        setHistory(null);
        setHistory(await localJson<HistoryResult>('/api/v1/products/810001/history?source=example&window=week&metric=gmv&end=2026-12-07'));
      }
    }catch(error){setReview(error instanceof Error?error.message:'未能读取本机示例。');}
    finally{setChecking(false);}
  }
  return <section id="workbench-collection" className="local-panel" aria-labelledby="workbench-collection-title">
    <h2 id="workbench-collection-title">载入商品数据</h2>
    <div className="local-actions" role="group" aria-label="数据入口"><button type="button" aria-pressed={entry==='offline'} onClick={()=>setEntry('offline')}>免登录体验 / 文件导入</button>
      <button type="button" aria-pressed={entry==='online'} onClick={()=>setEntry('online')}>运营在线采集</button></div>
    <div hidden={entry!=='offline'}><p>从自己的官方导出文件开始，或用虚构商品体验。此入口不启动罗盘浏览器，也不会触发 AI。</p>
    <div className="local-actions"><input id="file" type="file" accept=".csv,.json" hidden aria-label="选择 CSV 或 JSON 文件"/>
      <button id="upload" className="rec-primary" type="button">导入 CSV / JSON</button>
      <button type="button" onClick={()=>document.getElementById('demo')?.click()}>载入虚构商品</button>
      <button type="button" onClick={onOpenSetup}>数据源与模型状态</button></div>
    <details><summary>五分钟评审：规则报告与 AI 假设有什么区别？</summary>
      <p><b>离线固定样例，并非实时 AI。</b> 仅勾选 P1 收纳盒和 P2 桌面架。规则：同批近七日支付金额区间分别为 100–200 元、50–80 元。只有一个截止日，不足以判断连续增长。</p>
      <p>探索性建议示例：可以用两个收纳场景测试素材点击；先核对曝光与价格，不能仅据支付金额推断因果或利润。</p>
      <div className="local-actions"><button disabled={checking} onClick={()=>void checkExample()}>用历史引擎计算七日视图</button>
      <button disabled={checking} onClick={()=>void checkExample({basis:'observation',references:['P1.gmv']})}>验证有效引用 P1</button>
      <button disabled={checking} onClick={()=>void checkExample({basis:'observation',references:['P3.gmv']})}>复现越界引用 P3</button>
      <button disabled={checking} onClick={()=>void checkExample({basis:'observation',references:['P1.gmv','P1.qty']})}>核对金额和缺失件数</button>
      <button disabled={checking} onClick={()=>void checkExample({basis:'comparison',references:['P1.gmv','P2.gmv','P1.qty']})}>核对两款商品的金额比较</button>
      <button disabled={checking} onClick={()=>void checkExample({basis:'gap',references:['P1.qty','P1.gmv']})}>核对缺项及金额背景</button></div>
      {history&&<figure className="local-observations"><figcaption>虚构回放 · {history.observedDays} 个有效观测 · {history.lineAllowed?'可连接':'不连线'}</figcaption>
        <ol>{history.points.map(point=><li key={point.date}><small>{point.date.slice(5)}</small><b>{point.state==='observed'?'●':'—'}</b><span>{point.state==='observed'?[...new Set([point.lo,point.hi].filter(value=>value!==null))].join('–'):'缺采'}</span></li>)}</ol></figure>}
      <p>这些按钮通过本机 REST API 核对事实。要让 Agent 用 MCP 复核同一结果，在项目目录运行 <code>npm run review:protocols</code>。</p>
      <output aria-live="polite">{review||explanation?.reason}</output>
      {explanation&&<div><ul aria-label="逐项引用解释">{explanation.items.map(item=><li key={item.reference}>{evidenceItemLabel(item)}</li>)}</ul>
        <p>这里只核对引用。“因此销量上涨”仍需运营验证。</p></div>}</details></div>
    {entry==='online'&&<CompassOnlinePanel active={active}/>}<p id="file-status" role="status" />
  </section>;
}
export function CollectorSetupPanel({panelRef,onBack}:{panelRef:Ref<HTMLElement>;onBack:()=>void}) {
  const [status,setStatus]=useState<LocalStatus|null>(null),[message,setMessage]=useState('');
  const refresh=()=>localJson<LocalStatus>('/api/status').then(setStatus).catch(error=>setMessage(error.message));
  useEffect(()=>{void refresh();},[]);
  return <section ref={panelRef} id="collector-setup-view" className="local-panel"><h2>数据源与连接</h2>
    <p>服务只监听本机。免登录体验无需账号；运营入口在自己的 Chrome（Windows 也可用 Edge）中手动登录官方罗盘。定时任务可以选择收件目录或已授权的在线店铺。</p>
    {status&&<dl><dt>历史数据库</dt><dd><code>{status.database}</code></dd><dt>定时收件目录</dt><dd><code>{status.inbox}</code></dd>
      <dt>模型网关</dt><dd>{status.modelConfigured?'已配置；实际可用性以真实调用为准':'未配置，仍可用规则报告及离线评审样例'}</dd>
      <dt>七日清理</dt><dd>{status.retentionMode==='delete'?'已启用删除':'只读预演'}</dd></dl>}
    <p>手动类目跟随导出文件；定时类目独立设置。实时内置类目快照，其他窗口可导入自己的同窗口目录快照，不拿实时目录冒充。</p>
    <label>导入类目目录快照（JSON）<input type="file" accept=".json" onChange={async event=>{
      const file=event.target.files?.[0];if(!file)return;try{if(file.size>8*1024*1024)throw Error('目录文件过大');
        const value=JSON.parse(await file.text());if(!value||typeof value.windowKey!=='string'||!isCollectorWindow(value.windowKey))throw Error('无效统计窗口');
        const result=saveRankCategorySnapshot(value);setMessage(`目录已验证：${result.leafCount} 个末级类目`);}catch(error){setMessage((error as Error).message);}
    }}/></label>
    <div className="local-actions"><button onClick={()=>void refresh()}>刷新状态</button>
      <button onClick={()=>localJson<{startDate:string;eligible:Record<string,number>}>('/api/retention/preview',{method:'POST',body:'{}'}).then(result=>setMessage(`保留自 ${result.startDate}；候选批次 ${result.eligible.batches}，快照 ${result.eligible.snapshots}，信号 ${result.eligible.signals}。本次未删除。`)).catch(error=>setMessage(error.message))}>预演七日清理</button>
      <button onClick={onBack}>返回工作台</button></div><output>{message}</output><OptionalFeishu/></section>;
}
