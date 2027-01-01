import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { HISTORY_METRIC_UNITS, type HistoryPoint, type ProductHistory } from '../../shared/history.interface';
import { evidenceInput, evidenceOutput, explanationOutput, historyInput, historyOutput, type EvidenceInput, type EvidenceItem, type HistoryInput } from '../../shared/protocol-contract';
import { serialized } from '../local/database';
import { exampleHistory } from '../local/review';
import { sevenDayDates } from '../modules/selection-history/history-model';
import { SelectionHistoryService } from '../modules/selection-history/selection-history.service';
import { protocolDescription } from './openapi';
import {periodInput} from '../../shared/category-periods';
import {reviewPeriods} from './category-periods';

const {evaluateExampleEvidence}=require('./example-evidence.cjs') as {
  evaluateExampleEvidence:(basis:EvidenceInput['basis'],references:string[])=>{pass:boolean;message:string;items:EvidenceItem[]};
};
function input<Output>(schema:z.ZodType<Output>,raw:unknown) {
  const parsed=schema.safeParse(raw);
  if(!parsed.success)throw new BadRequestException('请求字段、日期、类型或数量不符合 v1 合同');
  return parsed.data;
}
function checkExample(raw:unknown){
  const request=input(evidenceInput,raw);
  const result=evaluateExampleEvidence(request.basis,request.references);
  const summary=evidenceOutput.parse({...request,source:'example',verdict:result.pass?'pass':'reject',reason:result.message,requiresHumanReview:true});
  return {summary,items:result.items};
}
function pointState(point:HistoryPoint) {
  if(point.snapshotId!==null)return 'observed';
  if(point.missingReason.startsWith('口径待核'))return 'scope_unverified';
  if(point.batchId!==null)return 'metric_unavailable';
  if(point.missingReason.includes('末批待确认'))return 'day_unresolved';
  return 'unobserved';
}
function project(query:HistoryInput,histories:ProductHistory[]|null) {
  const dates=sevenDayDates(query.end);
  const only=histories?.[0];
  const points=only?only.points.map(point=>({date:point.date,lo:point.value.lo,hi:point.value.hi,dayEndPending:point.dayEndPending,state:pointState(point)})):[];
  return historyOutput.parse({...query,start:dates[0],timeZone:'Asia/Shanghai',unit:HISTORY_METRIC_UNITS[query.metric],
    status:only?'single_scope':histories===null?'ambiguous_scope':'empty',observedDays:points.filter(point=>point.state==='observed').length,
    lineAllowed:only?.lineAllowed??false,points});
}
@Controller('api/v1')
export class ProtocolController {
  constructor(private readonly history:SelectionHistoryService){}
  @Get('openapi.json') describe(){return protocolDescription();}
  @Post('category-periods') @HttpCode(200) periods(@Body() raw:unknown){return reviewPeriods(input(periodInput,raw));}
  @Get('products/:productId/history') async product(@Param('productId') productId:string,@Query() query:Record<string,unknown>) {
    if(Object.hasOwn(query,'productId'))throw new BadRequestException('商品 ID 只能放在路径中');
    const request=input(historyInput,{...query,productId});
    if(request.source==='example'){
      if(productId!=='810001'||request.end!=='2026-12-07'||request.metric!=='gmv'||request.window!=='week')
        throw new NotFoundException('没有此组合的虚构样例');
      return project(request,[exampleHistory()]);
    }
    const result=await serialized(()=>this.history.query({productIds:[productId],start:sevenDayDates(request.end)[0],end:request.end,
      metric:request.metric,windowKey:request.window,range:'seven-days',scopes:[]},'sole-product-scope'));
    return project(request,result?result.histories:null);
  }
  @Post('evidence-checks') @HttpCode(200) evidence(@Body() raw:unknown){
    return checkExample(raw).summary;
  }
  @Post('evidence-explanations') @HttpCode(200) explain(@Body() raw:unknown){
    const {summary,items}=checkExample(raw);
    return explanationOutput.parse({...summary,items,claimAssessment:'not_evaluated'});
  }
}
