// Authorised data adapters provide data only; selection rules remain separate.
import { Engine } from './engine';
import {
  projectCollectionMetadata,
  type CollectionMetadataScope,
  type CollectionReportScope,
} from './collector/collector-presentation.ts';

export interface CollectionScope {
  source: 'compass';
  categoryKey: string;
  categoryLabel: string;
  windows: string[];
  date: string;
  finishedAt: string;
  scopeNote: string;
  // 仅真实存在的采集事实，未提供时省略，不猜批次时间。
  shopName?: string;
  complete?: boolean;
  bounded?: boolean;
  warnings?: string[];
  reports?: CollectionReportScope[];
}

// Only source scope is carried across the adapter boundary; credentials and
// arbitrary response fields never become part of the recommendation dataset.
export function collectionScope(value: any): CollectionScope | undefined {
  if(value?.source!=='compass')return undefined;
  const text=(input:unknown,max=500)=>typeof input==='string'?input.trim().slice(0,max):'';
  // 适配器已做过一次白名单投影，这里再按同一白名单收窄，防止任意字段混入。
  const metadata:CollectionMetadataScope=projectCollectionMetadata(value.metadata??value);
  const windows:string[]=Array.isArray(value.windows)
    ? value.windows
        .filter((key:unknown)=>['realtime','day','week','month'].includes(String(key)))
        .map((key:string)=>String(key))
    : [];
  const scope:CollectionScope={
    source:'compass',categoryKey:text(value.categoryKey),categoryLabel:text(value.categoryLabel),
    windows:[...new Set(windows)],
    date:text(metadata.date||value.date,40),finishedAt:text(metadata.finishedAt||value.finishedAt,40),scopeNote:text(value.scopeNote,1200),
  };
  if(metadata.shopName)scope.shopName=metadata.shopName;
  if(metadata.complete!==null)scope.complete=metadata.complete;
  if(metadata.bounded!==null)scope.bounded=metadata.bounded;
  if(metadata.warnings.length)scope.warnings=metadata.warnings;
  if(metadata.reports.length)scope.reports=metadata.reports;
  return scope;
}

export function parseCollectionResult(result: {csv: string; name: string; collection?: unknown}) {
  if(typeof result?.csv!=='string'||!result.csv.trim()||typeof result.name!=='string'||!result.name.trim())
    throw new Error('Invalid data adapter response');
  return {...Engine.parseCSV(result.csv,result.name.trim()),mode:'enterprise',collection:collectionScope(result.collection)};
}

export const WorkbenchSource=(()=>{
  let provider=null,notify:(ready:boolean)=>void=()=>{};
  function register(adapter){
    if(adapter?.version!==1||typeof adapter.load!=='function')throw new TypeError('Unsupported data adapter');
    const active={load:adapter.load.bind(adapter)};
    provider=active;notify(true);
    return ()=>{if(provider===active){provider=null;notify(false);}};
  }
  async function load(signal){
    if(!provider)throw new Error('No data adapter');
    signal?.throwIfAborted();
    const active=provider, result=await active.load({signal});
    signal?.throwIfAborted();
    if(active!==provider)throw new Error('Invalid data adapter response');
    return parseCollectionResult(result);
  }
  return {register,load,onChange(listener){notify=listener;notify(!!provider);}};
})();
if (typeof window !== 'undefined') window.WorkbenchData=Object.freeze({version:1,register:WorkbenchSource.register});
  
