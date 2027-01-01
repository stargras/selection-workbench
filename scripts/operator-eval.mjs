import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { buildReport,defaultConditions,productKey } from '../client/src/pages/selection-workbench/recommendation-model.ts';
import { buildServiceReport } from '../client/src/pages/selection-workbench/service-report/model.ts';
import { projectPoolReportEvidence } from '../client/src/pages/selection-workbench/service-report/pool-report-evidence.ts';
import { poolReportRules,generatePoolReportAnalysis } from '../client/src/pages/selection-workbench/service-report/pool-report.ts';
import { temporaryData,startService,removeTemporary } from '../tests/support/service.mjs';

const fixtures=new URL('../tests/fixtures/operator-decisions.json',import.meta.url);
export function makeCase(item){
  const conditions=defaultConditions();
  const entries=item.products.map((product,index)=>{
    const pair=value=>value?{lo:value[0],hi:value[1],text:value.join('–')}:undefined;
    const row={productId:String(810010+index),name:product.name,category:item.category,source:'虚构样例',recommendationDatasetName:item.id,recommendationDatasetMode:'csv',
      compassWindows:{week:{window:{label:'近7天',begin:'2026-12-01',end:'2026-12-07',timezone:'Asia/Shanghai'},gmv:pair(product.gmv),qty:pair(product.qty),clicks:pair(product.clicks),rank:index+1}}};
    return {key:productKey(row),item:{row},conditions,criterion:'gmv',direction:'desc',selectedAt:'2026-12-07T04:00:00Z',note:'',included:true};
  });
  const report=buildReport({generatedAt:entries[0].selectedAt,conditions,entries,datasetName:item.id,datasetMode:'csv',scopeNote:'固定虚构样例；仅一次滚动七日观测。'});
  const details=buildServiceReport(report,entries,'').details;
  return {details,rules:poolReportRules(report,new Set()),facts:projectPoolReportEvidence(details)};
}
export function compactPrompt(question,facts){
  return ['你是运营助手。只根据可见证据回答；不可据单次滚动窗口推断增长。不要把金额区间当利润。不要猜库存或成本。',
    '给出一条待验证建议。只返回三个中文短字符串的 JSON 对象：decision（下一步），check（如何对照），stop（何时停止）。没有可靠证据就说明不能判断。',question,JSON.stringify(facts)].join('\n');
}
export function checkCard(raw){
  if(!raw||Object.keys(raw).sort().join(',')!=='check,decision,stop'||['decision','check','stop'].some(key=>typeof raw[key]!=='string'||!raw[key].trim()||raw[key].length>650))throw Error('短卡字段不完整');
  return {decision:raw.decision,check:raw.check,stop:raw.stop};
}
export function baselineCard(rules,facts){
  return {decision:rules.items.map(item=>item.name+'：'+item.rules.join(' ')).join('\n'),check:facts.map(row=>`${row.ref} · ${row.window} · 支付金额：${row.facts.gmv??'未提供'}；件数：${row.facts.qty??'未提供'}。`).join('\n'),stop:'仅记录本次入池依据，不据一次观测推断趋势或自动补货。'};
}
async function live(target){
  const cases=JSON.parse(await readFile(fixtures,'utf8')),model=process.env.WORKBENCH_EVAL_MODEL||'qwen2.5vl:7b';
  await mkdir(target);
  const directory=await temporaryData();let service;
  const output={kind:'local-model-evaluation',startedAt:new Date().toISOString(),model,source:'three frozen synthetic cases',operatorVotes:0,cases:[]};
  try{
    const info=await(await fetch('http://127.0.0.1:11434/api/tags',{signal:AbortSignal.timeout(4000)})).json();
    const installed=info.models?.find(entry=>entry.name===model);if(!installed)throw Error('请先安装指定的本机 Ollama 模型；不会自动下载');
    output.modelDigest=installed.digest;
    service=await startService(directory,{WORKBENCH_MODEL:model,WORKBENCH_MODEL_URL:'http://127.0.0.1:11434/v1/chat/completions'});
    const ask=async task=>{
      const response=await service.api('/api/ai/analyze',{task});
      if(!response.ok)throw Error('本机模型网关 HTTP '+response.status);
      return response.json();
    };
    for(const item of cases){
      const {details,rules,facts}=makeCase(item);
      const row={id:item.id,question:item.question,facts,baseline:baselineCard(rules,facts),rules};
      for(const mode of ['shortCard','productionReport']){
        const start=performance.now();let calls=0;
        const counted=task=>{calls++;return ask(task);};
        try{
          const value=mode==='shortCard'?checkCard(await counted(compactPrompt(item.question,facts))):
            await generatePoolReportAnalysis(details,counted,AbortSignal.timeout(172000));
          row[mode]={status:'accepted',value};
        }catch(error){row[mode]={status:'failed',reason:String(error.message).slice(0,200)};}
        Object.assign(row[mode],{durationMs:Math.round(performance.now()-start),calls});
        console.log(item.id,mode,row[mode].status,row[mode].durationMs+'ms',row[mode].reason??'');
      }
      output.cases.push(row);await writeFile(resolve(target,'run.json'),JSON.stringify(output,null,2)+'\n');
    }
  }finally{await service?.stop();await removeTemporary(directory);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==4||process.argv[2]!=='--local-live')throw Error('使用 --local-live 新的输出目录。仅三组固定虚构数据；会占用本机推理资源。');
  await live(resolve(process.argv[3]));
}
