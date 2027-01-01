import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const require=createRequire(import.meta.url);
const {historyTool,evidenceTool,explanationTool}=require('../dist/api/shared/protocol-contract.js');
const {periodTool}=require('../dist/api/shared/category-periods.js');
const version=require('../package.json').version;
const port=process.env.WORKBENCH_PORT??'4173';
if(!/^\d{4,5}$/.test(port)||Number(port)<1024||Number(port)>65535)throw Error('无效的本机服务端口');
const configured=(process.env.WORKBENCH_MCP_PRODUCT_IDS||'').trim();
const ids=configured?configured.split(',').map(id=>id.trim()):[];
if(ids.length>32||ids.some(id=>!/^\d{1,64}$/.test(id)))throw Error('商品授权列表无效；未启动');
const allowed=new Set(ids);
const server=new McpServer({name:'selection-workbench',version});
const annotations={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
const failure=text=>({isError:true,content:[{type:'text',text}]});
async function readJson(response){
  if(!response.body||!response.headers.get('content-type')?.includes('application/json'))throw Error();
  const parts=[];let length=0;
  for await(const part of response.body){
    length+=part.byteLength;if(length>16384)throw Error();
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
function register(tool,route){
  server.registerTool(tool.name,{description:tool.description,inputSchema:tool.input,outputSchema:tool.output,annotations},async(args,extra)=>{
    if(tool===periodTool&&args.source==='export'&&process.env.WORKBENCH_MCP_ALLOW_PERIOD_FILE!=='1')
      return failure('此会话未获授权读取月度汇总文件。');
    if(tool===historyTool&&args.source==='local'&&!allowed.has(args.productId))
      return failure('此商品未获本次 MCP 会话的本机历史读取授权。可改用虚构示例。');
    const {path,body}=route(args);
    try{
      const response=await fetch(`http://127.0.0.1:${port}${path}`,{
        method:body?'POST':'GET',redirect:'error',signal:AbortSignal.any([extra.signal,AbortSignal.timeout(5000)]),
        headers:{'X-Workbench-Local':'1',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,
      });
      if(!response.ok){
        await response.body?.cancel();
        return failure(response.status===404?'没有此示例或接口；请核对示例参数和工作台版本。':'工作台未接受本次只读请求。');
      }
      const data=tool.output.parse(await readJson(response));
      return {structuredContent:data,content:[{type:'text',text:JSON.stringify(data)}]};
    }catch{return failure('无法读取符合合同的本机响应；请检查工作台是否启动、端口、版本及请求是否已取消。');}
  });
}
register(historyTool,({productId,source,window,metric,end})=>({path:`/api/v1/products/${productId}/history?${new URLSearchParams({source,window,metric,end})}`}));
register(periodTool,args=>({path:'/api/v1/category-periods',body:args}));
register(evidenceTool,({basis,references})=>({path:'/api/v1/evidence-checks',body:{basis,references}}));
register(explanationTool,({basis,references})=>({path:'/api/v1/evidence-explanations',body:{basis,references}}));
await server.connect(new StdioServerTransport());
