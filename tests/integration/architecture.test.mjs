import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {isBuiltin} from 'node:module';
import {posix} from 'node:path';
import ts from 'typescript';
import {inspectDocuments} from '../../scripts/document-inventory.mjs';
function* sources(dir){
  for(const file of readdirSync(dir,{withFileTypes:true})){
    const path=dir+'/'+file.name;
    if(file.isDirectory())yield* sources(path);else if(/\.(?:ts|tsx)$/.test(file.name))yield path;
  }
}
function forbidden(owner,specifier){
  const target=specifier.startsWith('.')?posix.normalize(posix.join(posix.dirname(owner),specifier)):specifier;
  const server=target.startsWith('server/')||target.startsWith('@nestjs/')||isBuiltin(target);
  const browser=target.startsWith('client/')||target.startsWith('@client/')||target.startsWith('@/');
  if(owner.startsWith('shared/'))return server||browser||target==='react';
  if(owner.startsWith('client/'))return server;
  return browser;
}
test('源码依赖边界：浏览器不导入 Node/Nest，协议合同不依赖 UI/服务，服务不导入组件',()=>{
  const issues=[];
  for(const dir of ['client/src','server','shared'])for(const path of sources(dir)){
    for(const spec of ts.preProcessFile(readFileSync(path,'utf8'),true,true).importedFiles){
      if(forbidden(path,spec.fileName))issues.push(`${path}: ${spec.fileName}`);
    }
  }
  assert.deepEqual(issues,[]);assert.ok(forbidden('shared/a.ts','../client/x'));assert.ok(forbidden('client/src/x.ts','node:sqlite'));
});
test('文档审查会拦住孤立的指南及过期的运行命令',()=>{
  const docs=new Map([['README.md','[开始](docs/start.md)'],['docs/start.md','运行 `npm run missing`'],['hidden.md','未收录']]);
  assert.deepEqual(inspectDocuments(docs,{demo:'fixture'}),['docs/start.md: 未登记的 npm 脚本 missing','hidden.md: 无法从项目首页逐级找到']);
});
