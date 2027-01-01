import { BadRequestException, Body, Controller, Get, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { ScheduleSettings } from '../../shared/local.interface';
import { databasePath, inbox, serialized } from './database';
import { analyze, modelConfigured } from './model';
import { saveSchedule, scheduleStatus } from './schedule';
import { runHistoryRetention } from '../modules/selection-history/history-retention';
import { HistoryBaseRepository } from '../modules/selection-history/history-base.repository';
import { singleObservation } from './review';
import { feishuStatus, feishuTransfer, saveTarget } from './feishu';

@Controller('api')
export class LocalController {
  constructor(private readonly records:HistoryBaseRepository) {}
  @Get('status') status() {return {database:databasePath,inbox,modelConfigured:modelConfigured(),retentionMode:process.env.WORKBENCH_RETENTION==='delete'?'delete':'preview'};}
  @Get('review/one-observation') review(){return singleObservation();}
  @Get('integrations/feishu') feishu(){return serialized(async()=>feishuStatus());}
  @Put('integrations/feishu') target(@Body() body:{url?:string}){return serialized(async()=>saveTarget(body?.url),true);}
  @Post('integrations/feishu/preview') previewSync(){return feishuTransfer();}
  @Post('integrations/feishu/append') append(@Body() body:{plan?:string}){
    if(typeof body?.plan!=='string'||!/^[a-f0-9]{64}$/.test(body.plan))throw new BadRequestException('必须先预览并确认对应的写入计划。');
    return feishuTransfer(body.plan);
  }
  @Get('schedule') schedule() {return serialized(async()=>scheduleStatus());}
  @Put('schedule') save(@Body() settings:ScheduleSettings) {return serialized(async()=>saveSchedule(settings),true);}
  @Post('retention/preview') preview(){return serialized(()=>runHistoryRetention(this.records,new Date(),'preview'));}
  @Post('ai/analyze') async model(@Body() input:{task?:string}, @Req() req:Request) {
    const cancel=new AbortController(),stop=()=>cancel.abort();
    req.res?.once('close',stop);
    try{return await analyze(input?.task,cancel.signal);}finally {req.res?.off('close',stop);}
  }
}
