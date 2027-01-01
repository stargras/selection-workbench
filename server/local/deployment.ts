export function deployment(rawPort:string|undefined,mode:string|undefined,insideDocker:boolean){
  const port=Number(rawPort??4173);
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('请选择 1024–65535 的空闲本机端口');
  const container=mode==='container';
  if(mode!==undefined&&(!container||!insideDocker))throw Error('容器监听仅允许在 Docker 内显式启用');
  return {port,bind:container?'0.0.0.0':'127.0.0.1',authority:`127.0.0.1:${port}`,container};
}
