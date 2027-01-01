import { useEffect, useState } from 'react';
import { localJson } from '../../lib/local-api';

interface Config{url:string;configured:boolean;fields:string[]}
interface Plan{plan:string;local:number;existing:number;planned:number;written:number}
const base='/api/integrations/feishu';
export default function OptionalFeishu(){
  const [config,setConfig]=useState<Config>(),[url,setUrl]=useState(''),[plan,setPlan]=useState<Plan>(),
    [message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{const controller=new AbortController();localJson<Config>(base,{signal:controller.signal})
    .then(data=>{setConfig(data);setUrl(data.url);}).catch(error=>{if(!controller.signal.aborted)setMessage(error.message);});return()=>controller.abort();},[]);
  async function action(kind:'save'|'preview'|'apply'){
    setBusy(true);setMessage('');
    try{
      if(kind==='save'){
        const result=await localJson<Config>(base,{method:'PUT',body:JSON.stringify({url})});setConfig(result);setUrl(result.url);setPlan(undefined);
        setMessage('目标已保存在本机；未连接飞书或写入数据。');
      }else if(kind==='preview'){
        setPlan(undefined);setPlan(await localJson<Plan>(base+'/preview',{method:'POST',body:'{}'}));
      }else if(plan){
        const result=await localJson<Plan>(base+'/append',{method:'POST',body:JSON.stringify({plan:plan.plan})});
        setPlan(undefined);setMessage(`飞书新增回执：${result.written} 条。`);
      }
    }catch(error){setPlan(undefined);setMessage((error as Error).message);}finally{setBusy(false);}
  }
  return <details><summary>可选：同步快照到自己的飞书多维表格</summary>
    <p>不是本机运行前提。只同步近七日快照的七个字段；不发店铺、人工跟进、备注、原始行。不会创建表、覆盖或删除云端记录。</p>
    <label>目标数据表链接<input value={url} type="url" placeholder="粘贴具体数据表链接，包含 table 参数" onChange={e=>{setUrl(e.target.value);setPlan(undefined);}}/></label>
    <p>当前目标：{config?.url?<a href={config.url} target="_blank" rel="noopener noreferrer">打开已保存的数据表</a>:'未设置'}。服务端凭据：{config?.configured?'已配置':'未配置'}。</p>
    <p>目标文本字段：{config?.fields.join('、')||'快照ID、商品ID、商品名称、业务日期、行业类目、统计窗口、GMV原文'}。</p>
    <div className="local-actions"><button disabled={busy||!url.trim()} onClick={()=>void action('save')}>仅保存目标</button>
      <button disabled={busy||!config?.configured||!config.url||url!==config.url} onClick={()=>void action('preview')}>连接飞书并只读预览</button></div>
    {plan&&<div><p>本机 {plan.local} 条；目标已存在 {plan.existing} 条；拟新增 {plan.planned} 条。请核对上方链接及字段范围。</p>
      <button disabled={busy||!plan.planned} onClick={()=>void action('apply')}>确认向该飞书表新增 {plan.planned} 条</button></div>}
    <output aria-live="polite">{message}</output></details>;
}
