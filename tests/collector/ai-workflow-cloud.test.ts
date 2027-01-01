import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';

import {
  HISTORY_METRICS,
  HISTORY_METRIC_LABELS,
  HISTORY_METRIC_UNITS,
  type HistoryMetric,
  type HistoryObservation,
  type HistoryQueryRequest,
  type HistoryQueryResponse,
  type HistoryScope,
  type HistorySignal,
  type HistoryValue,
  type ProductHistory,
} from '../../shared/history.interface.ts';
import type { MetricWindow } from '../../client/src/pages/selection-workbench/recommendation-model.ts';
import type { AiPick } from '../../client/src/pages/selection-workbench/ai-selection.ts';
import * as aiSelectionModule from '../../client/src/pages/selection-workbench/ai-selection.ts';
import * as recommendationModule from '../../client/src/pages/selection-workbench/recommendation-model.ts';
import { scopeSignature } from '../../client/src/pages/selection-workbench/history-trend-model.ts';

// 历史复核只消费当前云端快照的已核事实：来源/统计窗口/类目榜单/币种时区必须精确
// 隔离，缺采不等于下榜，不补零、不插值、不由历史升级或改写原评分。
// 云端读取走真实 createCloudWorkflowDependencies，只把 historyApi 换成可在本机
// 复现的响应，用来核对真实分片、真实 body 与真实 API 形状。
const WORKBENCH = new URL('../../client/src/pages/selection-workbench/', import.meta.url);

const historyQueryCalls: HistoryQueryRequest[] = [];
let respond: (body: HistoryQueryRequest) => HistoryQueryResponse = () => ({
  histories: [],
  batches: [],
  readAt: '2026-12-17T06:00:00Z',
});

const realModules: Record<string, unknown> = {
  './ai-selection': aiSelectionModule,
  './recommendation-model': recommendationModule,
};

const stubs: Record<string, unknown> = {
  './ai-adapter': {
    askSelectionModel: async (): Promise<Record<string, unknown>> => {
      throw new Error('生产模型不应在合同测试中运行。');
    },
  },
  './history-api': {
    historyApi: {
      query: async (body: HistoryQueryRequest): Promise<HistoryQueryResponse> => {
        historyQueryCalls.push(body);
        return respond(body);
      },
    },
    historyError: (): string => '',
  },
};

const moduleCache = new Map<string, Record<string, unknown>>();

function loadFile(url: URL): Record<string, unknown> {
  const cached = moduleCache.get(url.href);
  if (cached) return cached;
  assert.ok(existsSync(url), `缺少 ${url.pathname}：AI 主流程源码不存在。`);
  const output = ts.transpileModule(readFileSync(url, 'utf8'), {
    fileName: url.pathname,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      removeComments: true,
    },
  }).outputText;
  const module = { exports: {} as Record<string, unknown> };
  moduleCache.set(url.href, module.exports);
  const requireFrom = (id: string): unknown => {
    const key = id.replace(/\.ts$/, '');
    if (Object.hasOwn(stubs, key)) return stubs[key];
    if (Object.hasOwn(realModules, key)) return realModules[key];
    if (key.startsWith('@shared/')) {
      const target = new URL(
        '../../shared/' + key.slice('@shared/'.length) + '.ts',
        import.meta.url,
      );
      return loadFile(target);
    }
    if (key.startsWith('.')) return loadFile(new URL(key + '.ts', url));
    throw new Error(`${url.pathname} 引入了测试未提供的依赖 ${id}。`);
  };
  new Function('require', 'module', 'exports', output)(requireFrom, module, module.exports);
  return module.exports;
}

function loadWorkbench<T>(file: string): T {
  return loadFile(new URL(file, WORKBENCH)) as T;
}

interface TrendFact {
  key: string;
  id: string;
  scopeKey: string;
  window: MetricWindow;
  date: string;
  kind: 'observation' | 'signal' | 'gap';
  label: string;
  valueText: string;
}

