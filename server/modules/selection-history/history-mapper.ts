import {
  HISTORY_METRICS,
  type HistoryBatch,
  type HistoryFollowup,
  type HistoryMetric,
  type HistoryObservation,
  type HistoryScope,
  type HistorySignal,
  type HistorySnapshot,
  type HistoryValue,
} from '../../../shared/history.interface';
import { HISTORY_BASE } from './history-config';
import {
  EMPTY_VALUE,
  archiveStatusText,
  dayEndStatusText,
  isEmptyValue,
  parseArchiveStatus,
  parseDayEndStatus,
  parseScopeKey,
  parseTimePrecision,
  parseVerification,
  scopeKeyOf,
  verificationText,
  type NormalizedObservation,
  type ObservationGroup,
} from './history-model';

export type BaseFields = Record<string, unknown>;

/** 读取：Text 可能是字符串、{text} 或分段数组；只取纯文本。 */
export function readText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    return value
      .map((segment) => readText((segment as BaseFields | null)?.['text']))
      .join('');
  }
  if (value && typeof value === 'object') {
    const text = (value as BaseFields)['text'];
    return typeof text === 'string' ? text : '';
  }
  return '';
}

export function readNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function readDateMs(value: unknown): number | null {
  const num = readNumber(value);
  if (num === null || num <= 0) return null;
  return num;
}

export function isoFromMs(ms: number | null): string | null {
  if (ms === null) return null;
  return new Date(ms).toISOString();
}

