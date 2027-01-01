import { spawnSync } from 'node:child_process';
const result=spawnSync(process.execPath,['--import','./tests/collector/register.mjs','--test','tests/collector/review-case.test.ts',
  'tests/collector/pool-report.test.ts','tests/collector/history-trend.test.ts'],{stdio:'inherit'});
process.exitCode=result.status??1;
