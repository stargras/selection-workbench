import test from 'node:test';
import assert from 'node:assert/strict';
import { startService, temporaryData, removeTemporary } from '../support/service.mjs';
import { archiveFixture, shanghaiDay } from '../support/fixture.mjs';

const sample='/api/v1/products/810001/history?source=example&metric=gmv&window=week&end=2026-12-07';
test('v1：REST 的七个位置只有一条观测；失败样例是业务拒绝，不是网络错误',async()=>{
  const directory=await temporaryData();let service;
  try {
    service=await startService(directory);
    const response=await service.api(sample);assert.equal(response.status,200);
    const history=await response.json();
    assert.equal(history.source,'example');assert.equal(history.observedDays,1);
    assert.equal(history.points.length,7);assert.equal(history.lineAllowed,false);
    assert.equal(history.points.filter(point=>point.lo!==null).length,1);
    const check=await service.api('/api/v1/evidence-checks',{basis:'observation',references:['P3.gmv']});
    assert.equal(check.status,200);assert.equal((await check.json()).verdict,'reject');
    const mixed={basis:'observation',references:['P1.gmv','P1.qty']};
    assert.deepEqual(await(await service.api('/api/v1/evidence-checks',mixed)).json(),{
      ...mixed,source:'example',verdict:'pass',requiresHumanReview:true,
      reason:'P1.gmv、P1.qty 属于本次样本；引用成立，但建议是否有效仍需运营判断。',
    });
    assert.equal((await service.api('/api/v1/evidence-explanations',mixed)).status,200);
    assert.equal((await service.api(sample+'&endpoint=x')).status,400);
    assert.equal((await service.api(sample.replace('2026-12-07','2026-02-30'))).status,400);
    assert.equal((await service.api('/api/v1/evidence-checks',{basis:'gap',references:[],extra:true})).status,400);
    assert.equal((await service.api(sample.replace('810001','810002'))).status,404);
    assert.equal((await fetch(service.origin+sample)).status,403);
    const before=await(await service.api('/api/selection-history/batches')).json();assert.equal(before.items.length,0);
    const live=sample.replace('source=example','source=local').replace('2026-12-07',shanghaiDay());
    assert.equal((await(await service.api(live)).json()).status,'empty');
    const archive=archiveFixture();await service.api('/api/selection-history/archive',archive);
    const actual=await(await service.api(live)).json();assert.equal(actual.source,'local');assert.equal(actual.observedDays,1);
    assert.ok(!JSON.stringify(actual).includes('batch.csv'));
    const second=structuredClone(archive);second.fingerprint='b2'.repeat(32);second.observations[0].scope.category='不同类目';
    assert.equal((await service.api('/api/selection-history/archive',second)).status,201);
    const ambiguous=await(await service.api(live)).json();assert.equal(ambiguous.status,'ambiguous_scope');
    assert.equal(ambiguous.lineAllowed,false);assert.deepEqual(ambiguous.points,[]);
  } finally {if(service)await service.stop();await removeTemporary(directory);}
});
