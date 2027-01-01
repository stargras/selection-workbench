import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {makeCase,baselineCard} from './operator-eval.mjs';
import {POOL_AI_TOPICS,generatePoolReportAnalysis,parsePoolReportAnalysis} from '../client/src/pages/selection-workbench/service-report/pool-report.ts';
import {temporaryData,startService,removeTemporary} from '../tests/support/service.mjs';

export function referenceMenu(facts){
  return Object.fromEntries(facts.flatMap(row=>['product','gmv','qty','clicks'].map(field=>{
    const ref=row.ref+'.'+field,value=row.facts[field];return [ref,{ref,value,basis:value===null?'gap':'observation'}];
  })));
}
export function bindAnchor(idea,menu){
  if(typeof idea?.anchor!=='string'||!Object.hasOwn(menu,idea.anchor)||'basis' in idea||'evidence' in idea)throw Error('候选未按菜单选择单条依据；不替模型补证据');
  const {anchor,...text}=idea,entry=menu[anchor];
  return {...text,basis:entry.basis,evidence:[entry.ref]};
}
async function trial(target){
  await mkdir(target);const model=process.env.WORKBENCH_EVAL_MODEL||'qwen2.5vl:7b';
  const registry=await(await fetch('http://127.0.0.1:11434/api/tags',{signal:AbortSignal.timeout(4000)})).json();
  const installed=registry.models?.find(item=>item.name===model);if(!installed)throw Error('本机未安装指定模型');
  const item=JSON.parse(await readFile(new URL('../tests/fixtures/operator-holdout.json',import.meta.url),'utf8'));
  const {facts,details,rules}=makeCase(item),menu=referenceMenu(facts);
  const meta={startedAt:new Date().toISOString(),model,modelDigest:installed.digest,operatorVotes:0,source:'one new synthetic case; diagnostic only'};
  const directory=await temporaryData();let service;
  try{
    service=await startService(directory,{WORKBENCH_MODEL:model,WORKBENCH_MODEL_URL:'http://127.0.0.1:11434/v1/chat/completions'});
    const calls=[];const ask=async task=>{
      const start=performance.now(),response=await service.api('/api/ai/analyze',{task});calls.push({http:response.status,durationMs:Math.round(performance.now()-start)});
      if(!response.ok)throw Error('本机模型网关 HTTP '+response.status);return response.json();
    };
    const production={status:'failed'};
    try{production.value=await generatePoolReportAnalysis(details,ask,AbortSignal.timeout(172000));production.status='accepted';}catch(error){production.reason=error.message;}
    production.calls=calls.splice(0);await writeFile(resolve(target,'default.json'),JSON.stringify({...meta,cases:[{id:item.id,question:item.question,facts,rules,baseline:baselineCard(rules,facts),productionReport:production}]},null,2)+'\n');
    const row={id:item.id,status:'failed',calls,anchors:[]};const sections={};let summary;
    try{
      for(const [key,label] of POOL_AI_TOPICS){
        const first=key===POOL_AI_TOPICS[0][0];
        const task=['你是运营实验设计者，只写本节的两个不同观点。问题：'+item.question+'；本节：'+label,
          '只返回一个 JSON 对象，ideas 为两个对象的数组，每项只含 title、anchor、hypothesis、rationale、action、signal。title 至少四字、体现本节独特场景。anchor 必须是下方菜单中的一个完整键（例如 P1.product），不填 basis 或 evidence。选择空字段意味着仅能讨论证据缺口。不能据单次观测断言趋势、利润、库存或人群。',
          'hypothesis、rationale、action、signal 均为具体完整的中文，每项约40–55字；只提可验证假设。action 写同组对照，signal 严格写“继续：……；停止：……”。不得设金额、百分比或业务数字门槛。',
          first?'额外提供 summary：一段100至130个汉字的具体建议，区分观测、假设与暂缓条件。':'只输出本节的 ideas。',
          '真实可选依据菜单：'+JSON.stringify(menu)].join('\n');
        const raw=await ask(task);if(first)summary=raw.summary;
        if(!Array.isArray(raw.ideas)||raw.ideas.length!==2)throw Error('未交付本节两个独立观点');
        sections[key]=raw.ideas.map(idea=>bindAnchor(idea,menu));row.anchors.push({topic:key,references:raw.ideas.map(idea=>idea.anchor)});
        console.log(item.id,key,calls.at(-1).durationMs+'ms');
      }
      row.value=parsePoolReportAnalysis({summary,sections},details);row.status='accepted';
    }catch(error){row.reason=error.message;}
    await writeFile(resolve(target,'candidate.json'),JSON.stringify({...meta,kind:'reference-menu; not deployed',cases:[row]},null,2)+'\n');
    console.log('默认',production.status,production.reason??'；通过','菜单候选',row.status,row.reason??'；通过');
  }finally{await service?.stop();await removeTemporary(directory);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==4||process.argv[2]!=='--local-live')throw Error('使用 --local-live 新输出目录；限一次默认生成及六个候选主题。');
  await trial(resolve(process.argv[3]));
}
