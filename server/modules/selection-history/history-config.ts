export const HISTORY_BASE = { name: '本机 SQLite', url: '', timeZone: 'Asia/Shanghai', schemaVersion: 'history-v1' } as const;
const table = (key: string, label: string) => ({ tableId: key, instanceId: 'local', label });
export const HISTORY_TABLES = { batches: table('batches', '采集批次'), snapshots: table('snapshots', '商品快照'),
  signals: table('signals', '变化信号'), followups: table('followups', '人工跟进') } as const;
export type HistoryTableKey = keyof typeof HISTORY_TABLES;
export const BASE_BATCH_WRITE_LIMIT = 500;
export const BASE_PAGE_SIZE = 500;
export const BASE_MAX_PAGES = 40;
export const ARCHIVE_MAX_OBSERVATIONS = 2000;
export const QUERY_MAX_PRODUCTS = 500;
