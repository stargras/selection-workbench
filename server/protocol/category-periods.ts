import {BadRequestException,ServiceUnavailableException} from '@nestjs/common';
import {constants} from 'node:fs';
import {lstat,open,realpath} from 'node:fs/promises';
import {isAbsolute,relative,sep} from 'node:path';
import {monthIndex,periodDataset,periodOutput,validPeriodScope,type PeriodData,type PeriodRequest,type PeriodResponse} from '../../shared/category-periods';

const example:PeriodData={version:1,metric:'gmv',unit:'CNY',period:'calendar_month',timezone:'Asia/Shanghai',rows:[
  {category:'收纳',month:'2026-09',basis:'boardA',lo:120,hi:140},{category:'收纳',month:'2026-10',basis:'boardA',lo:80,hi:100},
  {category:'收纳',month:'2026-11',basis:'boardA',lo:90,hi:120},{category:'清洁',month:'2026-09',basis:'boardA',lo:60,hi:90},
  {category:'清洁',month:'2026-11',basis:'boardA',lo:100,hi:110}]};
const limit=128*1024;
let loaded:Promise<PeriodData>|undefined;
async function readExport(){
  const path=process.env.WORKBENCH_PERIOD_FILE;
  if(!path||!isAbsolute(path))throw new ServiceUnavailableException('未配置本机自然月汇总文件');
  try{
    const within=relative(await realpath(process.cwd()),await realpath(path));
    if(within!=='..'&&!within.startsWith('..'+sep)&&!isAbsolute(within))throw Error();
    if(!(await lstat(path)).isFile())throw Error();
    const file=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
    try{
      const meta=await file.stat();if(!meta.isFile()||meta.size>limit||!meta.size)throw Error();
      const bytes=Buffer.alloc(meta.size+1);let used=0;
      while(used<bytes.length){const {bytesRead}=await file.read(bytes,used,bytes.length-used,null);if(!bytesRead)break;used+=bytesRead;}
      if(used!==meta.size)throw Error();
      const data=periodDataset.parse(JSON.parse(bytes.subarray(0,used).toString('utf8')));
      const keys=data.rows.map(row=>JSON.stringify([row.category,row.month,row.basis]));
      if(new Set(keys).size!==keys.length)throw Error();
      return data;
    }finally{await file.close();}
  }catch{throw new ServiceUnavailableException('自然月汇总文件无效；检查文件类型、大小、字段和重复行。');}
}
type Cell=PeriodResponse['cells'][number];
function compare(from:Cell,to:Cell,axis:'time'|'category'):PeriodResponse['relations'][number]{
  const result=from.state==='ambiguous'||to.state==='ambiguous'?'incomparable':
    from.state!=='observed'||to.state!=='observed'?'missing':from.basis!==to.basis?'incomparable':
    to.lo!>from.hi!?'higher':to.hi!<from.lo!?'lower':from.lo===from.hi&&to.lo===to.hi&&from.lo===to.lo?'equal':'overlap';
  return {axis,from:from.id,to:to.id,result};
}
export async function reviewPeriods(input:PeriodRequest):Promise<PeriodResponse>{
  if(!validPeriodScope(input))throw new BadRequestException('请选择不重复类目与连续一至六个自然月');
  const data=input.source==='example'?example:await(loaded??=readExport().catch(error=>{loaded=undefined;throw error;}));
  const cells:Cell[]=[],summaries:PeriodResponse['summaries']=[],relations:PeriodResponse['relations']=[];
  const count=monthIndex(input.end)-monthIndex(input.start)+1;
  for(const category of input.categories){
    const group:Cell[]=[];
    for(let index=monthIndex(input.start);index<=monthIndex(input.end);index++){
      const month=`${Math.floor(index/12)}-${String(index%12+1).padStart(2,'0')}`;
      const rows=data.rows.filter(row=>row.category===category&&row.month===month),only=rows.length===1?rows[0]:null;
      const cell:Cell={id:`K${cells.length+1}`,category,month,state:only?'observed':rows.length?'ambiguous':'missing',basis:only?.basis??null,lo:only?.lo??null,hi:only?.hi??null};
      cells.push(cell);group.push(cell);
    }
    if(input.operation!=='read'){
      const present=group.filter(cell=>cell.state==='observed'),complete=present.length===count&&new Set(present.map(cell=>cell.basis)).size===1;
      summaries.push({category,observed:present.length,expected:count,lo:complete?present.reduce((sum,cell)=>sum+cell.lo!,0):null,
        hi:complete?present.reduce((sum,cell)=>sum+cell.hi!,0):null,refs:group.map(cell=>cell.id)});
    }
    if(input.operation==='compare')for(let index=1;index<group.length;index++)relations.push(compare(group[index-1],group[index],'time'));
  }
  if(input.operation==='compare')for(const [index,from] of cells.entries())for(const to of cells.slice(index+1)){
    if(from.month===to.month)relations.push(compare(from,to,'category'));
  }
  return periodOutput.parse({source:input.source,operation:input.operation,metric:data.metric,unit:data.unit,period:data.period,timezone:data.timezone,
    observed:cells.filter(cell=>cell.state==='observed').length,cells,summaries,relations,requiresHumanReview:true});
}
