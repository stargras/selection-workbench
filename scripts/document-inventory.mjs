import {posix} from 'node:path';
export function inspectDocuments(documents,scripts){
  const issues=[],linked=new Map();
  for(const [name,content] of documents){
    const targets=new Set();
    for(const match of content.matchAll(/\bnpm run (?:--silent )?([a-zA-Z][a-zA-Z0-9:_-]*)/g)){
      if(!Object.hasOwn(scripts,match[1]))issues.push(`${name}: 未登记的 npm 脚本 ${match[1]}`);
    }
    for(const match of content.replace(/```[\s\S]*?```/g,'').matchAll(/\[[^\]]*]\(([^)\s]+)\)/g)){
      const path=match[1].split('#')[0];if(!path||/^\w+:/.test(path))continue;
      const target=posix.normalize(posix.join(posix.dirname(name),path));if(documents.has(target))targets.add(target);
    }
    linked.set(name,targets);
    if(name.startsWith('skills/')&&name.endsWith('/SKILL.md')){
      const folder=name.split('/')[1];
      if(!content.startsWith(`---\nname: ${folder}\ndescription: `)||!content.includes('\n---\n'))issues.push(`${name}: Skill 清单名或描述不完整`);
    }
  }
  const seen=new Set(),pending=['README.md'];
  while(pending.length){const name=pending.pop();if(seen.has(name))continue;seen.add(name);for(const path of linked.get(name)??[])pending.push(path);}
  for(const name of documents.keys())if(!seen.has(name))issues.push(`${name}: 无法从项目首页逐级找到`);
  return issues;
}
