import type { ServiceReportDetailRow } from './types.ts';
import type { EvidenceInput, EvidenceItem } from '@shared/protocol-contract';

const FIELDS = {
  product: '商品标题线索', price: '商品价格带', gmv: '支付金额', qty: '成交件数',
  clicks: '点击次数', rank: '原榜排名', rankChange: '原榜名次变化', videos: '带货视频数',
} as const;

type Field = keyof typeof FIELDS;

function compact(value: string | undefined, limit: number): string {
  return value?.trim().replace(/\s+/g, ' ').slice(0, limit) || '';
}

export function projectPoolReportEvidence(details: readonly ServiceReportDetailRow[]) {
  const groups = new Map<string, string>();
  return details.map((row, index) => {
    const ref = 'P' + (index + 1);
    const begin = compact(row.begin, 22);
    const end = compact(row.end, 22);
    const date = /^\d{4}-\d{2}-\d{2}$/;
    const category = compact(row.category, 108);
    const window = compact(row.windowLabel, 36);
    let comparisonGroup: string | null = null;
    if (row.window && date.test(begin) && date.test(end) && begin <= end && row.timezone &&
        row.source && row.source !== '来源待核' && row.datasetName && category) {
      const key = JSON.stringify([row.source, row.datasetName, row.datasetMode, row.window, begin, end, row.timezone, row.category]);
      comparisonGroup = groups.get(key) ?? 'G' + (groups.size + 1);
      groups.set(key, comparisonGroup);
    }
    const facts: Record<Field, string | null> = {
      product: compact(row.name, 150),
      price: row.priceBandSource === 'window' || row.priceBandSource === 'legacy' ? compact(row.priceBandText, 55) || null : null,
      gmv: row.gmv ? compact(row.gmvText, 55) || null : null,
      qty: row.qty ? compact(row.qtyText, 55) || null : null,
      clicks: row.clicks ? compact(row.clicksText, 55) || null : null,
      rank: /^\d[\d,]*$/.test(row.rankText) ? row.rankText : null,
      rankChange: row.rankChangeText && !/未提供|待核/.test(row.rankChangeText) ? compact(row.rankChangeText, 55) : null,
      videos: row.videos ? compact(row.videosText, 55) || null : null,
    };
    return { ref, category, comparisonGroup, window, begin, end, facts };
  });
}

export function poolReportEvidenceIndex(details: readonly ServiceReportDetailRow[]) {
  const fields = Object.keys(FIELDS) as Field[];
  return new Map(projectPoolReportEvidence(details).flatMap((product) => fields.map((field) => {
    const value = product.facts[field];
    const period = [product.window, product.begin && product.end
      ? product.begin === product.end ? product.begin : product.begin + ' 至 ' + product.end
      : '起止日期未提供'].filter(Boolean).join(' · ');
    const label = FIELDS[field] + '：' + (value || '未提供') + '（' + period + '）';
    return [product.ref + '.' + field, { ref: product.ref, group: product.comparisonGroup, field, value, label }] as const;
  })));
}

type EvidenceIndex = ReturnType<typeof poolReportEvidenceIndex>;
type Basis = EvidenceInput['basis'];

const outsideSnapshot = 'AI 分析引用了本次快照之外的证据，请重试。';
const missingSupport = {
  observation: 'AI 分析未引用实际样本证据，请重试。',
  comparison: 'AI 分析引用了不可直接比较的商品口径，请重试。',
  gap: 'AI 分析未核对待补指标，请重试。',
};

export function assessPoolEvidence(references: readonly string[], basis: Basis, index: EvidenceIndex) {
  if (references.length < 1 || references.length > 6) return { items: [], error: outsideSnapshot };
  const codes = [...new Set(references)];
  const items = references.map((reference): EvidenceItem => {
    const fact = index.get(reference);
    if (!fact) return { reference, label: '本次快照无此引用', value: null, role: 'unknown', supportsBasis: false, comparedWith: [] };
    const { value, label } = fact;
    const comparedWith = basis === 'comparison' && fact.group && value && fact.field !== 'product' && fact.field !== 'rankChange'
      ? codes.filter(code => {
        const other = index.get(code);
        return other && other.ref !== fact.ref && other.group === fact.group && other.field === fact.field && other.value;
      }) : [];
    const role = value === null ? 'missing' : comparedWith.length ? 'comparison' : 'observed';
    const supportsBasis = role === 'comparison' || (basis === 'gap' && role === 'missing') || (basis === 'observation' && Boolean(value));
    return { reference, label, value, role, supportsBasis, comparedWith };
  });
  if (items.some(item => item.role === 'unknown')) return { items, error: outsideSnapshot };
  return { items, error: items.some(item => item.supportsBasis) ? null : missingSupport[basis] };
}

export function checkedPoolEvidence(raw: unknown, basis: unknown, index: EvidenceIndex): { basis: Basis; evidence: string[]; refs: string[] } {
  if (!Array.isArray(raw) || !raw.every((code): code is string => typeof code === 'string')) throw new Error(outsideSnapshot);
  if (basis !== 'observation' && basis !== 'comparison' && basis !== 'gap') {
    throw new Error('AI 分析未区分观察、比较和缺项，请重试。');
  }
  const { error } = assessPoolEvidence(raw, basis, index);
  if (error) throw new Error(error);
  const evidence = [...new Set(raw)];
  return { basis, evidence, refs: [...new Set(evidence.map(code => index.get(code)!.ref))] };
}

export function evidenceItemLabel(item: EvidenceItem): string {
  const prefix = item.reference + ' · ' + item.label;
  switch (item.role) {
    case 'unknown': return prefix;
    case 'missing': return prefix + (item.supportsBasis ? ' · 支持缺项核对' : ' · 仅作缺失背景');
    case 'comparison': return prefix + ' · 同口径比较，对照 ' + item.comparedWith.join('、');
    case 'observed': return prefix + (item.supportsBasis ? ' · 支持观察' : ' · 仅作已记录背景');
  }
}

export function poolReportEvidenceLabels(codes: readonly string[] | undefined, index: EvidenceIndex, basis?: Basis): string[] {
  if (basis && codes) return assessPoolEvidence(codes, basis, index).items.map(evidenceItemLabel);
  return (codes ?? []).flatMap((code) => {
    const fact = index.get(code);
    return fact ? [code + ' · ' + fact.label + ' · 旧报告未记录引用用途'] : [];
  });
}
