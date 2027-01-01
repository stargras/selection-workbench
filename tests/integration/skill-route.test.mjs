import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {startService,temporaryData,removeTemporary} from '../support/service.mjs';
import {runSkill} from '../../scripts/run-selection-skill.mjs';
import contract from '../../dist/api/shared/category-periods.js';
test('自然语言路由可以选不同工具动作，但不能改范围、循环重试或默认请求模型',async()=>{
  const dir=await temporaryData();let service,calls=0,plan={steps:['read']};
  const model=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;
    assert.ok(!raw.includes('PRIVATE_CATEGORY'));calls++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(plan)}}]}));});
  model.listen(0,'127.0.0.1');await once(model,'listening');
  try{
    service=await startService(dir,{WORKBENCH_MODEL:'fixture',WORKBENCH_MODEL_URL:`http://127.0.0.1:${model.address().port}/v1/chat/completions`});
    const scope={...contract.sampleScope,categories:['PRIVATE_CATEGORY']},options={port:new URL(service.origin).port};
    await assert.rejects(runSkill({scope,question:'查原值'},options),/显式/);
    const direct=await runSkill({scope,steps:['summarize']},options);assert.equal(calls,0);assert.equal(direct.route,'operator');
    for(const steps of [['read'],['summarize','compare']]){
      plan={steps};const result=await runSkill({scope,question:'复核所选范围'},{...options,model:true});
      assert.deepEqual(result.steps,steps);assert.equal(result.humanDecision,'pending');
      assert.ok(result.runId);assert.equal(result.trace[0].stage,'plan');
      assert.deepEqual(result.trace.slice(1).map(item=>item.stage),result.skills);
      for(const [index,skill] of result.skills.entries()){
        assert.equal(skill,contract.periodSkills[steps[index]].name);
        const header=readFileSync(`skills/${skill}/SKILL.md`,'utf8').split(/\r?\n---\r?\n/,1)[0].split(/\r?\n/);
        assert.ok(header.includes(`name: ${skill}`));
      }
    }
    for(const invalid of [{steps:['delete']},{steps:['read','read']},{steps:['read'],source:'export'}]){
      plan=invalid;await assert.rejects(runSkill({scope,question:'做分析'},{...options,model:true}),/计划/);
    }
    assert.equal(calls,5);
  }finally{await service?.stop();await new Promise(done=>model.close(done));await removeTemporary(dir);}
});
