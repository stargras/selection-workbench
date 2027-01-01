import assert from 'node:assert/strict';
if(!process.argv.includes('--confirm-live'))throw Error('这是真实外部调用，可能计费；确认后使用 npm run test:model -- --confirm-live。');
const port=Number(process.env.WORKBENCH_PORT||4173);
const response=await fetch(`http://127.0.0.1:${port}/api/ai/analyze`,{method:'POST',headers:{'Content-Type':'application/json','X-Workbench-Local':'1'},
  body:JSON.stringify({task:'固定虚构测试。只有一条 P1 的七日滚动 GMV 观测，100–200元，不能推断七天逐日销量。仅返回 JSON：evidence 为字符串 P1.gmv，canInferDaily 为布尔值 false，explanation 为中文原因。'}),signal:AbortSignal.timeout(85000)});
if(!response.ok)throw Error(`调用未成功（HTTP ${response.status}），不计作通过。`);
const result=await response.json();assert.equal(result.evidence,'P1.gmv');assert.equal(result.canInferDaily,false);assert.ok(typeof result.explanation==='string'&&result.explanation.trim());
console.log('真实服务结构化冒烟通过。单样例，不代表模型质量基准或运营采纳率。');
