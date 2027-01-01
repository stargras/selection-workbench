import test from 'node:test';
import assert from 'node:assert/strict';
import {createPackets,summarize} from '../../scripts/blind-review.mjs';
const fields={decision:'核对样本',check:'比对同口径记录',stop:'不满足则停止'};
const run={cases:[{id:'sample',question:'如何验证？',baseline:fields,shortCard:{status:'accepted',value:fields}}]};
test('盲评使用独立包、交叉位置；不伪造缺席评审，保留分歧并阻止重复计票',()=>{
  const {key,packets}=createPackets(run,'synthetic');assert.notEqual(key.panels.R1.T1.ai,key.panels.R2.T1.ai);
  assert.doesNotMatch(packets.R1,/facilitator-key|qwen2|fetch\(/);
  assert.equal(summarize(key,[]).received,0);
  const response=reviewer=>({id:key.id,reviewer,rows:[{token:'T1',choice:'A',action:'先采另一窗口',reason:'样本不足'}]});
  const result=summarize(key,[response('R1'),response('R2')]);assert.equal(result.complete,true);assert.equal(result.cases[0].disagreement,true);
  assert.throws(()=>summarize(key,[response('R1'),response('R1')]));
  assert.throws(()=>summarize(key,[{...response('R2'),rows:[]}]));
  assert.throws(()=>summarize(key,[{...response('R2'),id:'wrong'}]));
  assert.throws(()=>createPackets({cases:[{...run.cases[0],shortCard:{status:'failed'}}]},'x'));
  assert.throws(()=>createPackets(run,'x','productionReport'),/无差异/);
  assert.throws(()=>createPackets(run,'x','candidate',{modelDigest:'different',cases:[]}),/不匹配/);
});
