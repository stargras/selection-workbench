import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const constitutions=new Set(['AGENTS.md','SECURITY.md','docs/CONTRACT.md','docs/ARCHITECTURE.md','docs/VERIFICATION.md','docs/RUBRIC.md','docs/temporary-exceptions.json']);
export const hasConstitution=paths=>paths.some(path=>constitutions.has(path)||path.endsWith('/AGENTS.md'));
export function impact(paths){
  if(!paths.length)return 'full';
  const docs=path=>!hasConstitution([path])&&!path.startsWith('skills/')&&(path.endsWith('.md')||path.startsWith('.github/ISSUE_TEMPLATE/'));
  if(paths.every(docs))return 'docs';
  if(paths.every(path=>docs(path)||hasConstitution([path])))return 'contract';
  const style=path=>/^client\/src\/(?:standalone|tailwind-theme|index)\.css$/.test(path)||/^client\/src\/pages\/selection-workbench\/[a-z-]+\.css$/.test(path);
  if(paths.every(path=>docs(path)||style(path)))return 'style';
  const focused=path=>/^client\/src\/pages\/selection-workbench\/(?:review-case\.ts|service-report\/pool-report(?:-evidence)?\.ts)$/.test(path)
    || /^tests\/collector\/(?:review-case|pool-report)\.test\.ts$/.test(path);
  return paths.every(path=>docs(path)||focused(path))?'evidence':'full';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const base=process.argv[2];
  let files=[];
  if(/^[a-f\d]{40}$/.test(base??'')){
    try{files=execFileSync('git',['diff','--name-only','-z','--no-renames',base+'...HEAD'],{encoding:'utf8'}).split('\0').filter(Boolean);}catch{}
  }
  console.log(process.argv[3]==='--governance'?String(hasConstitution(files)):impact(files));
}
