import { z } from 'zod';
import { HISTORY_METRICS } from './history.interface';

const productId=z.string().regex(/^\d{1,64}$/);
const source=z.enum(['example','local']);
const windowKey=z.enum(['realtime','day','week','month']);
const date=z.iso.date();
const metric=z.enum(HISTORY_METRICS);
const basis=z.enum(['observation','comparison','gap']);
const reference=z.string().regex(/^P[1-9]\d{0,3}\.[a-zA-Z]{1,16}$/);
const references=z.array(reference).min(1).max(6);
export const historyInput=z.strictObject({productId,source,window:windowKey,metric,end:date.regex(/^(?:19|20)\d\d-/)});
export const evidenceInput=z.strictObject({basis,references});
const point=z.strictObject({
  date,lo:z.number().nullable(),hi:z.number().nullable(),dayEndPending:z.boolean(),
  state:z.enum(['observed','unobserved','metric_unavailable','scope_unverified','day_unresolved']),
});
export const historyOutput=z.strictObject({
  productId,source,window:windowKey,metric,start:date,end:date,timeZone:z.literal('Asia/Shanghai'),
  unit:z.enum(['状态','元','件','名','次','条']),status:z.enum(['single_scope','empty','ambiguous_scope']),
  observedDays:z.number().int().min(0).max(7),lineAllowed:z.boolean(),points:z.array(point).max(7),
});
export const evidenceOutput=z.strictObject({source:z.literal('example'),basis,references,verdict:z.enum(['pass','reject']),
  reason:z.string().min(1).max(320),requiresHumanReview:z.literal(true)});
const evidenceItem=z.strictObject({
  reference,value:z.string().nullable(),label:z.string(),
  role:z.enum(['observed','comparison','missing','unknown']),supportsBasis:z.boolean(),
  comparedWith:z.array(reference).max(5),
});
export const explanationOutput=evidenceOutput.extend({items:z.array(evidenceItem).min(1).max(6),claimAssessment:z.literal('not_evaluated')});
export type EvidenceItem=z.infer<typeof evidenceItem>;
export type EvidenceExplanation=z.infer<typeof explanationOutput>;
export type HistoryInput=z.infer<typeof historyInput>;
export type EvidenceInput=z.infer<typeof evidenceInput>;
export type HistoryResult=z.infer<typeof historyOutput>;
export type EvidenceResult=z.infer<typeof evidenceOutput>;
export const historyTool={name:'query_product_history',description:'查询截至 end（北京时间）的七个自然日。同口径才允许连线；observedDays 是有数值的日期数，不是销量。虚构示例：810001 / example / week / gmv / 2026-12-07；local 需要启动者授权。',input:historyInput,output:historyOutput};
export const evidenceTool={name:'check_selection_evidence',description:'仅用固定的虚构 P1/P2 快照核对观察、比较或缺项引用。例：P1.gmv 可观察，P1.qty 缺失，P3.gmv 不在样本内。不评估任意真实小盘或建议质量。',input:evidenceInput,output:evidenceOutput};
export const explanationTool={name:'explain_selection_evidence',description:'逐项解释固定虚构 P1/P2 快照中的引用。value 取自快照，supportsBasis 表示该项支持本次核对用途，comparedWith 列出同口径比较对象。verdict 只判定引用组合，结论留待运营验证。',input:evidenceInput,output:explanationOutput};
