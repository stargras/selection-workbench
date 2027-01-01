import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { startService,temporaryData,removeTemporary } from '../support/service.mjs';
import { exportCsv } from '../support/fixture.mjs';

test('服务恢复时独立执行已到期文件任务，不打开网页、不需要模型、不产生虚构观测',async()=>{
  const dir=await temporaryData();let service,modelCalls=0;
  const model=createServer((_request,response)=>{modelCalls++;response.setHeader('Content-Type','application/json');response.end(JSON.stringify({choices:[{message:{content:'{"ok":true}'}}]}));});
  model.listen(0,'127.0.0.1');await once(model,'listening');
  const config={WORKBENCH_MODEL:'synthetic-spy',WORKBENCH_MODEL_URL:`http://127.0.0.1:${model.address().port}/v1/chat/completions`};
  try{
    service=await startService(dir,config);
    const plan={enabled:true,time:'10:05',windowKey:'week',category:'家居 / 收纳',file:'daily.csv',account:''};
    assert.equal((await service.api('/api/schedule',plan,'PUT')).ok,true);
    await service.stop();service=undefined;
    await writeFile(join(dir,'inbox',plan.file),exportCsv());
    const db=new DatabaseSync(join(dir,'workbench.sqlite'));
    try{db.prepare("UPDATE settings SET value=? WHERE key='schedule'").run(JSON.stringify({settings:plan,next:Date.now()-1000}));}
    finally{db.close();}
    service=await startService(dir,config);
    assert.equal((await(await service.api('/api/status')).json()).modelConfigured,true);
    const deadline=Date.now()+10000;let result;
    do{
      const state=await(await service.api('/api/schedule')).json();
      result=state.runs[0];if(result&&result.status!=='running')break;
      await delay(100);
    }while(Date.now()<deadline);
    assert.equal(result?.status,'archived','须等首次运行结束；领取任务不等于已归档');
    assert.equal((await(await service.api('/api/selection-history/batches')).json()).items.length,1);
    assert.equal(modelCalls,0,'即使配置了模型，后台归档也不调用它');
    assert.equal((await service.api('/api/ai/analyze',{task:'显式虚构请求，仅用于校准计数器'})).status,201);
    assert.equal(modelCalls,1,'正对照：同一服务的显式请求确实可达计数器');
    await service.stop();service=undefined;
    assert.equal(modelCalls,1,'服务退出前没有延迟触发的新调用');
  }finally{if(service)await service.stop();await new Promise(done=>model.close(done));await removeTemporary(dir);}
});
