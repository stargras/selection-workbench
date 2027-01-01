// AI 结果区的真实渲染测试：用 TypeScript transpileModule + react-dom/server
// 直接渲染 production 的 AiWorkflowResults.tsx，只替换 Checkbox/Skeleton/
// UniversalLink/结果卡片外壳等视觉依赖，排序、历史复核、指数与选择计数全部
// 走真实源码。react / react-dom / lucide-react 来自真实 node_modules。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import type { FC, ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

import type { Candidate, Criterion, Direction } from '../../client/src/pages/selection-workbench/recommendation-model.ts';
import type { AiPick, Decision } from '../../client/src/pages/selection-workbench/ai-judgment.ts';
import * as recommendationModule from '../../client/src/pages/selection-workbench/recommendation-model.ts';
import * as judgmentModule from '../../client/src/pages/selection-workbench/ai-judgment.ts';
import * as workflowModel from '../../client/src/pages/selection-workbench/ai-workflow-model.ts';

const nodeRequire = createRequire(import.meta.url);
const BARE_PACKAGES = new Set(['react', 'react/jsx-runtime', 'react-dom/server', 'lucide-react']);

interface CheckboxStubProps {
  id?: string;
  checked?: boolean;
}

interface LinkStubProps {
  to: string;
  children?: ReactNode;
}

interface ThumbStubProps {
  alt: string;
}

interface DisplayStubProps {
  display: { priceBandText: string; productId: string };
}

const StubCheckbox = (props: CheckboxStubProps): ReactElement =>
  createElement('span', {
    'data-checkbox': props.id ?? '',
    'data-checked': props.checked ? 'true' : 'false',
  });

const StubSkeleton = (): null => null;

const StubLink = (props: LinkStubProps): ReactElement =>
  createElement('a', { href: props.to }, props.children);

const StubThumb = (props: ThumbStubProps): ReactElement =>
  createElement('span', { 'data-thumb': props.alt });

const StubPriceBand = (props: DisplayStubProps): ReactElement =>
  createElement('span', null, props.display.priceBandText);

const StubProductId = (props: DisplayStubProps): ReactElement =>
  createElement('span', null, props.display.productId);

/** 只替换视觉外壳；排序、复核、指数、计数等业务逻辑一律加载真实源码。 */
const stubs: Record<string, Record<string, unknown>> = {
  '@client/src/components/ui/checkbox': { Checkbox: StubCheckbox },
  '@client/src/components/ui/textarea': { Textarea: 'textarea' },
  '@client/src/components/ui/skeleton': { Skeleton: StubSkeleton },
  '@client/src/lib/link': { UniversalLink: StubLink },
  './RankProductDetails': {
    RankProductThumb: StubThumb,
    RankPriceBand: StubPriceBand,
    RankProductId: StubProductId,
  },
};

/** 已在测试进程内以原生 ESM 加载的真实模块，给 CJS 侧复用同一份实现。 */
const realModules: Record<string, unknown> = {
  './recommendation-model': recommendationModule,
  './ai-judgment': judgmentModule,
};

const WORKBENCH = new URL('../../client/src/pages/selection-workbench/', import.meta.url);
const moduleCache = new Map<string, Record<string, unknown>>();

function relativeFile(from: URL, key: string): URL {
  const trimmed = key.replace(/\.tsx?$/, '');
  for (const extension of ['.ts', '.tsx']) {
    const candidate = new URL(trimmed + extension, from);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`${from.pathname} 引用的 ${key} 在源码中不存在。`);
}

function loadFile(url: URL): Record<string, unknown> {
  const cached = moduleCache.get(url.href);
  if (cached) return cached;
  assert.ok(existsSync(url), `缺少 ${url.pathname}：AI 结果区源码不存在。`);
  const output = ts.transpileModule(readFileSync(url, 'utf8'), {
    fileName: url.pathname,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
      removeComments: true,
    },
  }).outputText;
  const module = { exports: {} as Record<string, unknown> };
  moduleCache.set(url.href, module.exports);
  const requireFrom = (id: string): unknown => {
    const key = id.replace(/\.tsx?$/, '');
    if (Object.hasOwn(stubs, key)) return stubs[key];
    if (Object.hasOwn(realModules, key)) return realModules[key];
    if (BARE_PACKAGES.has(key)) return nodeRequire(key);
    if (key.startsWith('.')) return loadFile(relativeFile(url, key));
    throw new Error(`${url.pathname} 引入了测试未提供的依赖 ${id}。`);
  };
  new Function('require', 'module', 'exports', output)(requireFrom, module, module.exports);
  return module.exports;
}

