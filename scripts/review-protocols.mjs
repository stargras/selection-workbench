import assert from 'node:assert/strict';
import { startService, temporaryData, removeTemporary } from '../tests/support/service.mjs';
import { connectClient, exerciseProtocols } from '../tests/support/protocol.mjs';

const directory=await temporaryData();let service,client;
try{
  service=await startService(directory);client=await connectClient(service.origin);
  const {names,history,rows}=await exerciseProtocols(service,client,assert);
  console.log('官方 MCP 客户端经 stdio 发现：'+names.join('、'));
  console.log(`REST 与 MCP 对账：${history.points.length} 个日期、${history.observedDays} 个有效观测；允许连线：${history.lineAllowed}`);
  console.table(rows);
  console.log('全部固定样例在两端一致。未登录店铺、未调用模型；证据合规不代表运营建议有效。');
}finally{await client?.close();await service?.stop();await removeTemporary(directory);}