interface TrendRequest {
  ids: string[];
  begin: string;
  end: string;
  scopeKey: string;
  window: MetricWindow;
  signal: AbortSignal;
}

interface TrendReview {
  decision: '优先跟进' | '继续观察' | '暂缓';
  reason: string;
  nextStep: string;
  facts: TrendFact[];
}

interface SelectionBatchContext {
  name: string;
  category: string;
  window: MetricWindow;
  businessDate: string;
  scopeKey: string;
}

interface SelectionBatch {
  key: string;
  ready: boolean;
  items: Array<{ row: { productId: string } }>;
  context: SelectionBatchContext;
}

interface ModelSurface {
  selectionPeriod(businessDate: string): { begin: string; end: string };
  trySelectionPeriod(businessDate: string): { begin: string; end: string } | null;
  comparableTrendFacts(facts: readonly TrendFact[], request: TrendRequest): TrendFact[];
  readTrendReview(
    raw: Record<string, unknown>,
    picks: readonly AiPick[],
    facts: readonly TrendFact[],
    reviewed?: ReadonlySet<string> | readonly string[],
  ): Record<string, TrendReview>;
}

interface ObservationRecord {
  key: string;
  id: string;
  category: string;
  source: string;
  zone: string;
  window: MetricWindow;
  begin: string;
  end: string;
  gmv: { lo: number; hi: number } | null;
  qty: { lo: number; hi: number } | null;
  cutoff: string;
  scopeKey?: string;
  gap?: string;
  dayEndPending?: boolean;
}

interface CloudObservationView {
  id: string;
  date: string;
  scopeKey: string;
  valueText: string;
  status: string;
}

interface CloudAnswer {
  period: { begin: string; end: string };
  metric: 'gmv' | 'qty';
  groups: unknown[];
  leading: string[];
  summary: string;
  observations?: CloudObservationView[];
  coverage?: {
    scopeKey: string;
    window: MetricWindow;
    days: number;
    span: number;
    gapDays: number;
    dayEndPending: boolean;
  };
  mode?: 'archive' | 'cloud';
}

interface CloudDependencies {
  loadTrendEvidence(request: TrendRequest): Promise<TrendFact[]>;
  loadHistory(
    period: { begin: string; end: string },
    signal: AbortSignal,
    context: SelectionBatchContext,
  ): Promise<ObservationRecord[]>;
  summarizeHistory(
    records: ObservationRecord[],
    period: { begin: string; end: string },
    metric: 'gmv' | 'qty',
    window: MetricWindow,
    categories?: string[],
  ): CloudAnswer;
}

interface CloudSurface {
  selectionContextFromSnapshot(snapshot: unknown): {
    context: SelectionBatchContext | null;
    issue: string;
    observations: HistoryObservation[];
  };
  createCloudWorkflowDependencies(
    queryClient: unknown,
    batch?: SelectionBatch | null,
    observations?: readonly HistoryObservation[],
  ): CloudDependencies;
}

const model = loadWorkbench<ModelSurface>('ai-workflow-model.ts');
const cloud = loadWorkbench<CloudSurface>('ai-workflow-cloud.ts');

const ID_A = '3844114481789665554';
const ID_B = '3844114481789665555';

const scope: HistoryScope = {
  source: '抖音电商罗盘',
  windowKey: 'realtime',
  windowLabel: '今日实时',
  windowBegin: '2026-12-08',
  windowEnd: '2026-12-14',
  category: '智能家居 / 家装建材',
  boardScope: '罗盘短视频商品榜',
  definition: '短视频每日累计',
  currency: 'CNY',
  timeZone: 'Asia/Shanghai',
  verification: 'verified',
};

const scopeKey = scopeSignature(scope);
const otherScope: HistoryScope = { ...scope, category: '智能家居' };
const otherScopeKey = scopeSignature(otherScope);
const PERIOD = { begin: '2026-12-08', end: '2026-12-14' };

const emptyValue: HistoryValue = { lo: null, hi: null, raw: '' };