const ID_A = '3844114481789665554';
const ID_B = '3844114481789665555';
const ID_C = '3844114481789665556';

interface ProductFixture {
  id: string;
  name: string;
  rank: number;
  qty: readonly [number, number];
  gmv: readonly [number, number];
  decision: Decision;
  total: number;
}

const FIXTURES: readonly ProductFixture[] = [
  {
    id: ID_A,
    name: '收纳挂架 A',
    rank: 3,
    qty: [10, 20],
    gmv: [100, 200],
    decision: '优先跟进',
    total: 82,
  },
  {
    id: ID_B,
    name: '收纳挂架 B',
    rank: 1,
    qty: [30, 40],
    gmv: [300, 400],
    decision: '继续观察',
    total: 68,
  },
  {
    id: ID_C,
    name: '收纳挂架 C',
    rank: 2,
    qty: [20, 25],
    gmv: [200, 260],
    decision: '优先跟进',
    total: 75,
  },
];

function fixtureOf(id: string): ProductFixture {
  const found = FIXTURES.find((product: ProductFixture) => product.id === id);
  if (!found) throw new Error('缺少测试商品 ' + id);
  return found;
}

function candidateOf(product: ProductFixture): Candidate {
  return {
    row: {
      productId: product.id,
      name: product.name,
      category: '家装建材',
      source: '抖音电商罗盘',
      sourceKey: '抖音电商罗盘',
      shopName: '示例店铺',
      compassWindows: {
        realtime: {
          rank: product.rank,
          newOnRank: false,
          rankChangeText: '上升2',
          gmv: { lo: product.gmv[0], hi: product.gmv[1] },
          qty: { lo: product.qty[0], hi: product.qty[1] },
          clicks: { lo: 10, hi: 20 },
          videos: { lo: 1, hi: 2 },
          window: {
            label: '今日实时',
            begin: '2026-12-14',
            end: '2026-12-14',
            timezone: 'Asia/Shanghai',
          },
          rankProduct: { priceBand: '¥0–¥40' },
        },
      },
    },
    flagship: true,
  };
}

function pickOf(product: ProductFixture): AiPick {
  return {
    item: candidateOf(product),
    index: {
      total: product.total,
      parts: [{ label: '需求匹配', points: 60, max: 70, detail: '商品特征符合本次需求' }],
    },
    analysis: '已核实的运营判断',
    reason: '本款成交区间高于同批商品',
    nextStep: '核实内容承接与素材重复度',
    decision: product.decision,
    perspectives: [],
    evidence: ['当前批次依据'],
    period: '今日实时（2026-12-14）',
    window: 'realtime',
  };
}

const picks: AiPick[] = FIXTURES.map((product: ProductFixture) => pickOf(product));
const nameOf = (pick: AiPick): string => String(pick.item.row.name);

/** 与 useAiWorkflow 相同的真实排序：productKey 回填，sortCandidates 决定顺序。 */
function ordered(list: readonly AiPick[], criterion: Criterion, direction: Direction): AiPick[] {
  const byKey = new Map<string, AiPick>(
    list.map((pick: AiPick) => [recommendationModule.productKey(pick.item.row), pick]),
  );
  return recommendationModule
    .sortCandidates(
      list.map((pick: AiPick) => pick.item),
      criterion,
      direction,
      'realtime',
    )
    .flatMap((item: Candidate) => {
      const pick = byKey.get(recommendationModule.productKey(item.row));
      return pick ? [pick] : [];
    });
}

interface TurnLike {
  query: string;
  kind: string;
  result: { message: string; picks: AiPick[] };
}

interface StateLike {
  batchKey: string | null;
  status: string;
  progress: string;
  error: string;
  turns: readonly TurnLike[];
  attempt: unknown;
  modelCalls: number;
  totalModelCalls: number;
}

