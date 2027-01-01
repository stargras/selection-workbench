import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {contractPlan} from '../../scripts/check-contract.mjs';
test('契约改动不能用空说明、任意命令或不存在的用例降级',()=>{
  for(const body of ['','Contract-Impact: evidence','Contract-Impact: bogus\nInvariant: 明确的变更不覆盖报告规则。','Contract-Impact: history\nInvariant: <不变量>'])assert.throws(()=>contractPlan(body));
  const paths=contractPlan('Contract-Impact: evidence, history, verification, schedule, privacy\nInvariant: 采集不得自动触发选品模型。');
  assert.ok(paths.length>=5&&paths.every(path=>existsSync(path)));
});