function emptyMetrics(): Record<HistoryMetric, HistoryValue> {
  const metrics = {} as Record<HistoryMetric, HistoryValue>;
  for (const metric of HISTORY_METRICS) metrics[metric] = { ...emptyValue };
  return metrics;
}

function observationOf(
  target: HistoryScope,
  productId: string,
  businessDate: string,
): HistoryObservation {
  return {
    productId,
    name: '收纳挂架 ' + productId,
    shopName: '甲店',
    businessDate,
    collectedAt: null,
    timePrecision: 'date',
    scope: target,
    metrics: emptyMetrics(),
    rawFields: {},
  };
}

function metricLabel(metric: HistoryMetric): string {
  return HISTORY_METRIC_LABELS[metric] + '（' + HISTORY_METRIC_UNITS[metric] + '）';
}

interface PointSpec {
  date: string;
  at: string;
  missing?: boolean;
  reason?: string;
  dayEndPending?: boolean;
}

interface FixtureOptions {
  points?: (productId: string) => PointSpec[];
  signal?: boolean;
  historyScope?: HistoryScope;
}

function signalOf(
  body: HistoryQueryRequest,
  productId: string,
  enabled: boolean,
): HistorySignal {
  return {
    signalId: 'sig-' + productId + '-' + body.metric,
    productId,
    metric: body.metric,
    start: body.start,
    end: body.end,
    startSnapshotId: null,
    endSnapshotId: null,
    scopeKey,
    collectedDays: enabled ? 5 : 0,
    comparableDays: enabled ? 4 : 0,
    coverage: enabled ? '7 个自然日中 5 天已采' : '',
    direction: enabled ? '档位上移' : '',
    stageClue: enabled ? '阶段线索：连续两次上移' : '',
    amountEvidence: '',
    rankEvidence: '',
    videoEvidence: '',
    suggestedAction: '继续观察',
    version: 'v1',
    evidence: {},
  };
}

function historyOf(
  body: HistoryQueryRequest,
  productId: string,
  options: FixtureOptions,
): ProductHistory {
  const historyScope = options.historyScope ?? scope;
  const points = options.points ? options.points(productId) : [];
  return {
    productId,
    scopeKey: scopeSignature(historyScope),
    scope: historyScope,
    points: points.map((point, index) => ({
      date: point.date,
      at: point.at,
      snapshotId: point.missing ? null : 'snap-' + productId + '-' + body.metric + '-' + index,
      batchId: 'batch-1',
      value: point.missing ? { ...emptyValue } : { lo: 10, hi: 20, raw: '' },
      missingReason: point.missing ? point.reason ?? '该日无采集' : '',
      dayEndPending: point.dayEndPending === true,
    })),
    signal: signalOf(body, productId, options.signal === true),
    lineAllowed: false,
    explanations: [],
  };
}

function respondWith(options: FixtureOptions): void {
  respond = (body) => ({
    histories: body.productIds.map((id) => historyOf(body, id, options)),
    batches: [],
    readAt: '2026-12-17T06:00:00Z',
  });
}

function idsOf(count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) => '38552686384246' + String(index).padStart(5, '0'),
  );
}

function batchFor(ids: string[]): SelectionBatch {
  return {
    key: '7',
    ready: true,
    items: ids.map((id) => ({ row: { productId: id } })),
    context: {
      name: '本批',
      category: '家装建材',
      window: 'realtime',
      businessDate: '2026-12-14',
      scopeKey,
    },
  };
}

function dependenciesFor(ids: string[], observations?: readonly HistoryObservation[]) {
  const queryClient = {
    fetchQuery: (options: {
      queryFn: (context: { signal: AbortSignal }) => Promise<HistoryQueryResponse>;
    }): Promise<unknown> => options.queryFn({ signal: new AbortController().signal }),
  };
  return cloud.createCloudWorkflowDependencies(
    queryClient,
    batchFor(ids),
    observations ?? [observationOf(scope, ids[0] ?? ID_A, '2026-12-14')],
  );
}

