import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {z} from 'zod';

const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/);
const descriptor=z.strictObject({operator:id,task:id,method:z.enum(['manual','workbench'])});
const clock=z.number().int().nonnegative().max(8640000000000000);
const started=descriptor.extend({time:clock});
const ended=started.extend({outcome:z.enum(['pass','fail','aborted']),actions:z.number().int().min(0).max(10000)});
const file=(dir,record,event)=>join(dir,[record.operator,record.task,record.method,event,'timing.json'].join('.'));
const put=(path,data)=>writeFile(path,JSON.stringify(data)+'\n',{flag:'wx',mode:0o600});
const studySchema=z.strictObject({source:z.enum(['field','rehearsal']),revision:z.string().regex(/^[a-f0-9]{7,40}$/),caseSet:id,rubric:id});
const studyFile=dir=>join(dir,'study.timing.json');
const getStudy=async dir=>studySchema.parse(JSON.parse(await readFile(studyFile(dir),'utf8')));
export async function initStudy(dir,source,revision,caseSet,rubric){
  const study=studySchema.parse({source,revision,caseSet,rubric});await mkdir(dir,{recursive:true,mode:0o700});
  await put(studyFile(dir),study);
}
export async function startTrial(dir,operator,task,method,time=Date.now()){
  const record=started.parse({operator,task,method,time});await getStudy(dir);await put(file(dir,record,'start'),record);
}
export async function finishTrial(dir,operator,task,method,outcome,actions,time=Date.now()){
  const record=ended.parse({operator,task,method,outcome,actions,time});
  const start=started.parse(JSON.parse(await readFile(file(dir,record,'start'),'utf8')));
  if(start.operator!==operator||start.task!==task||start.method!==method||time<=start.time)throw Error('缺少匹配起点，或系统时间没有前进。');
  await put(file(dir,record,'end'),record);
}
function median(values){
  if(!values.length)return null;
  const sorted=[...values].sort((left,right)=>left-right),middle=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
}
export async function summarizeTrials(dir){
  const study=await getStudy(dir),files=(await readdir(dir)).filter(name=>name.endsWith('.timing.json')&&name!=='study.timing.json').sort(),runs=new Map(),pairs=new Map();
  for(const name of files){
    const event=name.endsWith('.start.timing.json')?'start':'end';
    const data=(event==='start'?started:ended).parse(JSON.parse(await readFile(join(dir,name),'utf8')));
    if(file(dir,data,event)!==join(dir,name))throw Error('文件名与记录不匹配');
    const key=[data.operator,data.task,data.method].join('.');
    const run=runs.get(key)??{};run[event]=data;runs.set(key,run);
  }
  let failedRuns=0,unfinishedRuns=0,completedRuns=0;
  for(const {start,end} of runs.values()){
    if(!start||(end&&end.time<=start.time))throw Error('无起点或时间无效，不能汇总');
    const key=start.operator+'.'+start.task,pair=pairs.get(key)??{operator:start.operator,task:start.task};
    pair[start.method]={start:start.time,end:end?.time??null,outcome:end?.outcome??'unfinished',actions:end?.actions??null,seconds:end?(end.time-start.time)/1000:null};
    if(!end)unfinishedRuns++;else{completedRuns++;if(end.outcome!=='pass')failedRuns++;}
    pairs.set(key,pair);
  }
  const overlaps=new Set(),byOperator=new Map();
  for(const [key,{start,end}] of runs){
    const sequence=byOperator.get(start.operator)??[];sequence.push({key,start:start.time,end:end?.time??Infinity});byOperator.set(start.operator,sequence);
  }
  for(const sequence of byOperator.values()){
    sequence.sort((left,right)=>left.start-right.start);let longest;
    for(const current of sequence){
      if(longest&&current.start<longest.end){overlaps.add(longest.key);overlaps.add(current.key);}
      if(!longest||current.end>longest.end)longest=current;
    }
  }
  const rows=[...pairs.values()].map(pair=>{
    const {manual,workbench}=pair;
    const order=manual?.end!=null&&workbench?.start>=manual.end?'manual-first':workbench?.end!=null&&manual?.start>=workbench.end?'workbench-first':null;
    const overlap=['manual','workbench'].some(method=>overlaps.has([pair.operator,pair.task,method].join('.')));
    const accepted=!overlap&&!!order&&manual?.outcome==='pass'&&workbench?.outcome==='pass';
    return {...pair,order,overlap,accepted,secondsSaved:accepted?manual.seconds-workbench.seconds:null,actionsSaved:accepted?manual.actions-workbench.actions:null};
  });
  const accepted=rows.filter(row=>row.accepted);
  return {study,fieldEvidence:study.source==='field'&&accepted.length>0,attemptedRuns:runs.size,completedRuns,failedRuns,unfinishedRuns,acceptedPairs:accepted.length,excludedPairs:rows.length-accepted.length,
    medianManualSeconds:median(accepted.map(row=>row.manual.seconds)),medianWorkbenchSeconds:median(accepted.map(row=>row.workbench.seconds)),
    medianSecondsSaved:median(accepted.map(row=>row.secondsSaved)),medianActionsSaved:median(accepted.map(row=>row.actionsSaved)),pairs:rows};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mode,dir,...args]=process.argv.slice(2);
  if(mode==='init'&&dir&&args.length===4)await initStudy(dir,...args);
  else if(mode==='start'&&dir&&args.length===3)await startTrial(dir,...args);
  else if(mode==='finish'&&dir&&args.length===5&&/^\d+$/.test(args[4]))await finishTrial(dir,...args.slice(0,4),Number(args[4]));
  else if(mode==='report'&&dir&&!args.length)console.log(JSON.stringify(await summarizeTrials(dir),null,2));
  else throw Error('init <目录> field|rehearsal <提交号> <题集编号> <量表编号>；start <目录> <运营代号> <题号> manual|workbench；finish 加 pass|fail|aborted 和人工动作数；report <目录>。');
}