export function dateFromMs(ms: number | null): string {
  if (ms === null) return '';
  return new Date(ms + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function scopeFromFields(fields: BaseFields, scopeKey: string, fallbackDate: string): HistoryScope {
  const parsed = parseScopeKey(scopeKey);
  const fromKey = parsed && parsed.length >= 7 ? parsed : null;
  const windowLabel = readText(fields['统计窗口']);
  return {
    source: fromKey ? fromKey[0] : readText(fields['来源']),
    windowKey: fromKey ? fromKey[2] : windowLabel,
    windowLabel,
    windowBegin: dateFromMs(readDateMs(fields['窗口开始'])) || fallbackDate,
    windowEnd: dateFromMs(readDateMs(fields['窗口截止'])) || fallbackDate,
    category: fromKey ? fromKey[3] : readText(fields['类目路径']),
    boardScope: fromKey ? fromKey[4] : readText(fields['榜单范围']),
    definition: fromKey ? fromKey[1] : '',
    currency: fromKey ? fromKey[5] : readText(fields['币种']) || 'CNY',
    timeZone: (fromKey ? fromKey[6] : readText(fields['时区'])) || HISTORY_BASE.timeZone,
    verification: parseVerification(readText(fields['口径核验状态'])),
  };
}

export interface MappedBatchRow {
  recordId: string;
  batch: HistoryBatch;
}

export function mapBatchRow(recordId: string, fields: BaseFields): MappedBatchRow {
  const businessDate = dateFromMs(readDateMs(fields['业务日期']));
  const scopeKey = readText(fields['可比口径键']) || scopeKeyOf(scopeFromFields(fields, '', businessDate));
  const scope = scopeFromFields(fields, scopeKey, businessDate);
  const precision = parseTimePrecision(readText(fields['时间精度']));
  const collectedMs = readDateMs(fields['采集时点']);
  const receivedMs = readDateMs(fields['接收时间']);
  const storedMs = readDateMs(fields['入库时间']);
  return {
    recordId,
    batch: {
      recordId,
      batchId: readText(fields['批次ID']),
      businessDate,
      collectedAt: precision === 'minute' ? isoFromMs(collectedMs) : null,
      timePrecision: precision,
      receivedAt: isoFromMs(receivedMs) ?? '',
      storedAt: isoFromMs(storedMs),
      source: readText(fields['来源']),
      fileName: readText(fields['文件名']),
      fingerprint: readText(fields['文件指纹']),
      scope,
      scopeKey,
      rawCount: readNumber(fields['原始条数']) ?? 0,
      validCount: readNumber(fields['有效条数']) ?? 0,
      completeness: readText(fields['完整性']),
      dayEndStatus: parseDayEndStatus(readText(fields['日终确认状态'])),
      archiveStatus: parseArchiveStatus(readText(fields['归档状态'])),
      version: readText(fields['数据版本']),
      notes: readText(fields['备注']),
    },
  };
}

function rangeReader(loField: string, hiField: string, rawField: string) {
  return (fields: BaseFields): HistoryValue => ({
    lo: readNumber(fields[loField]),
    hi: readNumber(fields[hiField]),
    raw: readText(fields[rawField]),
  });
}

function singleReader(field: string, rawField: string) {
  return (fields: BaseFields): HistoryValue => {
    const value = readNumber(fields[field]);
    return { lo: value, hi: value, raw: readText(fields[rawField]) };
  };
}

function newOnRankReader(fields: BaseFields): HistoryValue {
  const status = readText(fields['新上榜状态']);
  const raw = readText(fields['新上榜原文']) || status;
  if (status.includes('非新上榜')) return { lo: 0, hi: 0, raw };
  if (status.includes('新上榜')) return { lo: 1, hi: 1, raw };
  return { ...EMPTY_VALUE, raw };
}

const METRIC_READERS: Record<HistoryMetric, (fields: BaseFields) => HistoryValue> = {
  gmv: rangeReader('GMV下界', 'GMV上界', 'GMV原文'),
  qty: rangeReader('销量下界', '销量上界', '销量原文'),
  price: rangeReader('客单价下界', '客单价上界', '客单价原文'),
  rank: singleReader('榜单排名', '榜单排名原文'),
  rankChange: singleReader('排名变化数值', '排名变化原文'),
  clicks: rangeReader('点击量下界', '点击量上界', '点击量原文'),
  videos: rangeReader('视频数下界', '视频数上界', '视频数原文'),
  newOnRank: newOnRankReader,
};

const METRIC_WRITERS: Record<HistoryMetric, (value: HistoryValue) => BaseFields> = {
  gmv: writeRange('GMV下界', 'GMV上界', 'GMV原文'),
  qty: writeRange('销量下界', '销量上界', '销量原文'),
  price: writeRange('客单价下界', '客单价上界', '客单价原文'),
  rank: writeSingle('榜单排名', '榜单排名原文'),
  rankChange: writeSingle('排名变化数值', '排名变化原文'),
  clicks: writeRange('点击量下界', '点击量上界', '点击量原文'),
  videos: writeRange('视频数下界', '视频数上界', '视频数原文'),
  newOnRank: (value): BaseFields => ({
    新上榜状态: value.lo === 1 ? '新上榜' : value.lo === 0 ? '非新上榜' : '未知',
    新上榜原文: value.raw,
  }),
};

function writeRange(loField: string, hiField: string, rawField: string) {
  return (value: HistoryValue): BaseFields => {
    const fields: BaseFields = { [rawField]: value.raw };
    // 空表达就是「不写这个数字字段」：Base 的 Number 只收 number，
    // 所以不能把缺失写成 0。真实 0 与单侧上下界照原值保留。
    if (value.lo !== null) fields[loField] = value.lo;
    if (value.hi !== null) fields[hiField] = value.hi;
    return fields;
  };
}

function writeSingle(field: string, rawField: string) {
  return (value: HistoryValue): BaseFields => {
    const fields: BaseFields = { [rawField]: value.raw };
    // 非数字原文（首次上榜/持平）只有原文，不补 0。
    const numeric = value.lo ?? value.hi;
    if (numeric !== null) fields[field] = numeric;
    return fields;
  };
}

function parseRawFieldsJson(text: string): BaseFields {
  if (!text.trim().startsWith('{')) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as BaseFields;
  } catch {
    return {};
  }
}

/** 明确缺失标记（逗号分隔指标键）：只有它能把 0 与「没有值」区分开。 */
function readMissingMetrics(fields: BaseFields): Set<string> {
  return new Set(
    readText(fields['缺失指标'])
      .split(/[,，\s]+/)
      .map((item) => item.trim())
      .filter((item) => item !== ''),
  );
}

export function mapSnapshotRow(recordId: string, fields: BaseFields): HistorySnapshot {
  const businessDate = dateFromMs(readDateMs(fields['业务日期']));
  const scopeKey = readText(fields['可比口径键']) || scopeKeyOf(scopeFromFields(fields, '', businessDate));
  const scope = scopeFromFields(fields, scopeKey, businessDate);
  const precision = parseTimePrecision(readText(fields['时间精度']));
  const missingMetrics = readMissingMetrics(fields);
  const metrics = {} as Record<HistoryMetric, HistoryValue>;
  for (const metric of HISTORY_METRICS) {
    const value = METRIC_READERS[metric](fields);
    // 明确缺失标记优先：不凭 0 反推缺失，也不把真实 0 当成缺失。
    metrics[metric] = missingMetrics.has(metric)
      ? { lo: null, hi: null, raw: value.raw }
      : value;
  }
  return {
    snapshotId: readText(fields['快照ID']),
    batchId: readText(fields['批次ID']),
    productId: readText(fields['商品ID']),
    name: readText(fields['商品名称']),
    shopName: readText(fields['店铺名称']),
    businessDate,
    collectedAt: precision === 'minute' ? isoFromMs(readDateMs(fields['采集时点'])) : null,
    timePrecision: precision,
    scope,
    scopeKey,
    metrics,
    rawFields: parseRawFieldsJson(readText(fields['原始业务字段JSON'])),
  };
}

export interface BatchBuildInput {
  batchId: string;
  group: ObservationGroup;
  fileName: string;
  fingerprint: string;
  rawCount: number;
  completeness: string;
  notes: string;
}

export function buildBatch(input: BatchBuildInput, receivedAt: string): HistoryBatch {
  const { group } = input;
  return {
    recordId: '',
    batchId: input.batchId,
    businessDate: group.businessDate,
    collectedAt: group.collectedAt,
    timePrecision: group.timePrecision,
    receivedAt,
    storedAt: null,
    source: group.scope.source,
    fileName: input.fileName,
    fingerprint: input.fingerprint,
    scope: group.scope,
    scopeKey: group.scopeKey,
    rawCount: input.rawCount,
    validCount: group.observations.length,
    completeness: input.completeness,
    dayEndStatus: 'pending',
    archiveStatus: 'pending',
    version: HISTORY_BASE.schemaVersion,
    notes: input.notes,
  };
}

export function toBatchFields(batch: HistoryBatch): BaseFields {
  const dayStart = Date.parse(`${batch.businessDate}T00:00:00+08:00`);
  const collectedMs =
    batch.timePrecision === 'minute' && batch.collectedAt
      ? Date.parse(batch.collectedAt)
      : dayStart;
  return {
    批次ID: batch.batchId,
    业务日期: dayStart,
    采集时点: Number.isNaN(collectedMs) ? dayStart : collectedMs,
    时间精度: batch.timePrecision,
    接收时间: Date.parse(batch.receivedAt) || dayStart,
    来源: batch.source,
    文件名: batch.fileName,
    文件指纹: batch.fingerprint,
    统计窗口: batch.scope.windowLabel || batch.scope.windowKey,
    窗口开始: Date.parse(`${batch.scope.windowBegin}T00:00:00+08:00`) || dayStart,
    窗口截止: Date.parse(`${batch.scope.windowEnd}T00:00:00+08:00`) || dayStart,
    时区: batch.scope.timeZone,
    类目路径: batch.scope.category,
    榜单范围: batch.scope.boardScope,
    可比口径键: batch.scopeKey,
    口径核验状态: verificationText(batch.scope.verification),
    原始条数: batch.rawCount,
    有效条数: batch.validCount,
    完整性: batch.completeness,
    日终确认状态: dayEndStatusText(batch.dayEndStatus),
    归档状态: archiveStatusText(batch.archiveStatus),
    数据版本: batch.version,
    备注: batch.notes,
  };
}

export function toSnapshotFields(snapshot: HistorySnapshot): BaseFields {
  const dayStart = Date.parse(`${snapshot.businessDate}T00:00:00+08:00`);
  const collectedMs =
    snapshot.timePrecision === 'minute' && snapshot.collectedAt
      ? Date.parse(snapshot.collectedAt)
      : dayStart;
  const fields: BaseFields = {
    快照ID: snapshot.snapshotId,
    批次ID: snapshot.batchId,
    商品ID: snapshot.productId,
    商品名称: snapshot.name,
    店铺名称: snapshot.shopName,
    业务日期: dayStart,
    采集时点: Number.isNaN(collectedMs) ? dayStart : collectedMs,
    时间精度: snapshot.timePrecision,
    来源: snapshot.scope.source,
    可比口径键: snapshot.scopeKey,
    统计窗口: snapshot.scope.windowLabel || snapshot.scope.windowKey,
    类目路径: snapshot.scope.category,
    榜单范围: snapshot.scope.boardScope,
    币种: snapshot.scope.currency,
    时区: snapshot.scope.timeZone,
    口径核验状态: verificationText(snapshot.scope.verification),
    数据版本: HISTORY_BASE.schemaVersion,
    原始业务字段JSON: JSON.stringify(snapshot.rawFields),
  };
  const missing: string[] = [];
  for (const metric of HISTORY_METRICS) {
    const value = snapshot.metrics[metric] ?? EMPTY_VALUE;
    if (isEmptyValue(value) && metric !== 'newOnRank') missing.push(metric);
    Object.assign(fields, METRIC_WRITERS[metric](value));
  }
  fields['缺失指标'] = missing.join(',');
  return fields;
}

export function buildSnapshot(
  batch: HistoryBatch,
  observation: NormalizedObservation,
): HistorySnapshot {
  return {
    ...observation,
    snapshotId: '',
    batchId: batch.batchId,
    scopeKey: batch.scopeKey,
    scope: { ...batch.scope, verification: observation.scope.verification },
  };
}

export function toSignalFields(signal: HistorySignal): BaseFields {
  const startMs = Date.parse(`${signal.start}T00:00:00+08:00`);
  const endMs = Date.parse(`${signal.end}T00:00:00+08:00`);
  return {
    信号ID: signal.signalId,
    商品ID: signal.productId,
    指标: signal.metric,
    区间开始: Number.isNaN(startMs) ? 0 : startMs,
    区间截止: Number.isNaN(endMs) ? 0 : endMs,
    起点快照ID: signal.startSnapshotId ?? '',
    终点快照ID: signal.endSnapshotId ?? '',
    可比口径键: signal.scopeKey,
    已采日期数: signal.collectedDays,
    严格可比日期数: signal.comparableDays,
    覆盖说明: signal.coverage,
    方向: signal.direction,
    阶段线索: signal.stageClue,
    金额交叉证据: signal.amountEvidence,
    排名交叉证据: signal.rankEvidence,
    视频供给线索: signal.videoEvidence,
    建议动作: signal.suggestedAction,
    计算版本: signal.version,
    证据JSON: JSON.stringify(signal.evidence),
  };
}

export function mapFollowupRow(recordId: string, fields: BaseFields): HistoryFollowup {
  return {
    followupId: readText(fields['跟进ID']) || recordId,
    productId: readText(fields['商品ID']),
    productName: readText(fields['商品名称']),
    status: readFollowupStatus(readText(fields['跟进状态'])),
    note: readText(fields['备注']),
    owner: readText(fields['负责人']),
    updatedAt: isoFromMs(readDateMs(fields['更新时间'])),
  };
}

function readFollowupStatus(text: string): HistoryFollowup['status'] {
  if (text === '优先复看' || text === '排查内容供给' || text === '继续观察') return text;
  return '继续观察';
}

export function toFollowupFields(input: HistoryFollowup): BaseFields {
  return {
    跟进ID: input.followupId,
    商品ID: input.productId,
    商品名称: input.productName,
    跟进状态: input.status,
    备注: input.note,
    负责人: input.owner,
  };
}

/** 观测归一：指标缺省写空值、rawFields 白名单外的键已在校验阶段拒绝。 */
export function normalizeObservation(input: HistoryObservation): HistoryObservation {
  const metrics = {} as Record<HistoryMetric, HistoryValue>;
  for (const metric of HISTORY_METRICS) {
    const value = input.metrics?.[metric];
    metrics[metric] = value
      ? {
          lo: typeof value.lo === 'number' && Number.isFinite(value.lo) ? value.lo : null,
          hi: typeof value.hi === 'number' && Number.isFinite(value.hi) ? value.hi : null,
          raw: typeof value.raw === 'string' ? value.raw : '',
        }
      : { ...EMPTY_VALUE };
  }
  return { ...input, metrics, rawFields: input.rawFields ?? {} };
}
