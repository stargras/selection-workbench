import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {makeCase} from './operator-eval.mjs';
import {POOL_AI_TOPICS,parsePoolReportAnalysis} from '../client/src/pages/selection-workbench/service-report/pool-report.ts';
import {temporaryData,startService,removeTemporary} from '../tests/support/service.mjs';

if(process.argv.length!==4||process.argv[2]!=='--local-live')throw Error('仅供本机评测：--local-live <新的输出目录>；最多 18 次串行推理。');
const target=resolve(process.argv[3]);await mkdir(target);
const model=process.env.WORKBENCH_EVAL_MODEL||'qwen2.5vl:7b';
const registered=await(await fetch('http://127.0.0.1:11434/api/tags',{signal:AbortSignal.timeout(4000)})).json();
const installed=registered.models?.find(entry=>entry.name===model);if(!installed)throw Error('本机未安装指定模型');
const cases=JSON.parse(await readFile(new URL('../tests/fixtures/operator-decisions.json',import.meta.url),'utf8'));
const output={kind:'offline-candidate-not-default',startedAt:new Date().toISOString(),model,modelDigest:installed.digest,caseLimit:3,perCaseCallLimit:6,operatorVotes:0,cases:[]};
const directory=await temporaryData();let service;
try{
  service=await startService(directory,{WORKBENCH_MODEL:model,WORKBENCH_MODEL_URL:'http://127.0.0.1:11434/v1/chat/completions'});
  for(const item of cases){
    const {facts,details}=makeCase(item),row={id:item.id,calls:[],status:'failed'};
    const sections={};let summary;
    try{
      for(const [key,label] of POOL_AI_TOPICS){
        const first=!row.calls.length;
        const task=['只分析虚构商品。问题：'+item.question,'本次只负责一节：'+label+'。写两个不同的待测观点。仅依据下面的事实表；一次观测不能证明趋势、利润、补货或人群；不能编造数字。',
          '只返回 JSON 对象，键 ideas 的值是恰好两个对象组成的数组。每项包含 title（至少四字且贴合本节）、basis（observation 或 gap）、evidence（数组，例如 ["P1.product"]，gap 要引用实际为空的字段）、hypothesis、rationale、action、signal。后四个字段各用完整中文句子，约35–55字。signal 必须含“继续：……；停止：……”。给同组对照和停止条件，不设金额或百分比。',
          first?'此外返回 summary（至少90个汉字，概括信息边界与可验证下一步）。':'不需要 summary。',
          JSON.stringify(facts)].join('\n');
        const start=performance.now();const call={topic:key};row.calls.push(call);
        const response=await service.api('/api/ai/analyze',{task});Object.assign(call,{http:response.status,durationMs:Math.round(performance.now()-start)});
        if(!response.ok)throw Error('本机模型网关 HTTP '+response.status);
        const result=await response.json();if(first)summary=result.summary;sections[key]=result.ideas;
        console.log(item.id,key,call.durationMs+'ms');
      }
      row.value=parsePoolReportAnalysis({summary,sections},details);row.status='accepted';
    }catch(error){row.reason=String(error.message).slice(0,220);}
    row.durationMs=row.calls.reduce((sum,call)=>sum+call.durationMs,0);output.cases.push(row);
    await writeFile(resolve(target,'run.json'),JSON.stringify(output,null,2)+'\n');
    console.log(item.id,row.status,row.reason??'');
  }
}finally{await service?.stop();await removeTemporary(directory);}
