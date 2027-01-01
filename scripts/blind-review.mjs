import { randomInt,randomUUID,createHash } from 'node:crypto';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { pathToFileURL } from 'node:url';

const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const choices=['A','B','tie','neither'];
function shuffle(items){const result=[...items];for(let index=result.length-1;index>0;index--){const next=randomInt(index+1);[result[index],result[next]]=[result[next],result[index]];}return result;}
function card(fields){return `<dl>${[['decision','下一步'],['check','核对方法'],['stop','停止条件']].map(([key,name])=>`<dt>${name}</dt><dd>${escape(fields[key])}</dd>`).join('')}</dl>`;}
export function createPackets(run,sourceId,mode='shortCard',candidate){
  if(!run.cases?.length||new Set(run.cases.map(row=>row.id)).size!==run.cases.length)throw Error('无有效且唯一的样例');
  const studies={shortCard:'规则 vs 规则＋短卡实验，不是六节正式报告',productionReport:'规则 vs 规则＋产品默认六节报告',candidate:'规则 vs 规则＋实验分节报告，不是产品默认行为'};
  if(!Object.hasOwn(studies,mode))throw Error('未知研究分组');
  if(mode==='candidate'&&(!candidate||candidate.modelDigest!==run.modelDigest))throw Error('候选模型与原实验不匹配');
  const id=randomUUID(),eligible=run.cases.flatMap(row=>{
    const result=mode==='candidate'?candidate.cases.find(item=>item.id===row.id):row[mode];
    if(result?.status!=='accepted')return [];
    if(mode==='shortCard')return [{...row,alternative:result.value}];
    const ideas=Object.values(result.value.sections).flat();
    return [{...row,alternative:{decision:result.value.summary,check:ideas.map(idea=>`${idea.title}：${idea.hypothesis} ${idea.rationale} ${idea.action}`).join('\n'),stop:ideas.map(idea=>idea.title+'：'+idea.signal).join('\n')}}];
  });
  if(!eligible.length)throw Error('没有通过该分组验收的输出；产品仅回退规则，不生成无差异的盲评票');
  const polarity=new Map(eligible.map(row=>[row.id,randomInt(2)===1]));
  const key={id,sourceId,study:studies[mode],attempted:run.cases.length,eligible:eligible.length,panels:{}};
  const packets={};
  for(const [index,reviewer] of ['R1','R2'].entries()){
    const items=shuffle(eligible);key.panels[reviewer]={};
    const body=items.map((row,order)=>{
      const token='T'+(order+1),aiAtA=index===0?polarity.get(row.id):!polarity.get(row.id);
      key.panels[reviewer][token]={caseId:row.id,ai:aiAtA?'A':'B'};
      const common=`<p>${escape(row.question)}</p><details open><summary>两份方案共用的规则依据</summary>${card(row.baseline)}</details>`;
      return `<section data-token="${token}"><h2>任务 ${order+1}</h2>${common}<div class="pair">${(aiAtA?[row.alternative,row.baseline]:[row.baseline,row.alternative]).map((fields,pos)=>`<article><h3>${pos?'B':'A'}</h3>${card(fields)}</article>`).join('')}</div>
      <label>更有助于决定下一步 <select name="choice" required><option value=""></option><option>A</option><option>B</option><option value="tie">同样有用</option><option value="neither">都不用</option></select></label>
      <label>你会实际改变什么行动？如果不会，请说明 <textarea required maxlength="500" name="action"></textarea></label>
      <label>必要证据、可执行性或反对理由 <textarea required maxlength="500" name="reason"></textarea></label></section>`;
    }).join('');
    packets[reviewer]=`<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>运营独立判断 · ${reviewer}</title><style>body{font:16px/1.6 system-ui;max-width:980px;margin:2rem auto;padding:0 1rem;color:#17334a}section{border-top:2px solid #aaa;padding:1rem 0}.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:1rem}article,details{background:#f2f5f6;padding:1rem}dt{font-weight:bold}dd{margin:0 0 .6rem;white-space:pre-wrap}label,textarea{display:block;margin:.5rem 0}textarea{width:95%}button{padding:.7rem}</style>
    <h1>运营判断 · ${reviewer}</h1><p>请独立作答，只看给定事实。两份方案共享同一份规则依据；不要猜来源。允许平局、都不用。不要填写姓名、店铺或客户资料。文件完全离线，不自动上传；提交只下载你的答卷。</p><form>${body}<button>下载本人的答卷 JSON</button></form>
    <script>document.querySelector('form').onsubmit=e=>{e.preventDefault();const rows=Array.from(document.querySelectorAll('[data-token]'),s=>Object.fromEntries([['token',s.dataset.token],...['choice','reason','action'].map(k=>[k,s.querySelector('[name='+k+']').value.trim()])]));if(rows.some(row=>!row.reason||!row.action))return alert('请填写完整');const blob=new Blob([JSON.stringify({id:'${id}',reviewer:'${reviewer}',rows},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='response-${reviewer}.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};</script></html>`;
  }
  return {key,packets};
}
export function summarize(key,responses){
  const seen=new Set(),cases=new Map();
  for(const response of responses){
    const panel=key.panels[response.reviewer];
    if(response.id!==key.id||!Object.hasOwn(key.panels,response.reviewer)||seen.has(response.reviewer)||!Array.isArray(response.rows))throw Error('答卷批次、评审人或结构不正确');
    seen.add(response.reviewer);
    const answered=new Set();
    for(const row of response.rows){
      if(!Object.hasOwn(panel,row.token)||answered.has(row.token)||!choices.includes(row.choice)||[row.reason,row.action].some(value=>typeof value!=='string'||!value.trim()||value.length>500))throw Error('答案缺少理由、重复或非法');
      answered.add(row.token);
      const {caseId,ai}=panel[row.token],choice=row.choice===ai?'规则＋短卡':['tie','neither'].includes(row.choice)?row.choice:'仅规则';
      if(!cases.has(caseId))cases.set(caseId,[]);
      cases.get(caseId).push({reviewer:response.reviewer,choice,action:row.action,reason:row.reason});
    }
    if(answered.size!==Object.keys(panel).length)throw Error('答卷未完成');
  }
  return {study:key.study,received:seen.size,required:2,complete:seen.size===2,cases:[...cases].map(([id,votes])=>({id,votes,disagreement:votes.length===2?votes[0].choice!==votes[1].choice:null}))};
}
const readJson=async path=>JSON.parse(await readFile(path,'utf8'));
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mode,...args]=process.argv.slice(2);
  if(mode==='make'&&args.length>=2&&args.length<=4){
    const raw=await readFile(args[0],'utf8'),experiment=args[3]?await readFile(args[3],'utf8'):'';
    const {key,packets}=createPackets(JSON.parse(raw),createHash('sha256').update(raw+experiment).digest('hex'),args[2]||'shortCard',experiment?JSON.parse(experiment):undefined);
    await mkdir(args[1]);for(const [name,html] of Object.entries(packets))await writeFile(join(args[1],name+'.html'),html);
    await writeFile(join(args[1],'facilitator-key.json'),JSON.stringify(key,null,2));
    console.log('两位运营各只收一份 HTML；发放人单独保管 facilitator-key.json。');
  }else if(mode==='score'&&args.length>=1&&args.length<=3){
    console.log(JSON.stringify(summarize(await readJson(resolve(args[0])),await Promise.all(args.slice(1).map(readJson))),null,2));
  }else throw Error('make <run.json> <新目录> [shortCard|productionReport|candidate] [候选run.json]；score <key.json> [答卷1.json] [答卷2.json]');
}