interface ResultLike {
  picks: AiPick[];
  trendReviews: Record<string, workflowModel.TrendReview>;
  message: string;
  directions: string[];
  historyNotice?: string;
}

interface WorkflowHandleLike {
  state: StateLike;
  batch: null;
  result: ResultLike;
  picks: AiPick[];
  visiblePicks: AiPick[];
  chosen: AiPick[];
  busy: boolean;
  inquiring: boolean;
  decisionTab: string;
  selected: ReadonlySet<string>;
  inquiries: Readonly<Record<string, string>>;
  inquiryId: string;
  inquiryModelCalls: number;
  copied: string;
  actionError: string;
  query: string;
  setQuery: (value: string) => void;
  setDecisionTab: (tab: string) => void;
  toggle: (key: string) => void;
  selectAll: () => void;
  clearSelection: () => void;
  submit: (event: unknown) => void;
  compare: () => void;
  reanalyze: () => void;
  retry: () => void;
  cancel: () => void;
  openDetails: (pick: AiPick) => void;
  addToPool: (list: AiPick[]) => void;
  makeReport: (list: AiPick[]) => void;
  draftInquiry: (pick: AiPick) => void;
  copy: (text: string, key: string) => void;
}

interface ResultsProps {
  workflow: WorkflowHandleLike;
  batch: null;
  poolKeys: Set<string>;
  openPool: () => void;
  renderTrend: (pick: AiPick) => ReactNode;
  trendControls?: ReactNode;
}

function loadWorkbench<T>(file: string): T {
  return loadFile(new URL(file, WORKBENCH)) as T;
}

const AiWorkflowResults = loadWorkbench<{ default: FC<ResultsProps> }>(
  'AiWorkflowResults.tsx',
).default;

interface RenderOptions {
  /** 入选全批，用于“AI 入选 N 款”与已选计数。 */
  list: AiPick[];
  /** 当前分类 + 排行后的真实可见集合。 */
  visible: AiPick[];
  chosen?: AiPick[];
  decisionTab?: string;
  trendReviews?: Record<string, workflowModel.TrendReview>;
  totalModelCalls?: number;
}

interface RenderedCard {
  name: string;
  sequence: string;
  html: string;
}

interface RenderOutput {
  html: string;
  cards: RenderedCard[];
  /** 渲染期间触发的业务动作；真实交互才允许非空。 */
  actions: string[];
}

/** React SSR 会在相邻文本节点间插入注释分隔符，逐字断言前先去掉。 */
const clean = (markup: string): string => markup.replaceAll('<!-- -->', '');

function cardsOf(html: string): RenderedCard[] {
  return html
    .split('<article class="rec-product"')
    .slice(1)
    .map((part: string) => ({
      name: part.match(/aria-label="([^"]*)"/)?.[1] ?? '',
      sequence: part.match(/title="推荐序号">(\d+)</)?.[1] ?? '',
      html: part,
    }));
}

function renderResults(options: RenderOptions): RenderOutput {
  const actions: string[] = [];
  const record = (name: string) => (): void => {
    actions.push(name);
  };
  const list = [...options.list];
  const visible = [...options.visible];
  const chosen = [...(options.chosen ?? list)];
  const selected = new Set<string>(list.map((pick: AiPick) => String(pick.item.row.productId)));
  const workflowState: StateLike = {
    batchKey: '7',
    status: 'ready',
    progress: '',
    error: '',
    turns: [],
    attempt: null,
    modelCalls: 0,
    totalModelCalls: options.totalModelCalls ?? 0,
  };
  const workflow: WorkflowHandleLike = {
    state: workflowState,
    batch: null,
    result: {
      picks: list,
      trendReviews: options.trendReviews ?? {},
      message: '',
      directions: [],
    },
    picks: list,
    visiblePicks: visible,
    chosen,
    busy: false,
    inquiring: false,
    decisionTab: options.decisionTab ?? '全部',
    selected,
    inquiries: {},
    inquiryId: '',
    inquiryModelCalls: 0,
    copied: '',
    actionError: '',
    query: '',
    setQuery: record('setQuery'),
    setDecisionTab: record('setDecisionTab'),
    toggle: record('toggle'),
    selectAll: record('selectAll'),
    clearSelection: record('clearSelection'),
    submit: record('submit'),
    compare: record('compare'),
    reanalyze: record('reanalyze'),
    retry: record('retry'),
    cancel: record('cancel'),
    openDetails: record('openDetails'),
    addToPool: record('addToPool'),
    makeReport: record('makeReport'),
    draftInquiry: record('draftInquiry'),
    copy: record('copy'),
  };
  const props: ResultsProps = {
    workflow,
    batch: null,
    poolKeys: new Set<string>(),
    openPool: record('openPool'),
    renderTrend: (pick: AiPick) => '八指标趋势：' + nameOf(pick),
  };
  const html = clean(renderToStaticMarkup(createElement(AiWorkflowResults, props)));
  return { html, cards: cardsOf(html), actions };
}

