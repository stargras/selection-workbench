import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { startService, temporaryData, removeTemporary } from '../support/service.mjs';

test('网页逐项解释来自回环 REST，切换用途会替换旧结果',async context=>{
  const bundle=await build({
    stdin:{contents:`
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import CollectorPanel from './client/src/pages/selection-workbench/CollectorPanel';
      flushSync(()=>createRoot(document.querySelector('main')).render(<CollectorPanel active />));
    `,resolveDir:process.cwd(),loader:'tsx'},
    bundle:true,write:false,tsconfig:'tsconfig.client.json',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},
  });
  const directory=await temporaryData();let service,dom;
  try{
    service=await startService(directory);
    dom=new JSDOM('<main></main>',{url:service.origin,runScripts:'outside-only'});
    const {window}=dom,requests=[];
    window.fetch=(path,options)=>{
      assert.equal(path,'/api/v1/evidence-explanations');
      requests.push(JSON.parse(options.body));
      return fetch(new URL(path,service.origin),options);
    };
    window.eval(bundle.outputFiles[0].text);
    const panel=window.document.querySelector('#workbench-collection');
    panel.querySelector('summary').click();
    async function check(buttonText,expected){
      const button=Array.from(panel.querySelectorAll('button')).find(item=>item.textContent===buttonText);
      assert.ok(button,buttonText);
      button.click();
      await context.waitFor(()=>{
        const rows=Array.from(panel.querySelectorAll('ul[aria-label="逐项引用解释"] li'));
        assert.equal(rows.length,expected.length);
        expected.forEach((pattern,index)=>assert.match(rows[index].textContent,pattern));
        assert.match(panel.textContent,/“因此销量上涨”仍需运营验证/);
      },{timeout:5000});
    }
    await check('核对金额和缺失件数',[/P1\.gmv.*100–200.*支持观察/,/P1\.qty.*未提供.*仅作缺失背景/]);
    await check('核对两款商品的金额比较',[/P1\.gmv.*同口径比较.*P2\.gmv/,/P2\.gmv.*同口径比较.*P1\.gmv/,/P1\.qty.*仅作缺失背景/]);
    await check('核对缺项及金额背景',[/P1\.qty.*支持缺项核对/,/P1\.gmv.*仅作已记录背景/]);
    await check('复现越界引用 P3',[/P3\.gmv.*本次快照无此引用/]);
    assert.match(panel.querySelector('output').textContent,/本次快照之外/);
    assert.deepEqual(requests.map(item=>item.basis),['observation','comparison','gap','observation']);
  }finally{dom?.window.close();await service?.stop();await removeTemporary(directory);}
});
