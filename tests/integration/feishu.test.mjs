import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {parseTarget,projectSnapshot,syncSnapshots}=require('../../dist/api/server/local/feishu.js');
const target=parseTarget('https://team.feishu.cn/base/DemoBase12345?table=tblDemoTable&view=ignored');
const credentials={appId:'fixture',secret:'only-a-synthetic-value'};
const record=projectSnapshot({'快照ID':'snapshot-one','业务日期':Date.parse('2026-12-15T00:00:00+08:00'),'类目路径':'家居 / 收纳','商品ID':'810001','商品名称':'演示盒','统计窗口':'近七日','GMV原文':'100–200','店铺名称':'not-exported','原始业务字段JSON':'not-exported'});
test('飞书仅接受具体授权表链接，投影排除店铺和原始业务行',()=>{
  assert.equal(target.url,'https://team.feishu.cn/base/DemoBase12345?table=tblDemoTable');
  assert.throws(()=>parseTarget('https://example.invalid/base/DemoBase12345?table=tblDemoTable'));
  assert.throws(()=>parseTarget('https://team.feishu.cn/wiki/Example?table=tblDemoTable'));
  assert.deepEqual(Object.keys(record).length,7);assert.equal(record['行业类目'],'家居 / 收纳');assert.equal(record['业务日期'],'2026-12-15');
  assert.ok(!JSON.stringify(record).includes('not-exported'));
});
test('只读预览不写云表，确认时重读目标，验证回执与去重；不覆盖、不删除',async()=>{
  let creates=0;const keys=[];
  const transport=async(raw,options)=>{
    const url=new URL(raw);assert.equal(url.origin,'https://open.feishu.cn');
    const ok=data=>Response.json({code:0,data});
    if(url.pathname.endsWith('/tenant_access_token/internal'))return Response.json({code:0,tenant_access_token:'synthetic'});
    assert.equal(options.headers.Authorization,'Bearer synthetic');
    if(url.pathname.endsWith('/fields'))return ok({items:Object.keys(record).map(field_name=>({field_name,type:1})),has_more:false});
    if(url.pathname.endsWith('/records'))return ok({items:keys.map(key=>({fields:{'快照ID':[{text:key}]}})),has_more:false});
    assert.ok(url.pathname.endsWith('/batch_create'));assert.match(url.searchParams.get('client_token'),/^[\da-f-]{36}$/);
    assert.deepEqual(JSON.parse(options.body).records,[{fields:record}]);creates++;keys.push(record['快照ID']);
    return ok({records:[{record_id:'testrecord'}]});
  };
  const preview=await syncSnapshots(target,[record],credentials,undefined,transport);assert.equal(creates,0);assert.equal(preview.planned,1);
  await assert.rejects(syncSnapshots(target,[record],credentials,'different',transport),/重新预览/);assert.equal(creates,0);
  assert.equal((await syncSnapshots(target,[record],credentials,preview.plan,transport)).written,1);
  const next=await syncSnapshots(target,[record],credentials,undefined,transport);assert.equal(next.planned,0);assert.equal(next.existing,1);
  await assert.rejects(syncSnapshots(target,[record],credentials,preview.plan,transport));assert.equal(creates,1);
});
