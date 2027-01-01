import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {z} from 'zod';
const require=createRequire(import.meta.url);
const {periodScope,periodMode,periodSkills,sampleScope,periodPrompt,executePeriodPlan,validPeriodScope}=require('../dist/api/shared/category-periods.js');
const applicationVersion=require('../package.json').version;
const request=z.union([z.strictObject({scope:periodScope,steps:z.array(periodMode).min(1).max(3)}),z.strictObject({scope:periodScope,question:z.string().trim().min(1).max(500)})]);
export async function runSkill(raw,{port,allowFile=false,model=false}){
  if(!/^\d{4,5}$/.test(String(port))||Number(port)<1024||Number(port)>65535)throw Error('无效的本机端口');
  const task=request.parse(raw);
  if(!validPeriodScope(task.scope))throw Error('范围无效');
  if(task.scope.source==='export'&&!allowFile)throw Error('未授权此会话使用运营月表');
  let plan,route;const runId=randomUUID(),trace=[];
  if('steps' in task){plan={steps:task.steps};route='operator';}
  else{
    if(!model)throw Error('自然语言规划须显式允许模型调用；也可以指定 steps 而不使用模型。');
    const before=performance.now();
    const response=await fetch(`http://127.0.0.1:${port}/api/ai/analyze`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(85000),
      headers:{'X-Workbench-Local':'1','Content-Type':'application/json'},body:JSON.stringify({task:periodPrompt(task.question)})});
    if(!response.ok)throw Error(`模型规划未完成 HTTP ${response.status}，未回退或执行数据步骤。回执 ${runId}`);
    plan=await response.json();route='model';
    trace.push({stage:'plan',status:'returned',elapsedMs:Math.round(performance.now()-before)});
  }
  const client=new Client({name:'selection-review-skill',version:'1.0.0'});
  const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../mcp/stdio.mjs',import.meta.url))],
    env:{WORKBENCH_PORT:String(port),WORKBENCH_MCP_ALLOW_PERIOD_FILE:allowFile?'1':'0',WORKBENCH_MCP_PRODUCT_IDS:''},stderr:'pipe'});
  try{
    await client.connect(transport);
    const tools=await client.listTools();if(!tools.tools.some(tool=>tool.name==='review_category_periods'))throw Error('当前 MCP 服务不支持自然月复核');
    const receipts=await executePeriodPlan(task.scope,plan,async args=>{
      const before=performance.now();
      const result=await client.callTool({name:'review_category_periods',arguments:args});
      if(result.isError||!result.structuredContent)throw Error('月度工具未完成；停止，不用演示结果代替。');
      trace.push({stage:periodSkills[args.operation].name,status:'returned',elapsedMs:Math.round(performance.now()-before)});
      return result.structuredContent;
    });
    return {runId,applicationVersion,skill:'selection-review',route,scope:task.scope,steps:receipts.map(item=>item.operation),skills:receipts.map(item=>periodSkills[item.operation].name),trace,receipts,humanDecision:'pending'};
  }catch(error){
    throw Error(`${error.message} 回执 ${runId}；已返回阶段：${trace.map(item=>item.stage).join(' → ')||'无'}。`);
  }finally{await client.close();await transport.close();}
}
async function main(){
  const flags=process.argv.slice(2),demo=flags.includes('--demo'),live=flags.includes('--local-model');
  const study=flags.includes('--study');
  if(flags.some(flag=>!['--demo','--local-model','--model','--input','--study'].includes(flag))||demo===flags.includes('--input')||(live&&!demo)||(demo&&flags.includes('--model'))||(study&&!live))throw Error('用法：--demo [--local-model [--study]] 或 --input [--model]（从 stdin 读一项 JSON）');
  let service,dir,cleanup;try{
    let task,port=process.env.WORKBENCH_PORT??'4173';
    if(demo){
      const support=await import('../tests/support/service.mjs');cleanup=support.removeTemporary;dir=await support.temporaryData();
      service=await support.startService(dir,live?{WORKBENCH_MODEL:process.env.WORKBENCH_EVAL_MODEL||'qwen2.5vl:7b',WORKBENCH_MODEL_URL:'http://127.0.0.1:11434/v1/chat/completions'}:{});
      port=new URL(service.origin).port;task=live?{scope:sampleScope,question:'请对比这些类目的月度变化并说明下降风险。'}:{scope:sampleScope,steps:['read','summarize','compare']};
    }else{
      const chunks=[];let size=0;for await(const part of process.stdin){size+=part.length;if(size>8192)throw Error('输入过长');chunks.push(part);}
      task=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }
    if(study){
      const model=process.env.WORKBENCH_EVAL_MODEL||'qwen2.5vl:7b';
      const registry=await(await fetch('http://127.0.0.1:11434/api/tags',{signal:AbortSignal.timeout(4000)})).json();
      const digest=registry.models?.find(entry=>entry.name===model)?.digest;if(!digest)throw Error('未找到指定的本机模型');
      const rows=[],startedAt=new Date().toISOString();
      for(const [id,question] of [['values','只列出指定范围各月的原始金额，不需要期间合计或比较。'],['risk','请先取出各月原值，再比较两个类目的变化并指出风险。']]){
        for(let repeat=1;repeat<=3;repeat++){
          const before=performance.now(),row={id,question,repeat};
          try{
            const result=await runSkill({scope:sampleScope,question},{port,model:true});
            Object.assign(row,{steps:result.steps,skills:result.skills,completed:true,
              matched:id==='values'?result.steps.join(',')==='read':result.steps.indexOf('read')>=0&&result.steps.indexOf('compare')>result.steps.indexOf('read'),
              observed:result.receipts.at(-1).observed,relations:result.receipts.at(-1).relations.length});
          }catch(error){Object.assign(row,{completed:false,matched:false,reason:error.message});}
          rows.push({...row,elapsedMs:Math.round(performance.now()-before)});
        }
      }
      console.log(JSON.stringify({version:1,study:'selection-review route only',startedAt,model,digest,scope:sampleScope,rows,matched:rows.filter(row=>row.matched).length,total:rows.length,operatorVotes:0},null,2));
    }else console.log(JSON.stringify(await runSkill(task,{port,model:live||flags.includes('--model'),allowFile:!demo&&process.env.WORKBENCH_MCP_ALLOW_PERIOD_FILE==='1'}),null,2));
  }finally{await service?.stop();if(dir)await cleanup(dir);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{console.error(error.message);process.exitCode=1;});
