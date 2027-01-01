import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makeCase,compactPrompt,checkCard} from '../../scripts/operator-eval.mjs';
import {bindAnchor,referenceMenu} from '../../scripts/reference-menu.mjs';
const items=JSON.parse(readFileSync(new URL('../fixtures/operator-decisions.json',import.meta.url),'utf8'));
test('运营评测与工作台共用报告/事实投影：缺失保留为空，区间重叠，不预填模型答案',()=>{
  const samples=items.map(makeCase);
  assert.equal(samples[1].facts[0].facts.gmv,null);
  assert.equal(samples[0].facts[0].facts.qty,null);
  assert.deepEqual(samples[2].facts.map(row=>row.facts.gmv),['90–180 元','100–200 元']);
  const task=compactPrompt(items[0].question,samples[0].facts);
  assert.doesNotMatch(task,/810010|shouldAnswer|goldenAnswer/);
  assert.throws(()=>checkCard({decision:'',check:'待核',stop:'继续观察'}));
  assert.ok(samples.every(sample=>sample.rules.items.length>0));
});
test('菜单只绑定模型选中的实际依据，错键和自行捏造的角色不自动纠正',()=>{
  const menu=referenceMenu(makeCase(items[0]).facts);
  assert.deepEqual(bindAnchor({title:'待核件数',anchor:'P1.qty'},menu),{title:'待核件数',basis:'gap',evidence:['P1.qty']});
  assert.equal(bindAnchor({anchor:'P1.gmv'},menu).basis,'observation');
  for(const idea of [{anchor:'P9.qty'},{anchor:'P1.qty',basis:'observation'},{anchor:'P1.gmv',evidence:[]}])assert.throws(()=>bindAnchor(idea,menu));
});
