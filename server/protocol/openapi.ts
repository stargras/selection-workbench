import { z } from 'zod';
import { historyTool, evidenceTool, explanationTool } from '../../shared/protocol-contract';
import {periodTool} from '../../shared/category-periods';

const json=(schema:z.ZodType)=>{const {$schema,...rest}=z.toJSONSchema(schema);return rest;};
const body=(schema:z.ZodType)=>({'application/json':{schema:json(schema)}});
const responses=(schema:z.ZodType)=>({
  '200':{description:'领域结果；拒绝引用、空数据及口径歧义不是传输错误。',content:body(schema)},
  '400':{description:'字段、日期或请求值不合法'},'403':{description:'不符合本机请求保护'},
});
const evidenceOperation=(tool:typeof evidenceTool|typeof explanationTool|typeof periodTool)=>({post:{
  operationId:tool.name,description:tool.description,
  requestBody:{required:true,content:body(tool.input)},responses:{...responses(tool.output),...(tool===periodTool?{'503':{description:'授权月表不可用；不回退到样例'}}:{})},
}});
export function protocolDescription(){
  return {openapi:'3.1.0',info:{title:'选品工作台 · 只读业务合同',version:'1.0.0'},
    components:{securitySchemes:{localHeader:{type:'apiKey',in:'header',name:'X-Workbench-Local',
      description:'本机调用必须为 1；不是公网身份认证。'}}},security:[{localHeader:[]}],paths:{
      '/api/v1/category-periods':evidenceOperation(periodTool),
      '/api/v1/products/{productId}/history':{get:{operationId:historyTool.name,description:historyTool.description,
        parameters:Object.entries(historyTool.input.shape).map(([name,schema])=>({name,in:name==='productId'?'path':'query',required:true,schema:json(schema)})),
        responses:{...responses(historyTool.output),'404':{description:'无此固定虚构样本'}}}},
      '/api/v1/evidence-checks':evidenceOperation(evidenceTool),
      '/api/v1/evidence-explanations':evidenceOperation(explanationTool),
    }};
}
