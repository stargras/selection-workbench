import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile,mkdtemp } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { archiveFixture } from '../support/fixture.mjs';
import { startService,temporaryData,removeTemporary } from '../support/service.mjs';
test('在线备份可重开；本机 CSV 导出成功且不覆盖既有文件',async()=>{
  const dir=await temporaryData();let service;
  try {
    service=await startService(dir);await service.api('/api/selection-history/archive',archiveFixture());
    const run=(args)=>execFileSync(process.execPath,args,{env:{...process.env,WORKBENCH_DATA_DIR:dir},stdio:'pipe'});
    const oldPlan={enabled:true,time:'10:05',windowKey:'week',category:'家居 / 收纳',file:'daily.csv',account:''};
    assert.ok((await service.api('/api/schedule',oldPlan,'PUT')).ok);
    const originalUrl='https://team.feishu.cn/base/DemoBase12345?table=tblDemoTable';
    assert.ok((await service.api('/api/integrations/feishu',{url:originalUrl},'PUT')).ok);
    const saved=join(dir,'backup.sqlite'),csv=join(dir,'snapshots.csv');
    run(['scripts/backup.mjs',saved]);assert.throws(()=>run(['scripts/backup.mjs',saved]));
    const db=new DatabaseSync(saved,{readOnly:true});
    try{assert.equal(db.prepare("SELECT count(*) AS count FROM records WHERE kind='snapshots'").get().count,1);}finally{db.close();}
    run(['scripts/export-table.mjs','snapshots',csv]);assert.match(await readFile(csv,'utf8'),/810001/);
    assert.throws(()=>run(['scripts/export-table.mjs','snapshots',csv]));
    const target=join(await mkdtemp(join(dir,'recovery-')),'new');
    run(['scripts/restore.mjs',saved,target]);assert.throws(()=>run(['scripts/restore.mjs',saved,target]));
    const restored=await startService(target);try{
      assert.equal((await(await restored.api('/api/selection-history/batches')).json()).items.length,1);
      assert.equal((await(await restored.api('/api/schedule')).json()).settings.enabled,false);
      assert.equal((await(await service.api('/api/schedule')).json()).settings.enabled,true);
      assert.equal((await(await restored.api('/api/integrations/feishu')).json()).url,'');
      assert.equal((await(await service.api('/api/integrations/feishu')).json()).url,originalUrl);
    }finally{await restored.stop();}
  }finally{if(service)await service.stop();await removeTemporary(dir);}
});
