import {useEffect,useRef,useState} from 'react';
import {executePeriodPlan,parsePeriodPlan,periodPrompt,periodScope,sampleScope,validPeriodScope,type PeriodResponse,type PeriodScope} from '@shared/category-periods';
import {localJson} from '../../lib/local-api';

const modes={read:'查原值',summarize:'汇总',compare:'比较与风险'};
const meanings={higher:'高于',lower:'低于',equal:'相等',overlap:'区间重叠，无法排序',missing:'数据缺失',incomparable:'口径不同或有歧义'};
export default function CategoryPeriodPanel(){
  const [source,setSource]=useState<PeriodScope['source']>('example'),[names,setNames]=useState(sampleScope.categories.join('，'));
  const [start,setStart]=useState(sampleScope.start),[end,setEnd]=useState(sampleScope.end);
  const [question,setQuestion]=useState('对比这些类目的月度变化，指出风险和依据。');
  const [results,setResults]=useState<PeriodResponse[]>([]),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [retry,setRetry]=useState<{scope:PeriodScope;steps:ReturnType<typeof parsePeriodPlan>}|null>(null);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  async function run(mode:'direct'|'model'|'retry'){
    if(active.current)return;
    const controller=new AbortController();active.current=controller;setBusy(true);setNotice('');setResults([]);setRetry(null);
    let retryable:typeof retry=null;
    const post=(path:string,input:unknown)=>localJson<unknown>(path,{method:'POST',signal:controller.signal,body:JSON.stringify(input)});
    try{
      if(mode==='retry'&&!retry)throw Error('没有可重试的计划。');
      const scope=mode==='retry'?retry!.scope:periodScope.parse({source,categories:names.split(/[,，]/).map(part=>part.trim()),start,end});
      if(!validPeriodScope(scope))throw Error('请选择不重复类目与连续一至六个自然月。');
      const steps=parsePeriodPlan(mode==='model'?await post('/api/ai/analyze',{task:periodPrompt(question)}):mode==='retry'?{steps:retry!.steps}:{steps:['compare']});
      if(mode!=='retry')retryable={scope,steps};
      const reports=await executePeriodPlan(scope,{steps},input=>post('/api/v1/category-periods',input),controller.signal);
      setResults(reports);setNotice(`${mode==='model'?'模型选择':mode==='retry'?'运营重试':'运营指定'}：${reports.map(result=>modes[result.operation]).join(' → ')}。结果须人工确认。`);
    }catch(error){if(!controller.signal.aborted){setRetry(retryable);setNotice((error instanceof Error?error.message:'请求失败')+(mode==='retry'?'；本计划不再重试，请核对后重新规划。':''));}}
    finally{if(active.current===controller){active.current=null;setBusy(false);}}
  }
  const last=results.at(-1);
  return <details className="local-panel"><summary>跨月类目分析</summary>
    <p>使用完整自然月的 GMV 汇总，不把滚动七日榜单拼成月销量。模型规划只接收问题文字，请勿输入敏感信息。</p>
    <fieldset disabled={busy} onChange={()=>{setResults([]);setNotice('');setRetry(null);}}>
      <label>来源 <select value={source} onChange={event=>setSource(event.target.value as PeriodScope['source'])}><option value="example">虚构月表</option><option value="export">运营指定的月表</option></select></label>
      <label>类目（逗号分隔） <input value={names} onChange={event=>setNames(event.target.value)}/></label>
      <label>开始月 <input type="month" value={start} onChange={event=>setStart(event.target.value)}/></label>
      <label>结束月 <input type="month" value={end} onChange={event=>setEnd(event.target.value)}/></label>
      <label>业务问题 <input value={question} maxLength={500} onChange={event=>setQuestion(event.target.value)}/></label>
      <div className="local-actions"><button type="button" onClick={()=>void run('direct')}>直接比较（不用模型）</button><button type="button" onClick={()=>void run('model')}>按问题调用模型规划</button>
      {retry&&<button type="button" onClick={()=>void run('retry')}>按原范围重试一次（不用模型）</button>}</div>
    </fieldset>
    {busy&&<button type="button" onClick={()=>{active.current?.abort();setNotice('已停止。');}}>停止跨月分析</button>}
    <output aria-live="polite">{notice}</output>
    {last&&<section><strong>{last.source==='example'?'虚构月表':'运营提供的月表'} · {last.observed}/{last.cells.length} 项有值 · 自然月 GMV（元）</strong>
      <ul>{last.cells.map(cell=><li key={cell.id}>{cell.id} · {cell.category} · {cell.month}：{cell.state==='observed'?`${cell.lo}–${cell.hi} 元（${cell.basis}）`:cell.state==='ambiguous'?'多种口径，不取值':'缺采，不填零'}</li>)}</ul>
      {results.find(result=>result.summaries.length)?.summaries.map(row=><p key={row.category}>{row.category}：{row.observed}/{row.expected} 月；合计 {row.lo===null?'不可得':`${row.lo}–${row.hi} 元`}〔{row.refs.join('、')}〕</p>)}
      <ul>{results.find(result=>result.operation==='compare')?.relations.map(row=><li key={`${row.from}:${row.to}`}>{row.to} 相对 {row.from}：{meanings[row.result]}</li>)}</ul>
    </section>}
  </details>;
}
