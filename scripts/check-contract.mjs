import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const suites={
  evidence:['tests/collector/pool-report.test.ts','tests/collector/review-case.test.ts'],
  history:['tests/collector/history-trend.test.ts','tests/collector/history-retention.test.ts'],
  schedule:['tests/collector/collection-schedule.test.ts'],
  verification:['tests/integration/impact.test.mjs','tests/integration/contract-gate.test.mjs','tests/integration/maintenance-policy.test.mjs'],
  privacy:['tests/collector/pool-report.test.ts','tests/collector/history-destination-model.test.ts'],
};
export function contractPlan(body){
  const line=body?.match(/^Contract-Impact:\s*([^\r\n]+)$/m)?.[1];
  const statement=body?.match(/^Invariant:\s*([^\r\n]+)$/m)?.[1]?.trim();
  const keys=[...new Set((line??'').split(',').map(key=>key.trim()))];
  if(!statement||statement.length<8||/[<>]/.test(statement)||keys.some(key=>!Object.hasOwn(suites,key)))throw Error('请填写 Contract-Impact（evidence, history, schedule, verification, privacy 中的一项或多项）及明确的 Invariant（不变量）。');
  return [...new Set(keys.flatMap(key=>suites[key]))];
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const event=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH||process.argv[2],'utf8'));
  const files=contractPlan(event.pull_request?.body);
  console.log('本次契约检查：',files.join(', '));
  const run=spawnSync(process.execPath,['--disable-warning=ExperimentalWarning','--import','./tests/collector/register.mjs','--test',...files],{stdio:'inherit'});
  process.exitCode=run.status??1;
}
