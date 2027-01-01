import {z} from 'zod';

const month=z.string().length(7).regex(/^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$/);
const category=z.string().trim().min(1).max(36).regex(/^[^\u0000-\u001f\u007f]+$/u);
const basis=z.string().regex(/^[a-zA-Z0-9_.-]{1,32}$/);
const amount=z.number().int().min(0).max(1e12);
export const periodMode=z.enum(['read','summarize','compare']);
export const periodSkills={
  read:{name:'category-observations',purpose:'查询各类目自然月的原始区间与缺项'},
  summarize:{name:'category-rollup',purpose:'核对覆盖率，只汇总完整同口径的月份'},
  compare:{name:'category-comparison',purpose:'比较同月类目和相邻月份，定位下降及不可比风险'},
} as const;
const source=z.enum(['example','export']);
export const monthIndex=(value:string)=>Number(value.slice(0,4))*12+Number(value.slice(5))-1;
export const periodScope=z.strictObject({source,categories:z.array(category).min(1).max(3),start:month,end:month});
export const periodInput=periodScope.extend({operation:periodMode});
export const validPeriodScope=(scope:z.infer<typeof periodScope>)=>new Set(scope.categories).size===scope.categories.length&&
  monthIndex(scope.end)>=monthIndex(scope.start)&&monthIndex(scope.end)-monthIndex(scope.start)<6;
const ref=z.string().regex(/^K(?:[1-9]|1[0-8])$/);
const cell=z.strictObject({id:ref,category,month,basis:basis.nullable(),state:z.enum(['observed','missing','ambiguous']),lo:amount.nullable(),hi:amount.nullable()});
const total=z.number().int().min(0).max(6e12).nullable();
const summary=z.strictObject({category,observed:z.number().int().min(0).max(6),expected:z.number().int().min(1).max(6),lo:total,hi:total,refs:z.array(ref).max(6)});
const relation=z.strictObject({axis:z.enum(['time','category']),from:ref,to:ref,result:z.enum(['higher','lower','equal','overlap','missing','incomparable'])});
export const periodOutput=z.strictObject({source,operation:periodMode,metric:z.literal('gmv'),unit:z.literal('CNY'),period:z.literal('calendar_month'),timezone:z.literal('Asia/Shanghai'),
  observed:z.number().int().min(0).max(18),cells:z.array(cell).max(18),summaries:z.array(summary).max(3),relations:z.array(relation).max(33),requiresHumanReview:z.literal(true)});
export const periodTool={name:'review_category_periods',description:'读取(read)、汇总(summarize)或比较(compare)操作者选定的自然月 GMV 区间。1–3 个不重复类目、连续 1–6 个月。example 为虚构演示；export 需预先授权的外部月表。关系方向是 to 相对 from；禁止将缺值或重叠区间当成下跌。',input:periodInput,output:periodOutput};
export const periodDataset=z.strictObject({version:z.literal(1),metric:z.literal('gmv'),unit:z.literal('CNY'),period:z.literal('calendar_month'),timezone:z.literal('Asia/Shanghai'),
  rows:z.array(z.strictObject({category,month,basis,lo:amount,hi:amount}).refine(row=>row.hi>=row.lo)).max(240)});
export type PeriodData=z.infer<typeof periodDataset>;
export type PeriodRequest=z.infer<typeof periodInput>;
export type PeriodResponse=z.infer<typeof periodOutput>;
export type PeriodScope=z.infer<typeof periodScope>;
export const sampleScope:PeriodScope={source:'example',categories:['收纳','清洁'],start:'2026-09',end:'2026-11'};
const plan=z.strictObject({steps:z.array(periodMode).min(1).max(3)});
export function parsePeriodPlan(raw:unknown){
  const result=plan.safeParse(raw);
  if(!result.success||new Set(result.data.steps).size!==result.data.steps.length)throw Error('计划必须由一至三个不重复的只读步骤组成，未执行。');
  return result.data.steps;
}
export function periodPrompt(question:string){
  if(!question.trim()||question.length>500)throw Error('请输入不超过 500 字的业务问题');
  return `仅为自然月品类 GMV 业务做意图路由，不执行其他任务。返回 JSON {"steps":[...]}。可选技能及用途：${JSON.stringify(periodSkills)}。steps 只填上述键 read、summarize 或 compare，允许组合，不重复；不要加参数、解释或代码。范围由运营另行确认。问题：${JSON.stringify(question)}`;
}
export async function executePeriodPlan(scope:PeriodScope,rawPlan:unknown,read:(input:PeriodRequest)=>Promise<unknown>,signal?:AbortSignal){
  const frozen=periodScope.parse(scope);
  if(!validPeriodScope(frozen))throw Error('类目须唯一，区间限一至六个连续自然月。');
  const steps=parsePeriodPlan(rawPlan),results:PeriodResponse[]=[];
  for(const operation of steps){
    signal?.throwIfAborted();
    const value=periodOutput.parse(await read({...frozen,categories:[...frozen.categories],operation}));
    signal?.throwIfAborted();
    const count=monthIndex(frozen.end)-monthIndex(frozen.start)+1;
    if(value.source!==frozen.source||value.operation!==operation||value.cells.length!==count*frozen.categories.length||
      value.cells.some((cell,index)=>cell.id!==`K${index+1}`||cell.category!==frozen.categories[Math.floor(index/count)]||monthIndex(cell.month)!==monthIndex(frozen.start)+index%count))
      throw Error('回执范围与已确认任务不一致，停止执行。');
    if(results.length&&JSON.stringify(results[0].cells)!==JSON.stringify(value.cells))throw Error('步骤之间的事实发生变化，停止并请运营重新确认。');
    results.push(value);
  }
  return results;
}
