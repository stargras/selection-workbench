import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export const sample={productId:'810001',source:'example',window:'week',metric:'gmv',end:'2026-12-07'};
export const cases=JSON.parse(readFileSync(new URL('../fixtures/protocol-evidence.json',import.meta.url),'utf8'));
export function historyPath({productId,...query}){return `/api/v1/products/${productId}/history?${new URLSearchParams(query)}`;}
export async function connectClient(origin,ids='',allowPeriods=false){
  const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../../mcp/stdio.mjs',import.meta.url))],
    env:{WORKBENCH_PORT:new URL(origin).port,WORKBENCH_MCP_PRODUCT_IDS:ids,WORKBENCH_MCP_ALLOW_PERIOD_FILE:allowPeriods?'1':'0'},stderr:'pipe'});
  const client=new Client({name:'isolated-workbench-review',version:'1.0.0'});
  try{await client.connect(transport);return client;}catch(error){await transport.close();throw error;}
}
export async function exerciseProtocols(service,client,assert){
  const {tools}=await client.listTools();
  const names=tools.map(tool=>tool.name).sort();assert.deepEqual(names,['check_selection_evidence','explain_selection_evidence','query_product_history','review_category_periods']);
  const contract=await(await service.api('/api/v1/openapi.json')).json();
  assert.equal(contract.openapi,'3.1.0');
  const operations=Object.values(contract.paths).flatMap(path=>Object.values(path));
  assert.deepEqual(operations.map(operation=>operation.operationId).sort(),names);
  for(const tool of tools){
    assert.equal(tool.annotations.readOnlyHint,true);assert.equal(tool.annotations.openWorldHint,false);
    const op=operations.find(operation=>operation.operationId===tool.name);
    assert.deepEqual(Object.keys(tool.outputSchema.properties).sort(),Object.keys(op.responses['200'].content['application/json'].schema.properties).sort());
    assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(),
      (op.parameters?.map(param=>param.name)??Object.keys(op.requestBody.content['application/json'].schema.properties)).sort());
  }
  async function parity(name,args,path,body){
    const http=await service.api(path,body);assert.equal(http.status,200);
    const rest=await http.json();const mcp=await client.callTool({name,arguments:args});
    assert.ok(!mcp.isError);assert.deepEqual(mcp.structuredContent,rest);
    assert.deepEqual(JSON.parse(mcp.content[0].text),rest);return rest;
  }
  const history=await parity('query_product_history',sample,historyPath(sample));
  assert.equal(history.observedDays,1);assert.equal(history.points.length,7);assert.equal(history.lineAllowed,false);
  const rows=[];
  for(const {id,basis,references,expected,roles,support,values,partners} of cases){
    const args={basis,references};
    const result=await parity('check_selection_evidence',args,'/api/v1/evidence-checks',args);
    assert.equal(result.verdict,expected,id);assert.equal(result.requiresHumanReview,true);
    assert.deepEqual(Object.keys(result).sort(),['basis','reason','references','requiresHumanReview','source','verdict']);
    const detail=await parity('explain_selection_evidence',args,'/api/v1/evidence-explanations',args);
    const {items,claimAssessment,...legacy}=detail;
    assert.deepEqual(legacy,result,id);
    assert.equal(claimAssessment,'not_evaluated');
    assert.deepEqual(items.map(item=>item.reference),references,id);
    if(roles)assert.deepEqual(items.map(item=>item.role),roles,id);
    if(support)assert.deepEqual(items.map(item=>item.supportsBasis),support,id);
    if(values)assert.deepEqual(items.map(item=>item.value),values,id);
    if(partners)assert.deepEqual(items.map(item=>item.comparedWith),partners,id);
    rows.push({id,basis,references:references.join(' + '),expected,actual:result.verdict,roles:items.map(item=>item.role).join(' + ')});
  }
  for(const extra of [{source:'local'},{claim:'因此销量上涨'},{items:[]}]){
    const args={basis:'observation',references:['P1.gmv'],...extra};
    assert.equal((await service.api('/api/v1/evidence-explanations',args)).status,400);
    assert.equal((await client.callTool({name:'explain_selection_evidence',arguments:args})).isError,true);
  }
  return {names,history,rows};
}
