import { Engine } from '../client/src/pages/selection-workbench/engine';
import { parseCollectorImport } from '../client/src/pages/selection-workbench/collector/collector-import';
import { collectionScopeNote, projectCollectionMetadata } from '../client/src/pages/selection-workbench/collector/collector-presentation';
import { collectionScope } from '../client/src/pages/selection-workbench/data-source';
import { buildHistoryArchive } from '../client/src/pages/selection-workbench/history-input-model';

export async function readExport(text:string, name:string) {
  if (!name.toLowerCase().endsWith('.json')) return {archive:await buildHistoryArchive(Engine.parseCSV(text,name), 'history'),account:''};
  const imported=parseCollectorImport(text,name);
  const metadata=imported.collection;
  const data={...Engine.parseCSV(imported.csv, imported.name), collection:metadata ? collectionScope({
    source:'compass',...projectCollectionMetadata(metadata),scopeNote:collectionScopeNote(metadata),
  }):undefined};
  return { archive:await buildHistoryArchive(data, 'history'),account:metadata?.shopName ?? '' };
}