function cardNamed(cards: readonly RenderedCard[], name: string): RenderedCard {
  const found = cards.find((card: RenderedCard) => card.name === name);
  if (!found) throw new Error('结果中没有渲染 ' + name);
  return found;
}

const REVIEW_BADGE = '已结合历史复核';

const hasBadge = (card: RenderedCard): boolean => card.html.includes(REVIEW_BADGE);

test('销量指标升降序改变真实展示顺序与序号，渲染不触发任何动作', () => {
  const desc = ordered(picks, 'qty', 'desc');
  assert.deepEqual(desc.map(nameOf), ['收纳挂架 B', '收纳挂架 C', '收纳挂架 A']);
  const descRender = renderResults({ list: picks, visible: desc, totalModelCalls: 2 });
  assert.deepEqual(descRender.cards.map((card: RenderedCard) => card.name), desc.map(nameOf));
  assert.deepEqual(descRender.cards.map((card: RenderedCard) => card.sequence), ['01', '02', '03']);
  assert.equal(descRender.html.includes('模型调用 2 次'), true);
  assert.deepEqual(descRender.actions, []);

  const asc = ordered(picks, 'qty', 'asc');
  assert.deepEqual(asc.map(nameOf), ['收纳挂架 A', '收纳挂架 C', '收纳挂架 B']);
  const ascRender = renderResults({ list: picks, visible: asc });
  assert.deepEqual(ascRender.cards.map((card: RenderedCard) => card.name), asc.map(nameOf));
  assert.deepEqual(ascRender.cards.map((card: RenderedCard) => card.sequence), ['01', '02', '03']);
  assert.deepEqual(ascRender.actions, []);
});

test('榜单排名按名次小优先展示，序号随可见顺序重排', () => {
  const ranked = ordered(picks, 'rank', 'asc');
  assert.deepEqual(ranked.map(nameOf), ['收纳挂架 B', '收纳挂架 C', '收纳挂架 A']);
  const output = renderResults({ list: picks, visible: ranked });
  assert.deepEqual(output.cards.map((card: RenderedCard) => card.name), ranked.map(nameOf));
  assert.deepEqual(output.cards.map((card: RenderedCard) => card.sequence), ['01', '02', '03']);
  assert.equal(output.cards[0]?.name, '收纳挂架 B');
});

test('分类切换只改可见集合，全选计数仍用全批入选', () => {
  const followUp = picks.filter((pick: AiPick) => pick.decision === '优先跟进');
  assert.equal(followUp.length, 2);
  const visible = ordered(followUp, 'qty', 'desc');
  assert.deepEqual(visible.map(nameOf), ['收纳挂架 C', '收纳挂架 A']);
  const output = renderResults({
    list: picks,
    visible,
    decisionTab: '优先跟进',
  });
  assert.deepEqual(output.cards.map((card: RenderedCard) => card.name), visible.map(nameOf));
  assert.equal(output.cards.length, 2);
  // 过滤只影响展示：入选总数与已选集合仍是全批 3 款。
  assert.equal(output.html.includes('AI 入选 3 款'), true);
  assert.equal(output.html.includes('已选 3 款'), true);
  assert.equal(output.html.includes('全选'), true);
  assert.deepEqual(output.actions, []);
});