function requestFor(ids: string[], overrides: Partial<TrendRequest> = {}): TrendRequest {
  return {
    ...PERIOD,
    ids,
    window: 'realtime',
    scopeKey,
    signal: new AbortController().signal,
    ...overrides,
  };
}

function pickOf(id: string): AiPick {
  return {
    item: { row: { productId: id, name: '收纳挂架 ' + id } },
    window: 'realtime',
    decision: '优先跟进',
    reason: '本批表现值得关注',
    nextStep: '核实内容承接',
    analysis: '已核实的运营判断',
    evidence: ['当前批次依据'],
    index: { total: 80, parts: [] },
    period: '本批',
    perspectives: [],
  };
}

function reviewOf(
  id: string,
  keys: string[],
  decision = '继续观察',
  reason = '成交档位存在阶段线索',
): Record<string, unknown> {
  return {
    products: [
      { id, decision, reason, nextStep: '复核次日表现', evidenceKeys: keys },
    ],
  };
}

function factOf(key: string, overrides: Partial<TrendFact> = {}): TrendFact {
  return {
    key,
    id: ID_A,
    date: '2026-12-14',
    scopeKey,
    window: 'realtime',
    kind: 'observation',
    label: '成交档位',
    valueText: '同口径阶段上移',
    ...overrides,
  };
}

test('七自然日以源业务日期为截至日；无法确认源日期时返回空而不造系统日期', () => {
  assert.deepEqual(model.selectionPeriod('2026-12-14'), {
    begin: '2026-12-08',
    end: '2026-12-14',
  });
  assert.deepEqual(model.selectionPeriod('2026-01-03'), {
    begin: '2025-12-28',
    end: '2026-01-03',
  });
  for (const broken of ['', '2026-02-30', '2026-13-01', '2026-12-14T00:00:00Z', '2026-12-8']) {
    assert.throws(() => model.selectionPeriod(broken), /日期待核/, broken);
    assert.equal(model.trySelectionPeriod(broken), null, broken);
  }
  assert.deepEqual(model.trySelectionPeriod('2026-12-14'), PERIOD);
});

test('历史证据按来源口径、窗口、商品与区间精确隔离，缺采原样保留不补零', () => {
  const facts: TrendFact[] = [
    factOf('fact-1', { date: '2026-12-08' }),
    factOf('gap', { kind: 'gap', date: '2026-12-13', label: '缺采', valueText: '缺少采集批次' }),
    factOf('wrong-scope', { scopeKey: otherScopeKey }),
    factOf('wrong-window', { window: 'week' }),
    factOf('other-product', { id: ID_B }),
    factOf('outside', { date: '2026-12-07' }),
    factOf('outside-late', { date: '2026-12-15' }),
  ];
  const valid = model.comparableTrendFacts(facts, requestFor([ID_A]));
  assert.deepEqual(valid.map((fact) => fact.key), ['fact-1', 'gap']);
  assert.equal(valid[1].kind, 'gap');
  assert.equal(valid[1].valueText, '缺少采集批次', '缺采保留原文，不当 0 也不当下榜。');
});

test('字段不全或证据键重复时明确报错，不静默吞掉', () => {
  assert.throws(
    () => model.comparableTrendFacts([factOf('broken', { valueText: ' ' })], requestFor([ID_A])),
    /待核/,
  );
  assert.throws(
    () => model.comparableTrendFacts([factOf('broken', { date: '12-14' })], requestFor([ID_A])),
    /待核/,
  );
  assert.throws(
    () => model.comparableTrendFacts([factOf('fact-1'), factOf('fact-1')], requestFor([ID_A])),
    /重复/,
  );
  assert.throws(
    () => model.comparableTrendFacts(undefined as unknown as TrendFact[], requestFor([ID_A])),
    /读取失败/,
  );
});

