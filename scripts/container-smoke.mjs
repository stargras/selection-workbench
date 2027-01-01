import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {get} from 'node:http';
import {createServer} from 'node:net';
import {fileURLToPath} from 'node:url';
import {archiveFixture,shanghaiDay} from '../tests/support/fixture.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const project=`workbench-smoke-${randomUUID()}`;
const localHeaders={'X-Workbench-Local':'1'};
function docker(args,options={}){
  const result=spawnSync('docker',args,{cwd:root,encoding:'utf8',...options});
  if(result.error?.code==='ENOENT')throw Error('没有 Docker CLI。请在运行 Docker Engine 和 Compose 的主机上执行容器验收。');
  if(result.error)throw result.error;
  if(result.status!==0)throw Error(`docker ${args.join(' ')} 失败：${result.stderr||result.signal||result.status}`);
  return result.stdout?.trim();
}
async function freePort(){
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const {port}=probe.address();await new Promise(resolve=>probe.close(resolve));return port;
}
async function main(){
  docker(['compose','version']);docker(['info','--format','{{.ServerVersion}}']);
  const port=String(await freePort()),origin=`http://127.0.0.1:${port}`;
  const env={...process.env,WORKBENCH_CONTAINER_PORT:port};
  const compose=(args,options)=>docker(['compose','-p',project,'-f','compose.yaml',...args],{env,...options});
  const visible={stdio:'inherit'},up=['up','-d','--wait','--wait-timeout','120'];
  const fetchLocal=async(path,options={})=>{
    try{return await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(5000),...options,
      headers:{...options.headers,Connection:'close'}});}
    catch(error){throw Error(`${options.method??'GET'} ${path}: ${error.cause?.code??error.message}`,{cause:error});}
  };
  const api=async(path,body,status=200)=>{
    const response=await fetchLocal(path,body===undefined?{headers:localHeaders}:
      {method:'POST',headers:{...localHeaders,'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)});
    assert.equal(response.status,status,path);return response.json();
  };
  const inspect=()=>{
    const id=compose(['ps','-q','workbench']);assert.match(id,/^[a-f0-9]{12,64}$/);
    const [info]=JSON.parse(docker(['inspect',id]));
    assert.equal(info.State.Health.Status,'healthy');
    assert.deepEqual(info.NetworkSettings.Ports[`${port}/tcp`],[{HostIp:'127.0.0.1',HostPort:port}]);
    assert.equal(info.Config.User,'node');assert.equal(info.HostConfig.ReadonlyRootfs,true);
    assert.deepEqual(info.Mounts.filter(mount=>mount.Type==='bind'),[]);
    const volume=info.Mounts.find(mount=>mount.Destination==='/var/lib/selection-workbench');
    assert.equal(volume?.Type,'volume');assert.ok(volume.Name);assert.equal(volume.RW,true);
    return {id:info.Id,volume:volume.Name};
  };
  try{
    compose([...up,'--build'],visible);
    const first=inspect(),page=await fetchLocal('/');
    assert.equal(page.status,200);const html=await page.text();assert.match(html,/选品工作台/);
    const asset=html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];assert.ok(asset);
    const script=await fetchLocal(asset);assert.equal(script.status,200);assert.ok((await script.arrayBuffer()).byteLength>0);
    assert.equal((await api('/api/status')).modelConfigured,false);
    assert.equal((await fetchLocal('/api/status')).status,403);
    assert.equal((await fetchLocal('/api/status',{headers:{...localHeaders,Origin:'https://outside.invalid'}})).status,403);
    const badHost=await new Promise((resolve,reject)=>get(origin+'/api/status',{headers:{...localHeaders,Host:'outside.invalid'},signal:AbortSignal.timeout(5000)},response=>{
      response.resume();resolve(response.statusCode);
    }).on('error',reject));assert.equal(badHost,403);
    assert.equal((await api('/api/compass/status')).desktopRequired,true);
    await api('/api/compass/open',{},409);
    const steps=['read','summarize','compare'];
    const scope={source:'example',categories:['收纳','清洁'],start:'2026-09',end:'2026-11'};
    const receipt=JSON.parse(compose(['exec','-T','workbench','node','scripts/run-selection-skill.mjs','--input'],{input:JSON.stringify({scope,steps})}));
    assert.deepEqual(receipt.steps,steps);assert.equal(receipt.humanDecision,'pending');
    assert.deepEqual(receipt.receipts.map(result=>[result.observed,result.cells.length]),[[5,6],[5,6],[5,6]]);
    const day=shanghaiDay(),history=`/api/v1/products/810001/history?source=local&window=week&metric=gmv&end=${day}`;
    assert.equal((await api(history)).status,'empty');
    assert.equal((await api('/api/selection-history/archive',archiveFixture(day),201)).addedSnapshots,1);
    const before=await api(history);
    assert.equal(before.source,'local');assert.equal(before.observedDays,1);assert.equal(before.lineAllowed,false);
    assert.deepEqual(before.points.filter(point=>point.lo!==null).map(({lo,hi})=>[lo,hi]),[[100,200]]);
    console.log(`重建前：容器 ${first.id.slice(0,12)}，卷 ${first.volume}，已读回一条虚构商品观测。`);
    compose(['down'],visible);compose(up,visible);
    const second=inspect();assert.notEqual(second.id,first.id);assert.equal(second.volume,first.volume);
    console.log(`重建后：新容器 ${second.id.slice(0,12)} 已健康；从宿主新连接读取同一卷。`);
    assert.deepEqual(await api(history),before);
    assert.equal((await api('/api/selection-history/batches')).items.length,1);
    console.log(`PASS: ${first.id.slice(0,12)} → ${second.id.slice(0,12)}；原卷读回 810001，${day} GMV 100–200；三个 Skill 完成，等待人工确认。`);
  }finally{compose(['down','--volumes','--rmi','local'],visible);}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
