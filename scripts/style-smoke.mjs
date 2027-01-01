import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {temporaryData,startService,removeTemporary} from '../tests/support/service.mjs';

const directory=await temporaryData();let service,browser;
try{
  service=await startService(directory);
  browser=await chromium.launch({headless:true,...(process.env.WORKBENCH_TEST_BROWSER?{executablePath:process.env.WORKBENCH_TEST_BROWSER}:{})});
  for(const width of [390,1366]){
    const page=await browser.newPage({viewport:{width,height:860}});
    await page.route('**/*',route=>new URL(route.request().url()).origin===service.origin?route.continue():route.abort());
    await page.goto(service.origin);
    const group=page.getByRole('group',{name:'数据入口'});
    const buttons=group.getByRole('button');
    assert.equal(await buttons.count(),2);
    const boxes=[];
    for(const button of await buttons.all()){
      await button.focus();await button.scrollIntoViewIfNeeded();
      const box=await button.boundingBox();assert.ok(box&&box.width>=24&&box.height>=24&&box.x>=0&&box.x+box.width<=width+1,'入口按钮不得超出视口或过小');
      assert.ok(await button.evaluate(element=>element===document.activeElement));
      boxes.push(box);
    }
    assert.ok(boxes[0].x+boxes[0].width<=boxes[1].x+1||boxes[0].y+boxes[0].height<=boxes[1].y+1,'两个入口不得遮挡');
    await page.getByRole('button',{name:'载入虚构商品'}).click();
    await page.locator('.studio-stat strong').first().filter({hasText:/[1-9]/}).waitFor();
    console.log(`${width}px：两入口可见、可键盘聚焦、互不遮挡，可载入示例。`);
    await page.close();
  }
}finally{await browser?.close();await service?.stop();await removeTemporary(directory);}