test('历史复核校验完整 ID、覆盖、枚举、证据归属与缺采遗漏', () => {
  const picks = [pickOf(ID_A)];
  const facts = [
    factOf('fact-1'),
    factOf('gap', { kind: 'gap', date: '2026-12-13', label: '缺采', valueText: '缺少采集批次' }),
  ];
  const read = (raw: Record<string, unknown>): Record<string, TrendReview> =>
    model.readTrendReview(raw, picks, facts);

  const good = read(reviewOf(ID_A, ['fact-1', 'gap']));
  assert.equal(good[ID_A].facts.length, 2);
  assert.equal(good[ID_A].decision, '继续观察');

  assert.throws(() => read({ products: [] }), /覆盖全部入选商品/);
  assert.throws(
    () => read({ products: [{ id: Number(ID_A), decision: '继续观察', reason: '阶段线索', nextStep: '复核次日', evidenceKeys: ['fact-1'] }] }),
    /商品或判断/,
  );
  assert.throws(
    () => read({ products: [{ id: ID_B, decision: '继续观察', reason: '阶段线索', nextStep: '复核次日', evidenceKeys: ['fact-1'] }] }),
    /商品或判断/,
  );
  assert.throws(
    () => read({ products: [{ id: ID_A, decision: '重点关注', reason: '阶段线索', nextStep: '复核次日', evidenceKeys: ['fact-1'] }] }),
    /商品或判断/,
  );
  assert.throws(
    () => read({ products: [{ id: ID_A, decision: '暂缓', reason: '阶段线索', nextStep: '复核次日', evidenceKeys: [] }] }),
    /依据/,
  );
  assert.throws(
    () => read({ products: [{ id: ID_A, decision: '继续观察', reason: '阶段线索', nextStep: '复核次日', evidenceKeys: ['invented'] }] }),
    /不存在/,
  );
  assert.throws(() => read(reviewOf(ID_A, ['fact-1'])), /遗漏/, '缺采证据必须纳入依据。');
  assert.throws(
    () => read(reviewOf(ID_A, ['fact-1', 'gap'], '继续观察', '增长20%')),
    /量化/,
  );
  assert.throws(
    () => read(reviewOf(ID_A, ['fact-1', 'gap'], '继续观察', '毛利率已确认提升')),
    /不能新增/,
  );
  assert.equal(picks[0].decision, '优先跟进', '复核不改写原始 AI 判断。');
});

test('无有效观测的商品不进入复核：仅信号或仅缺采不改判也不报错', () => {
  const picks = [pickOf(ID_A)];
  const signalOnly = [factOf('signal', { kind: 'signal', label: '成交档位覆盖', valueText: '7 日覆盖 5 天' })];
  // 模型即使给出优先跟进，也只保留本批原判断，不拿缺口升级，也不使复核失败。
  assert.equal(
    Object.keys(model.readTrendReview(reviewOf(ID_A, ['signal'], '优先跟进'), picks, signalOnly)).length,
    0,
  );
  const gapOnly = [factOf('gap', { kind: 'gap', date: '2026-12-13', valueText: '缺少采集批次' })];
  assert.equal(
    Object.keys(model.readTrendReview(reviewOf(ID_A, ['gap'], '优先跟进'), picks, gapOnly)).length,
    0,
  );
  assert.equal(picks[0].decision, '优先跟进', '原始 AI 判断不被改写。');
  const observed = [factOf('obs', { kind: 'observation' })];
  assert.equal(
    model.readTrendReview(reviewOf(ID_A, ['obs'], '优先跟进'), picks, observed)[ID_A].decision,
    '优先跟进',
    '有真实观测时才真正复核。',
  );
  // 显式 validSet 收窄：有观测事实但不在复核集合里的商品同样不改判。
  assert.equal(
    Object.keys(model.readTrendReview(reviewOf(ID_A, ['obs'], '继续观察'), picks, observed, [])).length,
    0,
  );
});

