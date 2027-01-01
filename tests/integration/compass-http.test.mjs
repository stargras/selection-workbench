import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { startService,temporaryData,removeTemporary } from '../support/service.mjs';
test('在线入口受同源限制；离线启动、查状态和拒绝未授权请求均不创建浏览器资料',async()=>{
  const dir=await temporaryData();let service;
  try{
    service=await startService(dir);
    const {origin,api}=service;
    assert.equal((await api('/api/compass/status')).status,200);
    assert.equal((await (await api('/api/compass/status')).json()).phase,'closed');
    assert.equal((await fetch(origin+'/api/compass/open',{method:'POST',headers:{'X-Workbench-Local':'1',Origin:'https://outside.invalid','Content-Type':'application/json'},body:'{}'})).status,403);
    assert.equal((await api('/api/compass/confirm',{shop:'甲店'})).status,400);
    const request={shop:'甲店',category:'个护家清 / 个人护理 / 全部',windowKey:'week',pages:1,mode:'follow'};
    assert.equal((await api('/api/compass/collect',request)).status,409);
    assert.equal((await api('/api/compass/collect',{...request,pages:21})).status,400);
    assert.equal((await(await api('/api/selection-history/batches')).json()).items.length,0);
    assert.equal(existsSync(join(dir,'compass-browser')),false);
  }finally{if(service)await service.stop();await removeTemporary(dir);}
});
