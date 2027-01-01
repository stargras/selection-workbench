import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {temporaryData,startService,removeTemporary} from '../support/service.mjs';
import {connectClient} from '../support/protocol.mjs';

const path='/api/v1/category-periods',name='review_category_periods';
const sample={source:'example',categories:['收纳','清洁'],start:'2026-09',end:'2026-11',operation:'compare'};
test('自然月取数、汇总、比较使用同一事实表，不把缺失、区间交叠或变口径说成下跌',async()=>{
  const dir=await temporaryData();let service,client;
  try{
    service=await startService(dir);const response=await service.api(path,sample);assert.equal(response.status,200);
    const data=await response.json();assert.equal(data.cells.length,6);assert.equal(data.observed,5);
    assert.equal(data.requiresHumanReview,true);assert.equal(data.unit,'CNY');assert.equal(data.relations.length,7);
    assert.ok(data.relations.some(item=>item.axis==='time'&&item.result==='lower'));
    assert.ok(data.relations.some(item=>item.result==='overlap'));assert.ok(data.relations.some(item=>item.result==='missing'));
    assert.deepEqual(data.summaries.map(row=>[row.category,row.lo,row.hi]),[['收纳',290,360],['清洁',null,null]]);
    const ids=new Set(data.cells.map(cell=>cell.id));assert.ok(data.relations.every(item=>ids.has(item.from)&&ids.has(item.to)));
    client=await connectClient(service.origin);const call=args=>client.callTool({name,arguments:args});
    assert.deepEqual((await call(sample)).structuredContent,data);
    for(const operation of ['read','summarize']){
      const args={...sample,operation};const rest=await(await service.api(path,args)).json();
      assert.deepEqual((await call(args)).structuredContent,rest);assert.equal(rest.relations.length,0);
    }
    assert.equal((await service.api(path,{...sample,start:'2025-01'})).status,400);
    assert.equal((await service.api(path,{...sample,categories:['收纳','收纳']})).status,400);
    assert.equal((await service.api(path,{...sample,filename:'other.json'})).status,400);
    assert.equal((await service.api(path,{...sample,source:'export'})).status,503);
    assert.equal((await call({...sample,source:'export'})).isError,true);
  }finally{await client?.close();await service?.stop();await removeTemporary(dir);}
});
test('运营指定的月度文件不入库：零与缺项分开，不混统计口径；MCP 需另行授权',async()=>{
  const dir=await temporaryData(),file=join(dir,'periods.json');let service,blocked,allowed;
  try{
    const row=(category,month,basis,lo,hi)=>({category,month,basis,lo,hi});
    await writeFile(file,JSON.stringify({version:1,metric:'gmv',unit:'CNY',period:'calendar_month',timezone:'Asia/Shanghai',rows:[
      row('收纳','2026-09','A',0,0),row('收纳','2026-10','B',1,2),row('清洁','2026-10','B',1,2),row('清洁','2026-10','C',4,5)]}));
    service=await startService(dir,{WORKBENCH_PERIOD_FILE:file});const args={...sample,source:'export'};
    const data=await(await service.api(path,args)).json();assert.equal(data.cells[0].lo,0);
    assert.ok(data.relations.some(item=>item.result==='incomparable'));
    assert.ok(data.cells.some(cell=>cell.state==='ambiguous'));
    assert.ok(data.summaries.every(row=>row.lo===null&&row.hi===null));
    blocked=await connectClient(service.origin);allowed=await connectClient(service.origin,'',true);
    assert.equal((await blocked.callTool({name,arguments:args})).isError,true);
    assert.deepEqual((await allowed.callTool({name,arguments:args})).structuredContent,data);
    assert.ok(!JSON.stringify(data).includes(file));assert.equal((await(await service.api('/api/selection-history/batches')).json()).items.length,0);
  }finally{await allowed?.close();await blocked?.close();await service?.stop();await removeTemporary(dir);}
});
test('导出文件不接受重复记录、逆向区间和非自然月；一律不代入演示数据',async()=>{
  const dir=await temporaryData(),file=join(dir,'months.json');let service;
  const row={category:'收纳',month:'2026-12',basis:'B',lo:0,hi:0};
  const base={version:1,metric:'gmv',unit:'CNY',period:'calendar_month',timezone:'Asia/Shanghai',rows:[row]};
  try{
    service=await startService(dir,{WORKBENCH_PERIOD_FILE:file});const args={source:'export',start:'2026-12',end:'2027-01',categories:['收纳'],operation:'summarize'};
    for(const invalid of [{...base,rows:[row,row]},{...base,rows:[{...row,lo:5}]},{...base,period:'rolling_30'}]){
      await writeFile(file,JSON.stringify(invalid));assert.equal((await service.api(path,args)).status,503);
    }
    await writeFile(file,JSON.stringify({...base,rows:[row,{...row,month:'2027-01',lo:1,hi:2}]}));
    const data=await(await service.api(path,args)).json();
    assert.deepEqual(data.cells.map(cell=>cell.month),['2026-12','2027-01']);assert.equal(data.summaries[0].hi,2);
    await writeFile(file,'invalid');assert.deepEqual(await(await service.api(path,args)).json(),data);
  }finally{await service?.stop();await removeTemporary(dir);}
});
