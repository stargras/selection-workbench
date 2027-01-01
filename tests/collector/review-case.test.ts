import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExampleEvidence, runEvidenceCase } from '../../client/src/pages/selection-workbench/review-case.ts';
test('面试评审与正式小盘共用证据校验：P1 有效，P3 越界',()=>{
  assert.ok(runEvidenceCase('P1.gmv').pass);
  assert.match(runEvidenceCase('P3.gmv').message,/本次快照之外/);
  assert.equal(runEvidenceCase('P3.gmv').pass,false);
});

test('混合观察保留缺项背景，逐项返回金额和空值',()=>{
  const result=evaluateExampleEvidence('observation',['P1.gmv','P1.qty']);
  assert.equal(result.pass,true);
  assert.ok(Array.isArray(result.items),'旧实现只返回整组 pass/message');
  assert.deepEqual(result.items.map(({reference,value,role,supportsBasis})=>({reference,value,role,supportsBasis})),[
    {reference:'P1.gmv',value:'100–200',role:'observed',supportsBasis:true},
    {reference:'P1.qty',value:null,role:'missing',supportsBasis:false},
  ]);
});
