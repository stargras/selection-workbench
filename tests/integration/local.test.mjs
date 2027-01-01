import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import parser from '../../dist/api/server/local/inbox-parser.cjs';
import { startService,temporaryData,removeTemporary } from '../support/service.mjs';
import { archiveFixture,exportCsv,shanghaiDay } from '../support/fixture.mjs';

test('同源本机 API、单点七日历史、重复导入、人工跟进和重启持久化',async()=>{
  const dir=await temporaryData();let service;
  try {
    service=await startService(dir);
    const sample=archiveFixture(),post=(path,body,method)=>service.api('/api/selection-history/'+path,body,method);
    const target='https://team.feishu.cn/base/DemoBase12345?table=tblDemoTable';
    assert.equal((await(await service.api('/api/integrations/feishu',{url:target},'PUT')).json()).url,target);
    assert.equal((await(await service.api('/api/integrations/feishu')).json()).configured,false);
    assert.equal((await service.api('/api/integrations/feishu/preview',{})).status,503);
    assert.equal((await service.api('/api/integrations/feishu/append',{})).status,400);
    assert.equal((await fetch(service.origin+'/api/status')).status,403);
    assert.equal((await fetch(service.origin+'/api/status',{headers:{'X-Workbench-Local':'1',Origin:'https://outside.invalid'}})).status,403);
    assert.equal((await fetch(service.origin+'/.env')).status,404);
    const replay=await (await service.api('/api/review/one-observation')).json();
    assert.equal(replay.synthetic,true);assert.equal(replay.lineAllowed,false);
    assert.equal(replay.points.filter(item=>item.value!==null).length,1);
    assert.equal((await (await post('batches')).json()).items.length,0);
    assert.equal((await service.api('/api/ai/analyze',{task:'虚构样例'})).status,503);
    assert.equal((await post('archive',{...sample,sourceEvidence:'synthetic'})).status,400);
    const first=await post('archive',sample);const receipt=await first.json();assert.equal(first.status,201,JSON.stringify(receipt));assert.equal(receipt.addedSnapshots,1);
    assert.equal((await (await post('archive',sample)).json()).duplicateSnapshots,1);
    const day=sample.observations[0].businessDate,start=shanghaiDay(Date.now()-6*86400000);
    const query=await (await post('query',{productIds:['810001'],start,end:day,range:'seven-days',metric:'gmv',windowKey:'week',scopes:[sample.observations[0].scope]})).json();
    const history=query.histories[0];assert.equal(history.points.length,7);assert.equal(history.points.filter(item=>item.snapshotId).length,1);
    assert.equal(history.lineAllowed,false);assert.ok(history.points.filter(item=>!item.snapshotId).every(item=>item.value.lo===null));
    assert.equal((await post('followups',{productId:'810001',productName:'收纳盒',note:'待核曝光',owner:'运营',status:'继续观察'},'PUT')).ok,true);
    assert.equal((await (await service.api('/api/retention/preview',{})).json()).deleted.batches,0);
    await service.stop();service=await startService(dir);
    assert.equal((await (await post('batches')).json()).items.length,1);
    assert.equal((await (await post('followups?productIds=810001')).json()).items[0].note,'待核曝光');
  }finally{if(service)await service.stop();await removeTemporary(dir);}
});
test('显式请求才调用模型；模拟传输独立于真实模型质量验收',async()=>{
  let calls=0;
  const provider=createServer(async(req,res)=>{let body='';for await(const part of req)body+=part;
    assert.equal(JSON.parse(body).model,'fixture');calls++;res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({choices:[{message:{content:calls===1?'{"result":{"ok":true}}':'无效 JSON'}}]}));});
  provider.listen(0,'127.0.0.1');await once(provider,'listening');const dir=await temporaryData();let service;
  try {
    service=await startService(dir,{WORKBENCH_MODEL:'fixture',WORKBENCH_MODEL_URL:`http://127.0.0.1:${provider.address().port}/chat/completions`});
    const {archive}=await parser.readExport(exportCsv(),'daily.csv');
    const receipt=await service.api('/api/selection-history/archive',archive);
    assert.equal(receipt.status,201);
    assert.equal((await receipt.json()).addedSnapshots,1);
    assert.equal(calls,0);
    assert.deepEqual(await (await service.api('/api/ai/analyze',{task:'仅用虚构数据'})).json(),{ok:true});
    assert.equal((await service.api('/api/ai/analyze',{task:'仅用虚构数据'})).status,502);
    assert.equal(calls,2);
  }finally{if(service)await service.stop();await new Promise(resolve=>provider.close(resolve));await removeTemporary(dir);}
});
