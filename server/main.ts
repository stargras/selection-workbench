import 'reflect-metadata';
import { Module, ValidationPipe, type NestInterceptor, type ExecutionContext, type CallHandler } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type Request, type Response, type NextFunction } from 'express';
import { from, lastValueFrom } from 'rxjs';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { deployment } from './local/deployment';
import { database, serialized } from './local/database';
import { tick } from './local/schedule';
import { LocalController } from './local/controller';
import { HistoryBaseRepository } from './modules/selection-history/history-base.repository';
import { SelectionHistoryService } from './modules/selection-history/selection-history.service';
import { SelectionHistoryController } from './modules/selection-history/selection-history.controller';
import { runHistoryRetention } from './modules/selection-history/history-retention';
import { CompassCollector } from './compass/collector';
import { CompassController } from './compass/controller';
import { OfficialBrowser } from './compass/browser';
import { ProtocolController } from './protocol/controller';

const runtime=deployment(process.env.WORKBENCH_PORT,process.env.WORKBENCH_DEPLOYMENT,process.platform==='linux'&&existsSync('/.dockerenv'));
@Module({controllers:[SelectionHistoryController,LocalController,CompassController,ProtocolController],providers:[
  HistoryBaseRepository,SelectionHistoryService,{provide:CompassCollector,useFactory:()=>new CompassCollector(new OfficialBrowser(),runtime.container)}]})
class WorkbenchModule {}
class HistoryTransaction implements NestInterceptor {
  intercept(context:ExecutionContext,next:CallHandler) {
    if(context.getClass()!==SelectionHistoryController)return next.handle();
    const request=context.switchToHttp().getRequest<Request>();
    const write=request.method!=='GET' && !request.path.endsWith('/query');
    return from(serialized(()=>lastValueFrom(next.handle()),write));
  }
}
async function start() {
  const {port,bind,authority}=runtime,origin=`http://${authority}`;
  const app=await NestFactory.create<NestExpressApplication>(WorkbenchModule,{bodyParser:false,logger:['error','warn']});
  app.disable('x-powered-by');
  app.use((req:Request,res:Response,next:NextFunction)=>{
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
    if(req.headers.host!==authority || (req.headers.origin && req.headers.origin!==origin))return res.sendStatus(403);
    if(req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control','no-store');
      if(req.get('x-workbench-local')!=='1' || (req.method!=='GET' && !req.is('application/json')))return res.sendStatus(403);
    }
    next();
  });
  app.use(express.json({limit:'8mb'}));
  app.use(express.static(resolve('dist/web'),{dotfiles:'deny'}));
  app.useGlobalPipes(new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true}));
  app.useGlobalInterceptors(new HistoryTransaction());
  database();
  const service=app.get(SelectionHistoryService),records=app.get(HistoryBaseRepository);
  const maintenance=()=>serialized(()=>runHistoryRetention(records,new Date(),process.env.WORKBENCH_RETENTION==='delete'?'delete':'preview'),true);
  await app.listen(port,bind);
  const compass=app.get(CompassCollector);
  const safeTick=()=>tick(service,Date.now(),compass).catch(()=>console.warn('调度未完成，请检查本机存储'));
  const safeRetention=()=>maintenance().catch(()=>console.warn('保留检查未完成'));
  void safeTick(); void safeRetention();
  const timers=[setInterval(safeTick,5000),setInterval(safeRetention,3600000)];
  console.log(`选品工作台已就绪：${origin}`);
  for(const sig of ['SIGINT','SIGTERM'] as const)process.once(sig,()=>{timers.forEach(clearInterval);void compass.close().finally(()=>app.close());});
}
start().catch(()=>{console.error('本机服务启动失败：检查依赖、目录权限和端口占用。');process.exitCode=1;});