test('同 scope 不同 ID 的事实键各自唯一，120 款按 100+20 真实调用且一款不丢', async () => {
  const ids = idsOf(120);
  // 同一 scope、同一天、同一时点：键里没有商品ID就会互相覆盖。
  respondWith({ points: () => [{ date: '2026-12-14', at: '2026-12-14 12:00' }] });
  historyQueryCalls.length = 0;

  const facts = await dependenciesFor(ids).loadTrendEvidence(requestFor(ids));

  const perMetric = new Map<string, number[]>();
  for (const body of historyQueryCalls) {
    const lengths = perMetric.get(body.metric) ?? [];
    lengths.push(body.productIds.length);
    perMetric.set(body.metric, lengths);
    assert.equal(body.windowKey, 'realtime');
    assert.equal(body.start, PERIOD.begin);
    assert.equal(body.end, PERIOD.end);
    assert.equal(body.range, 'seven-days');
    assert.equal(body.scopes.length, 1);
    assert.equal(scopeSignature(body.scopes[0]), scopeKey);
    assert.equal(typeof body.productIds[0], 'string');
  }
  assert.equal(historyQueryCalls.length, HISTORY_METRICS.length * 2, '8 个指标 × 2 个分片');
  for (const metric of HISTORY_METRICS) {
    const lengths = perMetric.get(metric)?.slice().sort((first, second) => first - second);
    assert.deepEqual(lengths, [20, 100], `${metric} 必须按 100+20 分片`);
  }
  const queried = new Set(historyQueryCalls.flatMap((body) => body.productIds));
  assert.equal(queried.size, 120, '真实调用覆盖全部 120 个完整字符串ID。');

  assert.equal(facts.length, 120 * HISTORY_METRICS.length, '观测事实一款不少。');
  assert.equal(new Set(facts.map((fact) => fact.key)).size, facts.length, '事实键必须唯一');
  assert.equal(new Set(facts.map((fact) => fact.id)).size, 120);
  assert.ok(facts.every((fact) => fact.kind === 'observation'));
  assert.ok(facts.every((fact) => fact.key.includes(fact.id)), '事实键必须带商品ID');
  assert.ok(facts.every((fact) => fact.scopeKey === scopeKey));
  assert.ok(facts.every((fact) => fact.window === 'realtime'));
});

test('真实 API 形状：观测、缺采、日终与 scope/date 原样映射', async () => {
  respondWith({
    points: () => [
      { date: '2026-12-10', at: '2026-12-10 17:00' },
      { date: '2026-12-13', at: '', missing: true, reason: '该日无采集' },
      { date: '2026-12-14', at: '2026-12-14 12:00', dayEndPending: true },
    ],
  });
  historyQueryCalls.length = 0;
  const facts = await dependenciesFor([ID_A]).loadTrendEvidence(requestFor([ID_A]));
  const gmv = facts.filter((fact) => fact.label.startsWith(metricLabel('gmv')));
  const observed = gmv.filter((fact) => fact.kind === 'observation');
  const gaps = gmv.filter((fact) => fact.kind === 'gap');

  assert.deepEqual(observed.map((fact) => fact.date), ['2026-12-10', '2026-12-14']);
  assert.equal(observed[0].valueText, '10–20', '区间原样，不取中点。');
  assert.ok(gaps.some((fact) => fact.label === metricLabel('gmv') + '缺项'));
  assert.equal(gaps.find((fact) => fact.label === metricLabel('gmv') + '缺项')?.valueText, '该日无采集');
  assert.ok(gaps.some((fact) => fact.label === metricLabel('gmv') + '日终'));
  assert.equal(
    gaps.find((fact) => fact.label === metricLabel('gmv') + '日终')?.valueText,
    '末批未确认，日代表待核',
  );
  for (const fact of gmv) {
    assert.equal(fact.id, ID_A);
    assert.equal(fact.scopeKey, scopeKey);
    assert.equal(fact.window, 'realtime');
  }
});

