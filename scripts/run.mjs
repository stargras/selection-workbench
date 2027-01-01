import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { build as bundle } from 'esbuild';
const root=process.cwd();
if(Number(process.versions.node.split('.')[0])!==24)throw Error('请使用 .nvmrc 对应的 Node 24');
function run(args){const result=spawnSync(process.execPath,args,{stdio:'inherit'});if(result.status!==0)process.exit(result.status??1);}
const tsc='node_modules/typescript/bin/tsc';
const domain=()=>run(['--disable-warning=ExperimentalWarning','--import','./tests/collector/register.mjs','--test',
  ...['tests/collector','tests/selection-rules'].flatMap(dir=>readdirSync(dir).filter(name=>/\.test\.(ts|mjs)$/.test(name)).sort().map(name=>dir+'/'+name))]);
async function build(){run([tsc,'-p','tsconfig.server.json']);await bundle({entryPoints:['scripts/inbox-parser.ts'],bundle:true,
  platform:'node',target:'node24',format:'cjs',outfile:'dist/api/server/local/inbox-parser.cjs',alias:{'@shared':resolve(root,'shared')}});
  await bundle({entryPoints:['client/src/pages/selection-workbench/review-case.ts'],bundle:true,platform:'node',
    target:'node24',format:'cjs',outfile:'dist/api/server/protocol/example-evidence.cjs'});
  run(['node_modules/vite/bin/vite.js','build']);}
const mode=process.argv[2];
if(mode==='build')await build();
else if(mode==='demo'||mode==='desktop'){if(existsSync('.env'))process.loadEnvFile('.env');
  if(mode==='desktop'){
    process.env.WORKBENCH_PORT=process.env.WORKBENCH_DESKTOP_PORT||'4183';
    process.env.WORKBENCH_DATA_DIR=process.env.WORKBENCH_DESKTOP_DATA_DIR||resolve(process.env.WORKBENCH_DATA_DIR||'.runtime','desktop');
  }
  await build();await import('../dist/api/server/main.js');}
else if(mode==='domain')domain();
else if(mode==='verify'||mode==='test'){if(mode==='verify')run([tsc,'-p','tsconfig.client.json','--noEmit']);await build();domain();run(['--test',...readdirSync('tests/integration').filter(name=>name.endsWith('.test.mjs')).map(name=>'tests/integration/'+name)]);run(['scripts/audit.mjs']);}
else throw Error('未知命令');
