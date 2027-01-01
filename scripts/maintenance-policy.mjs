export function checkExceptions(entries,today=new Date().toISOString().slice(0,10)){
  if(!Array.isArray(entries))throw Error('临时例外须登记为数组');
  const ids=new Set();
  for(const item of entries){
    if(!item||['id','owner','reason','removeWhen','replacement','regression'].some(key=>typeof item[key]!=='string'||!item[key].trim())||
      ids.has(item.id)||typeof item.expires!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(item.expires))throw Error('临时例外缺少唯一编号、负责人、退出方案、回归用例或期限');
    const end=Date.parse(item.expires+'T00:00:00Z');
    if(!Number.isFinite(end)||new Date(end).toISOString().slice(0,10)!==item.expires||item.expires<=today)throw Error('临时例外已到期或日期无效：'+item.id);
    if(!/^tests\/(?:collector|selection-rules|integration)\/[\w-]+\.test\.(?:ts|mjs)$/.test(item.regression))throw Error('临时例外须绑定已有测试');
    ids.add(item.id);
  }
}
export function checkExtension(files,added,body=''){
  const newSkill=added.some(path=>/^skills\/[^/]+\/SKILL\.md$/.test(path));
  const sensitive=newSkill||files.includes('mcp/stdio.mjs')||added.some(path=>/^server\/protocol\/.+\.ts$/.test(path));
  const decision=body.match(/^Scope-Change:[ \t]*(none|extend)[ \t]*\r?$/m)?.[1];
  if(sensitive&&!decision)throw Error('新增 Skill／协议或修改 MCP 注册时须声明 Scope-Change: none 或 extend');
  if(newSkill&&decision!=='extend')throw Error('新增运行 Skill 需要按范围扩展评审');
  if(decision==='extend'&&(!files.includes('docs/CONTRACT.md')||!files.includes('CHANGELOG.md')||
      !files.some(path=>/^tests\/.*\.test\.(ts|mjs)$/.test(path))||!files.some(path=>path==='docs/RUBRIC.md'||path.startsWith('tests/fixtures/'))))
    throw Error('范围扩展须同时修改产品契约、变更记录、回归用例与量表或冻结夹具');
}
