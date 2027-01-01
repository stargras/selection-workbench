import test from 'node:test';
import assert from 'node:assert/strict';
import {checkExceptions,checkExtension} from '../../scripts/maintenance-policy.mjs';
import {impact} from '../../scripts/impact.mjs';
test('运行 Skill 说明不是普通文案；临时例外有明确退出期限、负责人及回归用例',()=>{
  assert.equal(impact(['skills/selection-review/SKILL.md']),'full');
  assert.equal(impact(['docs/temporary-exceptions.json']),'contract');
  const item={id:'sample',owner:'maintainer',reason:'离线兼容',expires:'2030-02-03',removeWhen:'最低输入已升级',replacement:'使用统一合同',regression:'tests/integration/category-periods.test.mjs'};
  assert.doesNotThrow(()=>checkExceptions([item],'2030-02-02'));
  for(const entries of [[item,item],[{...item,owner:''}],[{...item,expires:'2030-02-30'}],[{...item,expires:'2030-02-02'}],[{...item,regression:'none'}]]){
    assert.throws(()=>checkExceptions(entries,'2030-02-02'));
  }
});
test('新能力不能只登记 SKILL 或只写说明：范围扩展同步合同、变更记录、用例和评测基线',()=>{
  const added=['skills/sample/SKILL.md'],paths=[...added,'docs/CONTRACT.md','CHANGELOG.md','docs/RUBRIC.md','tests/integration/example.test.mjs'];
  assert.throws(()=>checkExtension(paths,added,'Scope-Change: none'));
  assert.throws(()=>checkExtension(paths.filter(path=>path!=='CHANGELOG.md'),added,'Scope-Change: extend'));
  assert.doesNotThrow(()=>checkExtension(paths,added,'Scope-Change: extend'));
  assert.doesNotThrow(()=>checkExtension(['README.md'],[],''));assert.throws(()=>checkExtension(['mcp/stdio.mjs'],[],''));
});
