export const HISTORY_METRICS = ['newOnRank', 'gmv', 'qty', 'price', 'rank', 'rankChange', 'clicks', 'videos'] as const;
export type HistoryMetric = (typeof HISTORY_METRICS)[number];
export const HISTORY_METRIC_LABELS: Record<HistoryMetric, string> = {
  newOnRank: '新上榜标记', gmv: 'GMV', qty: '销量', price: '客单价',
  rank: '榜单排名', rankChange: '排名变化原值', clicks: '商品点击量', videos: '带货视频数',
};
export const HISTORY_METRIC_UNITS: Record<HistoryMetric, string> = {
  newOnRank: '状态', gmv: '元', qty: '件', price: '元', rank: '名', rankChange: '名', clicks: '次', videos: '条',
};
/**
 * rawFields 固定规范键集合：既有线上快照用中文键，英文别名只作为新写入的等价键。
 * 客户端只投影这些键，服务端只接受这些键，两侧共用同一常量；新增键必须改这里。
 */
export const HISTORY_RAW_FIELD_KEYS = [
  '商品ID',
  '产品名称',
  '店铺名称',
  '产品所属类目',
  '客单价',
  '排名',
  '排名变化',
  '新上榜标记',
  '短视频用户支付金额（元）',
  '短视频成交件数',
  '短视频点击次数（次）',
  '带货视频数',
  '统计窗口',
  '统计开始时间',
  '统计结束时间',
  '统计时区',
  '统计截止时间',
  '选品来源',
  '来源页',
  'gmv',
  'qty',
  'price',
  'rank',
  'rankChange',
  'clicks',
  'videos',
  'newOnRank',
  'windowKey',
  'windowLabel',
  'priceBand',
  'completeness',
] as const;

export const isHistoryMetric = (value: string): value is HistoryMetric =>
  (HISTORY_METRICS as readonly string[]).includes(value);
export const HISTORY_RANGES = ['intraday', 'seven-days', 'custom'] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];
export const FOLLOWUP_STATUSES = ['优先复看', '排查内容供给', '继续观察'] as const;
export type FollowupStatus = (typeof FOLLOWUP_STATUSES)[number];
export interface HistoryValue { lo: number | null; hi: number | null; raw: string; }
export interface HistoryScope {
  source: string;
  windowKey: string;
  windowLabel: string;
  windowBegin: string;
  windowEnd: string;
  category: string;
  boardScope: string;
  definition: string;
  currency: string;
  timeZone: string;
  verification: 'verified' | 'pending';
}
export interface HistoryObservation {
  productId: string;
  name: string;
  shopName: string;
  businessDate: string;
  collectedAt: string | null;
  timePrecision: 'minute' | 'date' | 'unknown';
  scope: HistoryScope;
  metrics: Record<HistoryMetric, HistoryValue>;
  rawFields: Record<string, unknown>;
}
export interface HistorySnapshot extends HistoryObservation {
  snapshotId: string;
  batchId: string;
  scopeKey: string;
}
export interface HistoryBatch {
  recordId: string;
  batchId: string;
  businessDate: string;
  collectedAt: string | null;
  timePrecision: 'minute' | 'date' | 'unknown';
  receivedAt: string;
  storedAt: string | null;
  source: string;
  fileName: string;
  fingerprint: string;
  scope: HistoryScope;
  scopeKey: string;
  rawCount: number;
  validCount: number;
  completeness: string;
  dayEndStatus: 'pending' | 'confirmed' | 'not-representative';
  archiveStatus: 'pending' | 'complete' | 'failed';
  version: string;
  notes: string;
}
export interface ArchiveHistoryRequest {
  fileName: string;
  fingerprint: string;
  rawCount: number;
  provenance: 'current' | 'history';
  sourceEvidence: 'business' | 'synthetic' | 'unknown';
  completeness: string;
  observations: HistoryObservation[];
}
export interface ArchiveHistoryResponse {
  batchIds: string[];
  addedSnapshots: number;
  duplicateSnapshots: number;
  status: 'complete';
}
export interface HistoryQueryRequest {
  productIds: string[];
  start: string;
  end: string;
  range: HistoryRange;
  metric: HistoryMetric;
  windowKey: string;
  scopes: HistoryScope[];
}
export interface HistoryPoint {
  date: string;
  at: string | null;
  snapshotId: string | null;
  batchId: string | null;
  value: HistoryValue;
  missingReason: string;
  dayEndPending: boolean;
}
export interface HistorySignal {
  signalId: string;
  productId: string;
  metric: HistoryMetric;
  start: string;
  end: string;
  startSnapshotId: string | null;
  endSnapshotId: string | null;
  scopeKey: string;
  collectedDays: number;
  comparableDays: number;
  coverage: string;
  direction: string;
  stageClue: string;
  amountEvidence: string;
  rankEvidence: string;
  videoEvidence: string;
  suggestedAction: FollowupStatus;
  version: string;
  evidence: Record<string, unknown>;
}
export interface ProductHistory {
  productId: string;
  scopeKey: string;
  scope: HistoryScope;
  points: HistoryPoint[];
  signal: HistorySignal;
  lineAllowed: boolean;
  explanations: string[];
}
export interface HistoryQueryResponse {
  histories: ProductHistory[];
  batches: HistoryBatch[];
  readAt: string;
}
export interface HistoryBatchListResponse { items: HistoryBatch[]; nextCursor?: string; hasMore: boolean; }
export interface ConfirmHistoryBatchRequest { batchId: string; }
export interface HistoryFollowup {
  followupId: string;
  productId: string;
  productName: string;
  status: FollowupStatus;
  note: string;
  owner: string;
  updatedAt: string | null;
}
export interface SaveHistoryFollowupRequest {
  productId: string;
  productName: string;
  status: FollowupStatus;
  note: string;
  owner: string;
}
export interface HistoryFollowupListResponse { items: HistoryFollowup[]; }
export interface HistoryConfigurationResponse {
  baseName: string;
  baseUrl: string;
  timeZone: string;
  schemaVersion: string;
  tables: Array<{ name: string; tableId: string; readable: boolean; writeable: boolean; }>;
}
export const HISTORY_API = {
  configuration: '/api/selection-history/configuration',
  archive: '/api/selection-history/archive',
  query: '/api/selection-history/query',
  batches: '/api/selection-history/batches',
  confirm: '/api/selection-history/confirm-day',
  followups: '/api/selection-history/followups',
} as const;
