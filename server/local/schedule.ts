import { BadRequestException } from '@nestjs/common';
import { open, lstat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { database, inbox, serialized } from './database';
import type { ScheduleSettings, ScheduleStatus } from '../../shared/local.interface';
import type { ArchiveHistoryRequest } from '../../shared/history.interface';
import { SelectionHistoryService } from '../modules/selection-history/selection-history.service';
import { ArchiveHistoryRequestDto } from '../modules/selection-history/archive-history.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { CompassCollector } from '../compass/collector';
import { samePath } from '../compass/result';

const day = 86400000;
export function nextSlot(time:string, now:number) {
  const [hour,minute]=time.split(':').map(Number);
  const today=Math.floor((now+8*3600000)/day)*day-8*3600000+(hour*60+minute)*60000;
  return today >= now ? today : today+day;
}
export function settingsOf(value:ScheduleSettings):ScheduleSettings {
  if (!value || typeof value.enabled!=='boolean' || typeof value.time!=='string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value.time)
    || !['realtime','day','week','month'].includes(value.windowKey) || typeof value.category!=='string'
    || !value.category.trim() || value.category.length>160 || typeof value.account!=='string' || value.account.length>160
    || ![undefined,'file','compass'].includes(value.source)) throw new BadRequestException('请设置有效时间、具体数据源、类目和窗口。');
  if(value.source==='compass'){
    const pages=value.pages??1;
    if(!value.account.trim()||!Number.isInteger(pages)||pages<1||pages>20)throw new BadRequestException('在线计划必须指定来源店铺及 1–20 页。');
    return {enabled:value.enabled,time:value.time,windowKey:value.windowKey,category:value.category.trim(),file:'',account:value.account.trim(),source:'compass',pages};
  }
  if(typeof value.file!=='string' || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value.file) || !/^[\p{L}\p{N}_ -][\p{L}\p{N} ._-]{0,100}\.(csv|json)$/iu.test(value.file))
    throw new BadRequestException('请设置收件目录中的 CSV/JSON 文件名');
  return { enabled:value.enabled,time:value.time,windowKey:value.windowKey,category:value.category.trim(),file:value.file,account:value.account.trim() };
}
function saved():{settings:ScheduleSettings;next:number;revision?:number}|null {
  const row=database().prepare("SELECT value FROM settings WHERE key='schedule'").get();
  return row ? JSON.parse(String(row.value)) : null;
}
function write(settings:ScheduleSettings,next:number,revision:number) {
  database().prepare("INSERT INTO settings VALUES('schedule',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify({settings,next,revision}));
}
export function saveSchedule(input:ScheduleSettings,now=Date.now()) {
  const settings=settingsOf(input);
  write(settings,nextSlot(settings.time,now),(saved()?.revision??0)+1);
  return scheduleStatus();
}
export function scheduleStatus():ScheduleStatus {
  const config=saved();
  return {settings:config?.settings??null,next:config?.settings.enabled?config.next:null,
    runs:database().prepare('SELECT slot,status,message FROM schedule_runs ORDER BY slot DESC LIMIT 15').all() as unknown as ScheduleStatus['runs']};
}
export async function readScheduledFile(settings:ScheduleSettings) {
  const path=join(inbox,settings.file);
  const listed=await lstat(path);
  if (!listed.isFile() || listed.isSymbolicLink()) throw new Error('只接受收件目录内的常规文件');
  const handle=await open(path,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let text:string;
  try {
    const info=await handle.stat();
    if (!info.isFile() || info.size<1 || info.size>8*1024*1024 || info.ino!==listed.ino || info.dev!==listed.dev) throw new Error('文件为空、过大或已变化');
    const bytes=Buffer.alloc(info.size+1);
    let total=0;
    while(total<bytes.length){const part=await handle.read(bytes,total,bytes.length-total,null);if(!part.bytesRead)break;total+=part.bytesRead;}
    if(total!==info.size)throw new Error('读取期间文件变化，未归档');
    try {text=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,total));}
    catch {text=new TextDecoder('gb18030',{fatal:true}).decode(bytes.subarray(0,total));}
  } finally {await handle.close();}
  return checkedArchive(settings,text,settings.file);
}
async function checkedArchive(settings:ScheduleSettings,text:string,name:string){
  const parser: {readExport:(text:string,name:string)=>Promise<{account:string;archive:ArchiveHistoryRequest}>} = require('./inbox-parser.cjs');
  const {account,archive}=await parser.readExport(text,name);
  const norm=(value:string)=>value.replace(/\s*\/\s*/gu,'/').trim();
  if ((settings.account && account!==settings.account) || !archive.observations.length || archive.observations.some(item=>
    (settings.source==='compass'?!samePath(item.scope.category,settings.category):norm(item.scope.category)!==norm(settings.category)) || item.scope.windowKey!==settings.windowKey))
    throw new Error('店铺、类目或统计窗口不匹配，未写入');
  const dto=plainToInstance(ArchiveHistoryRequestDto,archive);
  if ((await validate(dto,{whitelist:true,forbidNonWhitelisted:true})).length) throw new Error('导出字段不符合归档协议');
  return dto;
}
export async function tick(service:SelectionHistoryService, now=Date.now(), compass?:Pick<CompassCollector,'collect'>) {
  const job=await serialized(async()=>{
    const db=database();
    db.prepare("UPDATE schedule_runs SET status='interrupted',message='服务中断，没有成功归档回执。' WHERE status='running' AND slot<?").run(now-300000);
    const entry=saved();
    if (!entry?.settings.enabled || now<entry.next) return;
    const slot=entry.next,revision=entry.revision??0,due=now-slot<120000;
    const claimed=db.prepare('INSERT OR IGNORE INTO schedule_runs VALUES(?,?,?)').run(slot,due?'running':'missed',
      due?'已领取，等待本次数据。':'服务错过计划时间；不补造历史。');
    write(entry.settings,nextSlot(entry.settings.time,now+1),revision);
    db.prepare('DELETE FROM schedule_runs WHERE slot<?').run(now-7*day);
    if(claimed.changes&&due)return {slot,revision,settings:entry.settings};
  },true);
  if(!job)return;
  const finish=(status:string,message:string)=>database().prepare("UPDATE schedule_runs SET status=?,message=? WHERE slot=? AND status='running'").run(status,message,job.slot);
  try{
    let dto:ArchiveHistoryRequestDto;
    if(job.settings.source==='compass'){
      if(!compass)throw new Error('在线采集器不可用，本次未读取文件或样例。');
      const result=await compass.collect({shop:job.settings.account,windowKey:job.settings.windowKey,category:job.settings.category,pages:job.settings.pages??1,mode:'fixed'});
      dto=await checkedArchive(job.settings,JSON.stringify(result),'official-board.json');
    }else dto=await readScheduledFile(job.settings);
    await serialized(async()=>{
      const current=saved();
      if(!current?.settings.enabled||(current.revision??0)!==job.revision){finish('cancelled','执行期间计划已修改，结果未归档。');return;}
      if(database().prepare('SELECT status FROM schedule_runs WHERE slot=?').get(job.slot)?.status!=='running')return;
      const receipt=await service.archive(dto);
      finish('archived',`${job.settings.source==='compass'?'官方网页':'导出文件'} · 新增 ${receipt.addedSnapshots}，重复 ${receipt.duplicateSnapshots}`);
    },true);
  }catch(error){await serialized(async()=>finish('failed',(error as NodeJS.ErrnoException).code==='ENOENT'?'未找到配置的导出文件':(error as Error).message.slice(0,220)),true);}
}
