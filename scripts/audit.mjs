import { readdirSync, readFileSync, existsSync, lstatSync } from 'node:fs';
import { relative, resolve, dirname, extname } from 'node:path';
import { spawnSync } from 'node:child_process';
import {checkExceptions,checkExtension} from './maintenance-policy.mjs';
import {inspectDocuments} from './document-inventory.mjs';
const root=process.cwd(),skip=new Set(['.git','node_modules','.runtime','dist','coverage','test-results','playwright-report']);
const problems=[];
const documents=new Map();
const rootCheck=spawnSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'});
const tracked=rootCheck.status===0&&resolve(rootCheck.stdout.trim())===resolve(root)
  ? spawnSync('git',['ls-files','-z'],{encoding:'utf8'}).stdout.split('\0') : [];
for(const file of tracked)if(/(^|\/)(?:\.runtime|node_modules|dist)(\/|$)|(^|\/)\.env(?!\.example$)(?:\.|$)|\.sqlite(?:-|$)|\.timing\.json$/.test(file))problems.push(`tracked local state: ${file}`);
function walk(dir){
  for(const name of readdirSync(dir)){
    if(name==='compass-browser'){problems.push('private browser profile under the source tree');continue;}
    if(skip.has(name))continue;
    const path=resolve(dir,name),label=relative(root,path),stat=lstatSync(path);
    if(stat.isSymbolicLink()){problems.push(`unexpected symlink: ${label}`);continue;}
    if(stat.isDirectory()){walk(path);continue;}
    if(name==='.DS_Store'||name==='.env')continue;
    if(/^\.env(?!\.example$)|\.sqlite(?:-|$)|\.(?:zip|har|pem|p12|docx|log|key)$/i.test(name)){problems.push(`private/generated file: ${label}`);continue;}
    if(!['Dockerfile','.dockerignore'].includes(name)&&!['.ts','.tsx','.js','.cjs','.mjs','.mts','.json','.md','.yml','.yaml','.html','.css','.py','.csv','.command','.cmd'].includes(extname(name)))continue;
    const text=readFileSync(path,'utf8');
    if(/(?:github_pat_[A-Za-z0-9_]{55,}|gh[pors]_[A-Za-z0-9]{33,}|-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----|sk-(?:proj-)?[A-Za-z0-9_-]{35,})/.test(text))problems.push(`possible secret: ${label}`);
    if(extname(name)==='.md'){
      documents.set(label.split('\\').join('/'),text.replace(/\r\n/g,'\n'));
      for(const match of text.replace(/```[\s\S]*?```/g,'').matchAll(/\[[^\]]*]\(([^)\s]+)\)/g)){
        const link=match[1].split('#')[0];if(!link||/^\w+:/.test(link))continue;
        const target=resolve(dirname(path),link);
        if(!target.startsWith(root+'/')&&!target.startsWith(root+'\\')||!existsSync(target))problems.push(`broken link: ${label} → ${link}`);
      }
    }
  }
}
walk(root);
problems.push(...inspectDocuments(documents,JSON.parse(readFileSync('package.json','utf8')).scripts));
if(process.env.GITHUB_JOB==='scope'&&process.env.GITHUB_EVENT_NAME==='pull_request'){
  try{
    const pr=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8')).pull_request;
    if(!/^[a-f0-9]{40}$/.test(pr.base.sha))throw Error('无法确认审查基线');
    const changed=filter=>{
      const diff=spawnSync('git',['diff','--name-only','--no-renames','-z',...filter,pr.base.sha+'...HEAD'],{encoding:'utf8'});
      if(diff.status!==0)throw Error('无法读取完整变更范围');
      return diff.stdout.split('\0').filter(Boolean);
    };
    checkExtension(changed([]),changed(['--diff-filter=A']),pr.body??'');
  }catch(error){problems.push(error.message);}
}
try{
  const exceptions=JSON.parse(readFileSync('docs/temporary-exceptions.json','utf8'));checkExceptions(exceptions);
  for(const item of exceptions)if(!existsSync(item.regression))problems.push('missing exception regression: '+item.regression);
}catch(error){problems.push(error.message);}
const lock=JSON.parse(readFileSync('package-lock.json','utf8'));
for(const [name,entry] of Object.entries(lock.packages)){
  if(name.includes('@lark-apaas/')||name.includes('@official-plugins/'))problems.push('platform package: '+name);
  if(name && (!entry.integrity || !entry.resolved?.startsWith('https://registry.npmjs.org/')))problems.push('unverified dependency: '+name);
}
if(problems.length){console.error(problems.join('\n'));process.exitCode=1;}
else console.log(`PASS: ${documents.size} Markdown files reachable; documented npm scripts, local links, exception expiry, dependency origins/integrity and known secret/runtime exclusions checked. Not a rights audit.`);