test('历史复核按完整商品ID回填状态，指数与指标保持原值', () => {
  const review: workflowModel.TrendReview = {
    decision: '继续观察',
    reason: '同口径历史区间整体偏低',
    nextStep: '核实内容承接与素材重复度',
    facts: [
      {
        key: 'obs-1',
        id: ID_A,
        scopeKey: 'compass/category/window',
        window: 'realtime',
        date: '2026-12-13',
        kind: 'observation',
        label: '支付金额',
        valueText: '120–200 元',
      },
    ],
  };
  const selection: workflowModel.WorkflowSelection = {
    picks,
    conditions: recommendationModule.defaultConditions(),
    eligible: picks.length,
    message: '',
    directions: [],
    conversation: { question: '本批推荐', resolved: '本批推荐', selected: [], titles: [] },
    trendReviews: { [ID_A]: review },
  };
  const merged = picks.map((pick: AiPick) => workflowModel.pickForFollowup(pick, selection));
  // 复核只承接判断，不改写评分与指标。
  assert.equal(merged[0]?.index.total, fixtureOf(ID_A).total);
  assert.equal(merged[0]?.index, picks[0]?.index);
  assert.equal(recommendationModule.metricValue(merged[0]?.item.row, 'qty', 'realtime')?.lo, 10);
  assert.equal(merged[0]?.decision, '继续观察');
  assert.equal(merged[1]?.decision, fixtureOf(ID_B).decision);

  const output = renderResults({
    list: merged,
    visible: merged,
    trendReviews: { [ID_A]: review },
  });
  const cardA = cardNamed(output.cards, '收纳挂架 A');
  const basis = cardA.html.indexOf('<summary>判断依据</summary>');
  assert.ok(basis >= 0, '判断依据应可展开');
  assert.ok(cardA.html.indexOf(REVIEW_BADGE) > basis, '已结合历史复核应在判断依据内');
  assert.equal(cardA.html.includes('<strong>82</strong>'), true);
  assert.equal(hasBadge(cardNamed(output.cards, '收纳挂架 B')), false);
  assert.equal(hasBadge(cardNamed(output.cards, '收纳挂架 C')), false);
  assert.deepEqual(output.actions, []);
});

test('productKey 复合键不是复核查找键，不能点亮历史复核状态', () => {
  const composite = recommendationModule.productKey(picks[0]?.item.row);
  assert.notEqual(composite, ID_A);
  const output = renderResults({
    list: picks,
    visible: picks,
    trendReviews: {
      [composite]: {
        decision: '优先跟进',
        reason: '同口径历史区间整体偏低',
        nextStep: '核实内容承接与素材重复度',
        facts: [],
      },
    },
  });
  assert.equal(output.cards.length, 3);
  assert.equal(output.cards.some(hasBadge), false);
});

test('渲染只读：不调用模型，也不写选品池或报告', () => {
  const output = renderResults({ list: picks, visible: ordered(picks, 'gmv', 'desc') });
  assert.deepEqual(output.actions, []);
  assert.equal(output.html.includes('生成选品报告'), true);
  assert.equal(output.html.includes('加入选品池'), true);
});

test('AI 窗口空白时不能发送，填写问题后才启用提交', () => {
  const AiWorkflowQuery = loadFile(new URL('AiWorkflowQuery.tsx', WORKBENCH)).default as FC<{
    batch: { ready: boolean; items: unknown[] };
    query: string;
    hasResult: boolean;
    busy: boolean;
    inquiring: boolean;
    pickCount: number;
    onQueryChange: () => void;
    onSubmit: () => void;
    onCompare: () => void;
  }>;
  const render = (query: string, hasResult: boolean) => renderToStaticMarkup(createElement(AiWorkflowQuery, {
    batch: { ready: true, items: [{}] },
    query, hasResult, busy: false, inquiring: false, pickCount: 2,
    onQueryChange: () => {}, onSubmit: () => {}, onCompare: () => {},
  }));
  const submit = (markup: string) => markup.match(/<button type="submit"[^>]*>/)?.[0] ?? '';
  for (const hasResult of [false, true]) {
    assert.match(submit(render('  ', hasResult)), /\bdisabled\b/);
    const filled = submit(render('这批里哪款值得跟进？', hasResult));
    assert.ok(filled);
    assert.doesNotMatch(filled, /\bdisabled\b/);
  }
});
