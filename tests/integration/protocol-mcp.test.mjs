import test from 'node:test';
import assert from 'node:assert/strict';
import { startService, temporaryData, removeTemporary } from '../support/service.mjs';
import { archiveFixture, shanghaiDay } from '../support/fixture.mjs';
import { connectClient, exerciseProtocols, historyPath, sample } from '../support/protocol.mjs';

test('SDK stdio 握手、工具发现、输入输出合同与 REST 同值；无授权不读取本机记录',async()=>{
  const directory=await temporaryData();let service,client;
  try{
    service=await startService(directory);client=await connectClient(service.origin);
    await exerciseProtocols(service,client,assert);
    const call=args=>client.callTool({name:'query_product_history',arguments:args});
    assert.match((await call({...sample,source:'local'})).content[0].text,/未获/);
    for(const args of [{...sample,end:'2026-02-30'},{...sample,endpoint:'unavailable'}]){
      assert.equal((await call(args)).isError,true);
    }
    assert.equal((await(await service.api('/api/selection-history/batches')).json()).items.length,0);
    await service.stop();service=null;
    assert.equal((await call(sample)).isError,true);
  }finally{await client?.close();await service?.stop();await removeTemporary(directory);}
});

test('只有启动时列出的商品可读 SQLite，无法在工具参数扩权，不串同一商品的不同口径',async()=>{
  const directory=await temporaryData();let service,client;
  try{
    service=await startService(directory);client=await connectClient(service.origin,sample.productId);
    const args={...sample,source:'local',end:shanghaiDay()};
    const call=input=>client.callTool({name:'query_product_history',arguments:input});
    const data=archiveFixture();data.observations[0].shopName='PRIVATE_SHOP';data.fileName='PRIVATE_FILE.csv';
    assert.equal((await service.api('/api/selection-history/archive',data)).status,201);
    const other=structuredClone(data);other.fingerprint='c3'.repeat(32);other.observations[0].productId='810002';other.observations[0].scope.category='PRIVATE_CATEGORY';
    assert.equal((await service.api('/api/selection-history/archive',other)).status,201);
    const result=await call(args);
    assert.deepEqual(result.structuredContent,await(await service.api(historyPath(args))).json());
    assert.equal(result.structuredContent.observedDays,1);assert.doesNotMatch(JSON.stringify(result),/PRIVATE|batchId|snapshotId|scopeKey/);
    assert.match((await call({...args,productId:'810002'})).content[0].text,/未获/);
    assert.equal((await call({...args,productId:'810002',allowlist:['810002']})).isError,true);
    other.fingerprint='d4'.repeat(32);other.observations[0].productId=sample.productId;
    assert.equal((await service.api('/api/selection-history/archive',other)).status,201);
    assert.equal((await call(args)).structuredContent.status,'ambiguous_scope');
  }finally{await client?.close();await service?.stop();await removeTemporary(directory);}
});
