import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
test('原生进程只监听回环；只有 Docker 内显式选择容器模式才切换监听，浏览器来源不变',()=>{
  const {deployment}=require('../../dist/api/server/local/deployment.js');
  const local={port:4173,bind:'127.0.0.1',authority:'127.0.0.1:4173',container:false};
  assert.deepEqual(deployment(undefined,undefined,false),local);
  assert.deepEqual(deployment('4173',undefined,true),local);
  assert.throws(()=>deployment('4184','container',false));
  assert.throws(()=>deployment('4184','public',true));
  for(const invalid of ['0','99','65536','abc'])assert.throws(()=>deployment(invalid,'container',true));
  assert.deepEqual(deployment('4184','container',true),{port:4184,bind:'0.0.0.0',authority:'127.0.0.1:4184',container:true});
});
test('服务器模板固定工作目录、专用服务账号和状态目录，未开放公网监听',()=>{
  const unit=readFileSync('deploy/selection-workbench.service','utf8');
  for(const directive of ['User=selection-workbench','WorkingDirectory=/opt/selection-workbench','StateDirectory=selection-workbench','UMask=0077','NoNewPrivileges=yes','ProtectSystem=strict','dist/api/server/main.js'])assert.ok(unit.includes(directive),directive);
  assert.doesNotMatch(unit,/0\.0\.0\.0/);
});
test('Linux 主机使用 systemd 自带的单元语义检查，不安装或启动客户服务',context=>{
  const probe=process.platform==='linux'?spawnSync('systemd-analyze',['--version'],{encoding:'utf8'}):null;
  if(!probe||probe.status!==0){context.skip('该主机没有 systemd-analyze');return;}
  const result=spawnSync('systemd-analyze',['verify','--man=no','--generators=no','deploy/selection-workbench.service'],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
});
