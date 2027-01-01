import { useMemo, useState } from 'react';
import { readRankCategorySnapshot } from './collector/rank-category-snapshot';
import type { CollectorWindow } from './collector/collector-types';

export function LocalCategoryBrowser({windowKey,onSelect}:{windowKey:CollectorWindow;onSelect:(path:string)=>void}){
  const [path,setPath]=useState<string[]>([]);
  const directory=useMemo(()=>readRankCategorySnapshot(windowKey),[windowKey]);
  if(!directory)return <p><small>当前窗口尚无本地目录，可填写完整路径，或在「数据源与连接」导入同窗口快照。</small></p>;
  return <details><summary>浏览本地多级行业目录（含来源中的「全部」）</summary>
    <div className="local-columns">{Array.from({length:path.length+1},(_,depth)=>{
      const prefix=path.slice(0,depth),children=directory.columns.get(JSON.stringify(prefix));
      if(!children?.length)return null;
      return <section key={JSON.stringify(prefix)} aria-label={`第 ${depth+1} 级类目`}><b>第 {depth+1} 级</b>
        {children.map(child=><button key={child.name} type="button" aria-pressed={path[depth]===child.name}
          onClick={()=>{const selected=[...prefix,child.name];setPath(selected);if(!child.hasChildren)onSelect(selected.join(' / '));}}>
          {child.name}{child.hasChildren?' ›':''}</button>)}</section>;
    })}</div><p>当前路径：{path.join(' / ')||'请选择一级行业'}。选择末级后填入计划，保存后生效。</p></details>;
}
