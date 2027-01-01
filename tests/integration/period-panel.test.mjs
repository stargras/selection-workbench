import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
test('网页失败后由运营决定是否按原范围重试；只重放一次，不再请求模型或假报成功',async()=>{
  const code=await build({stdin:{contents:`import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
    import Panel from './client/src/pages/selection-workbench/CategoryPeriodPanel';flushSync(()=>createRoot(document.querySelector('main')).render(<Panel/>));`,
    resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,tsconfig:'tsconfig.client.json',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
  const dom=new JSDOM('<main></main>',{url:'http://localhost',runScripts:'outside-only'}),{window}=dom;const calls=[];
  try{
    window.fetch=async(path,options)=>{calls.push([path,JSON.parse(options.body)]);return path==='/api/ai/analyze'?
      {ok:true,json:async()=>({steps:['read','compare']})}:{ok:false,json:async()=>({message:'来源暂不可用'})};};
    window.eval(code.outputFiles[0].text);const button=text=>[...window.document.querySelectorAll('button')].find(item=>item.textContent===text);
    const until=async check=>{for(let index=0;index<150&&!check();index++)await delay(20);assert.ok(check());};
    assert.equal(calls.length,0);button('按问题调用模型规划').click();
    await until(()=>button('按原范围重试一次（不用模型）'));
    assert.equal(calls.length,2);button('按原范围重试一次（不用模型）').click();
    await until(()=>window.document.querySelector('output').textContent.includes('不再重试'));
    assert.deepEqual(calls[1],calls[2]);assert.equal(calls.length,3);
    assert.equal(button('按原范围重试一次（不用模型）'),undefined);
  }finally{dom.window.close();}
});
