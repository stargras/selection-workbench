import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function temporaryData(){return mkdtemp(join(tmpdir(),'workbench-review-'));}
export async function startService(directory, extra={}) {
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const origin=`http://127.0.0.1:${port}`;
  const processHandle=spawn(process.execPath,['dist/api/server/main.js'],{stdio:['ignore','pipe','pipe'],
    env:{...process.env,WORKBENCH_DATA_DIR:directory,WORKBENCH_PORT:String(port),WORKBENCH_MODEL:'',WORKBENCH_MODEL_URL:'',WORKBENCH_MODEL_KEY:'',WORKBENCH_FEISHU_APP_ID:'',WORKBENCH_FEISHU_APP_SECRET:'',WORKBENCH_FEISHU_BASE_URL:'',WORKBENCH_PERIOD_FILE:'',WORKBENCH_RETENTION:'preview',...extra}});
  let diagnostics='';for (const stream of [processHandle.stdout,processHandle.stderr])stream.on('data',part=>{diagnostics=(diagnostics+part).slice(-3000);});
  const closed=once(processHandle,'exit');
  const api=(path,body,method=body===undefined?'GET':'POST')=>fetch(origin+path,{method,headers:{'X-Workbench-Local':'1','Content-Type':'application/json',Origin:origin},
    body:body===undefined?undefined:JSON.stringify(body)});
  async function stop(){if(processHandle.exitCode===null && !processHandle.signalCode)processHandle.kill();await closed;}
  for(let attempt=0;attempt<100;attempt++) {
    if(processHandle.exitCode!==null)break;
    try{if((await api('/api/status')).ok)return {origin,api,stop};}catch{}
    await delay(100);
  }
  await stop();throw Error(`服务未启动：${diagnostics}`);
}
export const removeTemporary=directory=>rm(directory,{recursive:true,force:true});