test('阶段信号不裁剪，且无历史商品显式补 gap 不漏款', async () => {
  respondWith({ signal: true });
  historyQueryCalls.length = 0;
  const facts = await dependenciesFor([ID_A]).loadTrendEvidence(requestFor([ID_A]));

  const signals = facts.filter((fact) => fact.kind === 'signal');
  assert.equal(signals.length, HISTORY_METRICS.length * 2, '每个指标保留覆盖与阶段两条信号');
  assert.ok(signals.some((fact) => fact.valueText === '7 个自然日中 5 天已采'));
  assert.ok(signals.some((fact) => fact.valueText === '阶段线索：连续两次上移；档位上移'));

  const gap = facts.find((fact) => fact.kind === 'gap');
  assert.ok(gap, '没有观测的商品必须显式给出缺项。');
  assert.equal(gap?.id, ID_A);
  assert.equal(gap?.label, '历史缺项');
  assert.equal(gap?.valueText, '暂无同口径观测');
  assert.equal(gap?.date, PERIOD.end);
});

test('只借本次请求的精确 scopeKey，不并入其他已核口径', async () => {
  respondWith({ points: () => [{ date: '2026-12-14', at: '2026-12-14 12:00' }], historyScope: otherScope });
  historyQueryCalls.length = 0;
  const crossed = await dependenciesFor([ID_A]).loadTrendEvidence(requestFor([ID_A]));
  assert.deepEqual(historyQueryCalls[0].scopes.map(scopeSignature), [scopeKey]);
  assert.equal(crossed.filter((fact) => fact.kind === 'observation').length, 0, '异口径观测不得借用。');
  assert.equal(crossed.filter((fact) => fact.kind === 'gap').length, 1);

  await assert.rejects(
    async () => dependenciesFor([ID_A]).loadTrendEvidence(requestFor([ID_A], { scopeKey: otherScopeKey })),
    /可比口径待核/,
  );
});

test('批次上下文：无历史观测时回退真实指标窗口，源日期仍为空可继续推荐', () => {
  const data = {
    mode: 'import',
    rows: [
      {
        productId: ID_A,
        compassWindows: { realtime: { gmv: { lo: 100, hi: 200 }, qty: { lo: 5, hi: 8 } } },
      },
    ],
  };
  const realtime = cloud.selectionContextFromSnapshot({ data });
  assert.ok(realtime.context);
  assert.equal(realtime.context?.window, 'realtime');
  assert.equal(realtime.context?.businessDate, '', '不能用导入时间或系统日期冒充源业务日期。');
  assert.equal(realtime.issue, '本批源业务日期待核');

  const twoWindows = cloud.selectionContextFromSnapshot({
    data: {
      mode: 'import',
      rows: [
        {
          productId: ID_A,
          compassWindows: {
            realtime: { gmv: { lo: 100, hi: 200 } },
            week: { gmv: { lo: 100, hi: 200 } },
          },
        },
      ],
    },
  });
  assert.equal(twoWindows.context, null);
  assert.equal(twoWindows.issue, '本批统计窗口待核');

  const empty = cloud.selectionContextFromSnapshot({ data: null });
  assert.equal(empty.context, null);
  assert.equal(empty.issue, '本批数据尚未载入');
});

test('云端多日实时历史：保留真实窗口/日期/口径与缺采、日终待核，不作期间合计', async () => {
  respond = (body) => ({
    histories: body.productIds.map((id) =>
      historyOf(body, id, {
        points: () =>
          body.metric === 'gmv'
            ? [
                { date: '2026-12-10', at: '2026-12-10 17:00' },
                { date: '2026-12-11', at: '2026-12-11 17:00' },
                { date: '2026-12-13', at: '', missing: true, reason: '该日无采集' },
                { date: '2026-12-14', at: '2026-12-14 12:00', dayEndPending: true },
              ]
            : [
                { date: '2026-12-10', at: '2026-12-10 17:00' },
                { date: '2026-12-14', at: '2026-12-14 12:00', dayEndPending: true },
              ],
      }),
    ),
    batches: [],
    readAt: '2026-12-17T06:00:00Z',
  });
  historyQueryCalls.length = 0;
  const dependencies = dependenciesFor([ID_A]);
  const records = await dependencies.loadHistory(
    PERIOD,
    new AbortController().signal,
    batchFor([ID_A]).context,
  );

  assert.equal(records.length, 4, '两个时点、一天缺采与末批各保留一条。');
  assert.ok(records.every((record) => record.window === 'realtime'), '不得把实时改写成日窗口。');
  assert.ok(records.every((record) => record.scopeKey === scopeKey), '只保留精确口径。');
  const gap = records.find((record) => record.gap);
  assert.equal(gap?.gap, '该日无采集');
  assert.equal(gap?.begin, '2026-12-13');
  assert.equal(gap?.end, '2026-12-13');
  assert.ok(records.some((record) => record.dayEndPending === true), '末批只标日终待核。');

  const answer = dependencies.summarizeHistory(records, PERIOD, 'gmv', 'realtime', []);
  assert.equal(answer.mode, 'cloud');
  assert.deepEqual(answer.period, PERIOD, '保留原区间。');
  assert.deepEqual(answer.groups, []);
  assert.deepEqual(answer.leading, [], '时点累计不能当期间领先类目。');
  assert.ok(!answer.summary.includes('没有同口径'), '有真实记录时不得误报无记录。');
  assert.match(answer.summary, /不作期间累计成交/);

  const views = answer.observations ?? [];
  assert.equal(views.length, 4);
  const observed = views.find((view) => view.date === '2026-12-10');
  assert.equal(observed?.valueText, '10–20', '原始区间原样展示，不取中点。');
  assert.equal(observed?.status, '观测');
  assert.equal(observed?.scopeKey, scopeKey);
  assert.equal(observed?.id, ID_A);
  assert.equal(views.find((view) => view.date === '2026-12-13')?.status, '该日无采集', '缺采原样保留。');
  assert.equal(views.find((view) => view.date === '2026-12-13')?.valueText, '');
  assert.match(views.find((view) => view.date === '2026-12-14')?.status ?? '', /日终待核/);
  assert.deepEqual(answer.coverage, {
    scopeKey,
    window: 'realtime',
    days: 3,
    span: 7,
    gapDays: 1,
    dayEndPending: true,
  });
});

test('云端没有同口径记录或窗口不符时只给短状态，不造日期也不混口径', () => {
  const dependencies = dependenciesFor([ID_A]);
  const empty = dependencies.summarizeHistory([], PERIOD, 'gmv', 'realtime', []);
  assert.equal(empty.mode, 'cloud');
  assert.deepEqual(empty.period, PERIOD);
  assert.deepEqual(empty.leading, []);
  assert.deepEqual(empty.observations, []);
  assert.match(empty.summary, /没有同口径/);

  const record: ObservationRecord = {
    key: 'k-1',
    id: ID_A,
    category: '智能家居 / 家装建材',
    source: scope.source,
    zone: scope.timeZone,
    window: 'day',
    begin: '2026-12-10',
    end: '2026-12-10',
    gmv: { lo: 10, hi: 20 },
    qty: null,
    cutoff: '',
    scopeKey,
  };
  assert.deepEqual(
    dependencies.summarizeHistory([record], PERIOD, 'gmv', 'realtime', []).observations,
    [],
    '不同统计窗口不得混入实时回答。',
  );
  const outside: ObservationRecord = { ...record, window: 'realtime', begin: '2026-12-01', end: '2026-12-01' };
  assert.deepEqual(
    dependencies.summarizeHistory([outside], PERIOD, 'gmv', 'realtime', []).observations,
    [],
    '区间外的记录不得计入。',
  );
  const daily: ObservationRecord = { ...record, window: 'realtime' };
  const answer = dependencies.summarizeHistory([daily], PERIOD, 'gmv', 'realtime', []);
  assert.equal(answer.observations?.length, 1, '真实窗口的日代表观测可比较区间变档。');
  assert.equal(answer.coverage?.span, 7);
});
