import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';

import type { Candidate, Conditions, Criterion, Direction, MetricWindow } from '../../client/src/pages/selection-workbench/recommendation-model.ts';
import type { AiPick } from '../../client/src/pages/selection-workbench/ai-selection.ts';
import * as aiSelectionModule from '../../client/src/pages/selection-workbench/ai-selection.ts';
import * as recommendationModule from '../../client/src/pages/selection-workbench/recommendation-model.ts';
import { buildServiceReport } from '../../client/src/pages/selection-workbench/service-report/model.ts';
import { serviceReportMarkdown } from '../../client/src/pages/selection-workbench/service-report/markdown.ts';

const { buildReport, defaultConditions } = recommendationModule;

// AiWorkflowController 是整个 AI 主流程的生命周期边界：无 React、无浏览器 API、
// 无存储与网络。测试按附件合同（productId 为真实字符串 ID）加载真实源码，
// 只替换生产模型依赖，不需要任何交付物打桩。
const WORKBENCH = new URL('../../client/src/pages/selection-workbench/', import.meta.url);

/** 真实业务模块：与测试自身共享同一份实现，避免出现两套 productKey/metricValue。 */
const realModules: Record<string, unknown> = {
  './ai-selection': aiSelectionModule,
  './recommendation-model': recommendationModule,
};

/** 只替换生产模型与网络入口；其余相对模块（ai-workflow-model、engine 等）按真实源码加载。 */
const stubs: Record<string, unknown> = {
  './ai-adapter': {
    askSelectionModel: async (): Promise<Record<string, unknown>> => {
      throw new Error('生产模型不应在合同测试中运行。');
    },
  },
};

const moduleCache = new Map<string, Record<string, unknown>>();

/**
 * 现有 vm/transpile 套路：转成 CommonJS 后按依赖表注入 require，避免把浏览器侧
 * 平台 SDK 拉进 Node。未登记的相对依赖按真实源码递归加载，交付代码本身不打桩。
 */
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

const ID_A = '3844114481789665554';
const ID_B = '3844114481789665555';
const ID_C = '3844114481789665556';
const TEST_QUESTION = '请从本批商品中挑选最值得跟进的商品。';
const BATCH_WINDOW = {
  label: '今日实时',
  begin: '2026-12-14',
  end: '2026-12-14',
  timezone: 'Asia/Shanghai',
};

function candidateOf(id: string, seed: number): Candidate {
  return {
    row: {
      productId: id,
      name: '收纳挂架 ' + seed,
      category: '家装建材',
      source: '抖音电商罗盘',
      sourceKey: '抖音电商罗盘',
      compassWindows: {
        realtime: {
          rank: seed,
          newOnRank: true,
          rankChangeText: '上升2',
          gmv: { lo: 100, hi: 200 },
          qty: { lo: 10, hi: 20 },
          clicks: { lo: 10, hi: 20 },
          videos: { lo: 1, hi: 2 },
          window: BATCH_WINDOW,
          rankProduct: { priceBand: '¥0–¥40' },
        },
      },
    },
  };
}

interface SelectionContext {
  name: string;
  category: string;
  window: MetricWindow;
  businessDate: string;
  scopeKey: string;
}

interface SelectionBatch {
  key: string;
  ready: boolean;
  items: Candidate[];
  context: SelectionContext;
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

interface WorkflowSelection {
  picks: AiPick[];
  conditions: Conditions;
  eligible: number;
  message: string;
  directions: string[];
  conversation: { question: string; resolved: string; selected: string[]; titles: string[] };
  trendReviews: Record<string, TrendReview>;
  historyNotice?: string;
  reviewedIds?: string[];
  historyGapIds?: string[];
}

type AttemptKind = 'reanalyze' | 'followup';

interface WorkflowJob {
  batch: SelectionBatch;
  query: string;
  kind: AttemptKind;
  previous?: unknown;
  signal: AbortSignal;
  progress: (text: string) => void;
  modelCall: () => void;
}

interface WorkflowTurn {
  query: string;
  kind: AttemptKind;
  result: unknown;
}

interface WorkflowState {
  batchKey: string | null;
  status: string;
  progress: string;
  error: string;
  turns: readonly WorkflowTurn[];
  attempt: { kind: AttemptKind; query: string } | null;
  modelCalls: number;
  totalModelCalls: number;
}

interface Controller {
  getSnapshot(): WorkflowState;
  sync(next: SelectionBatch | null): void;
  reanalyze(query: string): Promise<boolean>;
  followup(query: string): Promise<boolean>;
  retry(): Promise<boolean>;
  cancel(): void;
  dispose(): void;
  subscribe(listener: () => void): () => void;
}

interface RunnerDependencies {
  loadHistory?: (
    period: { begin: string; end: string },
    signal: AbortSignal,
    context: SelectionContext,
  ) => Promise<unknown[]>;
  loadTrendEvidence?: (request: TrendRequest) => Promise<TrendFact[]>;
  ask?: (task: string, signal: AbortSignal) => Promise<Record<string, unknown>>;
}

interface Snapshot {
  dataImportRevision: number;
  revision: number;
  sourceReady: boolean;
  data: { mode?: string } | null;
  items: Candidate[];
}

interface AdapterSurface {
  selectionBatchFromSnapshot(snapshot: Snapshot, context: SelectionContext): SelectionBatch | null;
  selectionPeriod(businessDate: string): { begin: string; end: string };
  createSelectionWorkflowRunner(dependencies: RunnerDependencies): (
    job: WorkflowJob,
  ) => Promise<WorkflowSelection>;
  pickForFollowup(pick: AiPick, selection: WorkflowSelection): AiPick;
}

interface AiPoolEntry {
  key: string;
  item: Candidate;
  conditions: Conditions;
  criterion: Criterion;
  direction: Direction;
  selectedAt: string;
  included: boolean;
  note: string;
  aiJudgment: string;
  aiDecision: string;
  aiReason: string;
  aiNextStep: string;
}

interface ActionsSurface {
  entriesForAiPicks(
    picks: AiPick[],
    conditions: Conditions,
    source: { expectedBatchKey: string; currentBatchKey: string; items: Candidate[] },
    metadata: { criterion: Criterion; direction: Direction; selectedAt: string },
  ): AiPoolEntry[];
  appendAiPoolEntries<Entry extends { key: string }>(existing: Entry[], additions: Entry[]): Entry[];
}

const controllerModule = loadWorkbench<{
  AiWorkflowController: new (runner: (job: WorkflowJob) => Promise<unknown>, timeoutMs?: number) => Controller;
}>('ai-workflow-controller.ts');
const adapter = loadWorkbench<AdapterSurface>('ai-workflow-adapter.ts');
const actions = loadWorkbench<ActionsSurface>('ai-workflow-actions.ts');

const realtimeConditions: Conditions = { ...defaultConditions(), window: 'realtime' };

function batchOf(overrides: Partial<SelectionBatch> = {}): SelectionBatch {
  return {
    key: '7',
    ready: true,
    items: [candidateOf(ID_A, 1), candidateOf(ID_B, 2)],
    context: {
      name: '本批',
      category: '家装建材',
      window: 'realtime',
      businessDate: '2026-12-14',
      scopeKey: 'compass/category/window',
    },
    ...overrides,
  };
}

function pickOf(id: string, overrides: Partial<AiPick> = {}): AiPick {
  return {
    item: candidateOf(id, 1),
    window: 'realtime',
    decision: '优先跟进',
    reason: '本批表现值得关注',
    nextStep: '核实内容承接',
    analysis: '已核实的运营判断',
    evidence: ['当前批次依据'],
    index: { total: 80, parts: [] },
    period: '本批',
    perspectives: [],
    ...overrides,
  };
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((innerResolve, innerReject) => {
    resolve = innerResolve;
    reject = innerReject;
  });
  return { promise, resolve, reject };
}

function selectionOf(controller: Controller): WorkflowSelection {
  const turn = controller.getSnapshot().turns.at(-1);
  assert.ok(turn, '本批应已产生一轮 AI 结果。');
  return turn.result as WorkflowSelection;
}

function payloadOf(task: string): Record<string, unknown> {
  const line = task.split('\n').find((entry) => entry.startsWith('{"request":'));
  assert.ok(line, '任务提示应携带 request 载荷。');
  return JSON.parse(line) as Record<string, unknown>;
}

const perspectives = [
  {
    lens: 'demand',
    finding: '挂架的卖点能通过同一处墙面收纳前后的画面对照展示。',
    verify: '拍下原先杂乱与上墙后的取用动作，检查变化是否一眼可见。',
  },
  {
    lens: 'competition',
    finding: '外形相近的挂架可能使用不同固定方式，仅凭标题无法确认同款。',
    verify: '按安装方式与尺寸搜相近链接，对照配件和使用步骤。',
  },
  {
    lens: 'risk',
    finding: '不同墙面对安装和拆除的要求不同，可能影响售后。',
    verify: '在实际目标墙面安装样品，若拆除留痕就收窄适用场景。',
  },
];

function judgmentOf(id: string): Record<string, unknown> {
  return {
    id,
    fit: 'explicit',
    evidence: ['price', 'qty'],
    anchor: '挂架',
    decision: '优先跟进',
    reason: '挂架能直接展示收纳前后的变化。',
    nextStep: '对比安装前后画面，核实挂架适配的墙面。',
    perspectives,
  };
}

interface AskRecorder {
  calls: number;
  tasks: string[];
}

function askStub(
  recorder: AskRecorder,
  plan: Record<string, unknown>,
  picks: Record<string, unknown>,
  review: Record<string, unknown>,
): (task: string) => Promise<Record<string, unknown>> {
  return async (task: string) => {
    recorder.calls += 1;
    recorder.tasks.push(task);
    if (task.startsWith('【今日选品 / 解析】')) return plan;
    if (task.startsWith('【今日选品 / 运营判断】')) return picks;
    return review;
  };
}

// 不设价格/销量门槛：真实适配器若继承页面手工条件，conditions 就会出现阈值。
const selectionPlan = { count: 2 };

function factOf(id: string, key: string): TrendFact {
  return {
    key,
    id,
    date: '2026-12-14',
    scopeKey: 'compass/category/window',
    window: 'realtime',
    kind: 'observation',
    label: '成交档位',
    valueText: '同口径阶段上移',
  };
}

function reviewOf(entries: Array<[string, string]>): Record<string, unknown> {
  return {
    products: entries.map(([id, key]) => ({
      id,
      decision: '继续观察',
      reason: '成交档位存在阶段线索',
      nextStep: '复核次日表现',
      evidenceKeys: [key],
    })),
  };
}

test('只有真实载入版本构造任务：只认 dataImportRevision 与 data，不因采集服务断开阻断', () => {
  const context = batchOf().context;
  const snapshot: Snapshot = {
    dataImportRevision: 7,
    revision: 90,
    sourceReady: false,
    data: { mode: 'import' },
    items: [candidateOf(ID_A, 1), candidateOf(ID_B, 2)],
  };
  const connected = adapter.selectionBatchFromSnapshot(snapshot, context);
  assert.ok(connected, '采集服务断开不等于未载入：已真正 setData 的批次仍可手动分析。');
  assert.equal(connected.key, '7');
  assert.equal(connected.ready, true);
  assert.equal(connected.items.length, 2);

  for (const mode of ['csv', 'demo']) {
    const batch = adapter.selectionBatchFromSnapshot({ ...snapshot, data: { mode } }, context);
    assert.equal(batch?.key, '7');
    assert.equal(batch?.ready, true);
  }

  assert.equal(adapter.selectionBatchFromSnapshot({ ...snapshot, data: null }, context), null);
  assert.equal(adapter.selectionBatchFromSnapshot({ ...snapshot, dataImportRevision: 0 }, context), null);
  assert.equal(adapter.selectionBatchFromSnapshot({ ...snapshot, dataImportRevision: -1 }, context), null);

  // 证据编辑、轮询或归档回写只改 revision，任务键必须仍是真实载入版本。
  const evidenceOnly = adapter.selectionBatchFromSnapshot({ ...snapshot, revision: 91 }, context);
  assert.equal(evidenceOnly?.key, '7');
});

test('载入和空白问题不调用 AI；发送问题后才分析冻结的全批数据', async () => {
  const items = Array.from({ length: 120 }, (_, index) =>
    candidateOf('38441144817896' + String(50000 + index), index + 1),
  );
  const jobs: WorkflowJob[] = [];
  const controller = new controllerModule.AiWorkflowController(async (job: WorkflowJob) => {
    jobs.push(job);
    return { picks: [], trendReviews: {} };
  });
  controller.subscribe(() => {});
  controller.sync(batchOf({ key: '7', ready: false, items }));
  await tick();
  assert.equal(jobs.length, 0, '未真正载入时不得启动。');

  const original = batchOf({ key: '7', items });
  controller.sync(original);
  original.items[0].row.name = '外部改动';
  original.items.length = 1;
  await tick();
  assert.equal(jobs.length, 0, '成功载入不会触发模型。');
  assert.equal(controller.getSnapshot().status, 'idle');
  assert.equal(controller.getSnapshot().totalModelCalls, 0);
  assert.equal(await controller.reanalyze('  '), false);
  assert.equal(await controller.retry(), false, '未发送问题前没有可重试的请求。');
  assert.equal(jobs.length, 0, '空白问题不得触发模型。');

  assert.equal(await controller.reanalyze('  ' + TEST_QUESTION + '  '), true);
  assert.equal(jobs.length, 1, '显式发送后执行一轮。');
  const job = jobs[0];
  assert.equal(job.batch.items.length, 120, '必须是全批商品，不能截取前六款。');
  assert.equal(job.batch.items[0].row.name, '收纳挂架 1');
  assert.ok(Object.isFrozen(job.batch.items), '批次容器必须冻结。');
  assert.ok(Object.isFrozen(job.batch.items[0]), '条目必须冻结。');
  assert.ok(Object.isFrozen(job.batch.items[0].row), '行快照必须冻结。');
  assert.equal(job.query, TEST_QUESTION);
  assert.equal(job.kind, 'reanalyze');

  // 证据编辑、归档回写、八指标切换、手动条件与 StrictMode 双订阅：同批一律不重跑。
  // 用控制器自己的冻结快照再克隆一份，避免与上面已截断的原始数组共享引用。
  const edited = batchOf({ key: '7', items: structuredClone(job.batch.items) });
  edited.items[1].row.customerEvidence = { banConfirmed: false, banBasis: '' };
  controller.sync(edited);
  controller.subscribe(() => {});
  controller.sync(batchOf({ key: '7', items: [], context: { ...edited.context, name: '已归档' } }));
  await tick();
  const state = controller.getSnapshot();
  assert.equal(jobs.length, 1, '同批不得自动重跑。');
  assert.equal(state.turns.length, 1, '同批不得清空已有结果。');
  assert.equal(state.batchKey, '7');
  controller.dispose();
});

test('同一批在采集服务断开后仍复用首轮结果', async () => {
  const context = batchOf().context;
  let calls = 0;
  const controller = new controllerModule.AiWorkflowController(async () => {
    calls += 1;
    return { picks: [], trendReviews: {} };
  });
  const connected = adapter.selectionBatchFromSnapshot(
    {
      dataImportRevision: 7,
      revision: 90,
      sourceReady: true,
      data: { mode: 'import' },
      items: [candidateOf(ID_A, 1)],
    },
    context,
  );
  assert.ok(connected);
  controller.sync(connected);
  assert.equal(await controller.reanalyze(TEST_QUESTION), true);
  // 采集服务断开（sourceReady=false）后仍读的是同一 dataImportRevision。
  const disconnected = adapter.selectionBatchFromSnapshot(
    {
      dataImportRevision: 7,
      revision: 91,
      sourceReady: false,
      data: { mode: 'import' },
      items: [candidateOf(ID_A, 1)],
    },
    context,
  );
  assert.ok(disconnected);
  controller.sync(disconnected);
  await tick();
  assert.equal(calls, 1);
  assert.equal(controller.getSnapshot().batchKey, '7');
  controller.dispose();
});

test('换批中断旧请求并拒收晚到结果，即使底层没有停止', async () => {
  const old = deferred<unknown>();
  const fresh = deferred<unknown>();
  let oldSignal: AbortSignal | undefined;
  const controller = new controllerModule.AiWorkflowController((job: WorkflowJob) => {
    if (job.batch.key === '7') {
      oldSignal = job.signal;
      return old.promise;
    }
    return fresh.promise;
  });
  controller.sync(batchOf({ key: '7' }));
  const oldRun = controller.reanalyze(TEST_QUESTION);
  await tick();
  controller.sync(batchOf({ key: '8' }));
  await tick();
  assert.equal(oldSignal?.aborted, true, '换批必须中断旧请求。');
  old.resolve({ label: '旧' });
  assert.equal(await oldRun, false);
  assert.equal(controller.getSnapshot().status, 'idle');
  assert.equal(controller.getSnapshot().attempt, null, '换批不得自动发问。');
  assert.equal(controller.getSnapshot().turns.length, 0);
  const freshRun = controller.reanalyze(TEST_QUESTION);
  fresh.resolve({ label: '新' });
  assert.equal(await freshRun, true);
  const state = controller.getSnapshot();
  assert.equal(state.batchKey, '8');
  assert.equal((state.turns[0].result as { label: string }).label, '新');
  assert.equal(state.turns.length, 1, '旧批结果不得追加。');
  controller.dispose();
});

test('停止不自动重跑；只有显式重试执行一次且禁止并发', async () => {
  let calls = 0;
  const pending = deferred<unknown>();
  const controller = new controllerModule.AiWorkflowController(async () => {
    calls += 1;
    if (calls === 1) return pending.promise;
    return { done: true };
  });
  controller.sync(batchOf());
  const firstRun = controller.reanalyze(TEST_QUESTION);
  await tick();
  assert.equal(await controller.reanalyze(TEST_QUESTION), false, '运行中禁止并发调用。');
  controller.cancel();
  assert.equal(await firstRun, false);
  controller.sync(batchOf());
  await tick();
  assert.equal(calls, 1, '停止后同批不得自动重启。');
  assert.equal(controller.getSnapshot().status, 'cancelled');
  assert.equal(await controller.retry(), true);
  assert.equal(calls, 2);
  pending.resolve({ done: false });
  await tick();
  assert.equal((controller.getSnapshot().turns[0].result as { done: boolean }).done, true);
  controller.dispose();
});

test('总超时退出卡住的分析，明确报超时且不隐式重试、过期调用不计数', async () => {
  const pending = deferred<unknown>();
  let captured: WorkflowJob | undefined;
  const controller = new controllerModule.AiWorkflowController((job: WorkflowJob) => {
    captured = job;
    job.modelCall();
    return pending.promise;
  }, 15);
  controller.sync(batchOf());
  assert.equal(await controller.reanalyze(TEST_QUESTION), false);
  const state = controller.getSnapshot();
  assert.equal(state.status, 'error');
  assert.match(state.error, /超时/);
  assert.equal(state.turns.length, 0, '超时不得产出结果。');
  captured?.modelCall();
  assert.equal(controller.getSnapshot().modelCalls, 1, '过期调用不得继续累加。');
  assert.equal(controller.getSnapshot().totalModelCalls, 1);
  controller.dispose();
  pending.resolve({});
});

test('追问失败保留旧结果与原问题，重试沿用上一轮；重新分析独立成轮', async () => {
  const jobs: WorkflowJob[] = [];
  let failure = false;
  const controller = new controllerModule.AiWorkflowController(async (job: WorkflowJob) => {
    jobs.push(job);
    if (failure) throw new Error('服务暂时不可用');
    return { conversation: job.query };
  });
  controller.sync(batchOf());
  assert.equal(await controller.reanalyze(TEST_QUESTION), true);
  const first = controller.getSnapshot().turns[0].result;

  failure = true;
  assert.equal(await controller.followup('比较入选商品'), false);
  assert.equal(controller.getSnapshot().turns[0].result, first, '失败必须保留旧结果。');
  assert.equal(jobs[1].previous, first, '追问必须承接同批已核实结果。');
  assert.equal(controller.getSnapshot().status, 'error');
  assert.match(controller.getSnapshot().error, /服务暂时不可用/);

  failure = false;
  assert.equal(await controller.retry(), true);
  assert.equal(jobs[2].query, '比较入选商品', '重试必须沿用原问题。');
  assert.equal(jobs[2].previous, first);
  assert.equal(controller.getSnapshot().turns.length, 2, '成功才追加一轮。');

  assert.equal(await controller.reanalyze('重新分析本批'), true);
  assert.equal(jobs[3].kind, 'reanalyze');
  assert.equal(jobs[3].previous, undefined, '重新分析是独立问题，不承接上一轮。');
  assert.equal(controller.getSnapshot().turns.length, 1, '重新分析替换本轮结果。');
  controller.dispose();
});

test('真实适配器：全批入参、源业务日期七日、不继承手工阈值、调用逐次计数', async () => {
  const recorder: AskRecorder = { calls: 0, tasks: [] };
  const trendRequests: TrendRequest[] = [];
  const runner = adapter.createSelectionWorkflowRunner({
    loadHistory: async () => [],
    loadTrendEvidence: async (request: TrendRequest) => {
      trendRequests.push(request);
      return [factOf(ID_A, 'fact-a'), factOf(ID_B, 'fact-b')];
    },
    ask: askStub(
      recorder,
      selectionPlan,
      { picks: [judgmentOf('P1'), judgmentOf('P2')] },
      reviewOf([
        [ID_A, 'fact-a'],
        [ID_B, 'fact-b'],
      ]),
    ),
  });
  const controller = new controllerModule.AiWorkflowController(runner);
  controller.sync(batchOf());
  await controller.reanalyze(TEST_QUESTION);

  const state = controller.getSnapshot();
  assert.equal(state.status, 'ready', state.error);
  const selection = selectionOf(controller);
  assert.equal(selection.picks.length, 2, '本批两款都应入选。');
  assert.deepEqual(
    selection.picks.map((pick) => pick.item.row.productId).sort(),
    [ID_A, ID_B],
    'AI 结果必须携带真实字符串 row.productId。',
  );

  const intent = payloadOf(recorder.tasks[0]);
  assert.equal(intent.today, '2026-12-14', '必须使用源业务日期。');
  assert.equal((intent.catalog as { count: number }).count, 2, '入参是本批全批商品。');
  assert.equal(selection.conditions.min, '');
  assert.equal(selection.conditions.max, '');
  assert.equal(selection.conditions.window, 'realtime', '窗口来自本批，不是手工条件。');

  assert.equal(trendRequests.length, 1);
  const request = trendRequests[0];
  assert.deepEqual([...request.ids].sort(), [ID_A, ID_B], '历史证据必须查全部入选完整 ID。');
  assert.equal(request.begin, '2026-12-08', '含源业务日期的七个自然日。');
  assert.equal(request.end, '2026-12-14');
  assert.equal(request.scopeKey, 'compass/category/window');
  assert.equal(request.window, 'realtime');
  assert.equal(request.signal.aborted, false);

  // 调用计数按真实模型调用逐次记录，而不是「一轮任务算一次」。
  assert.ok(recorder.calls >= 3, '解析、判断与历史复核各计一次。');
  assert.equal(state.modelCalls, recorder.calls);
  assert.equal(state.totalModelCalls, recorder.calls);

  const enriched = adapter.pickForFollowup(selection.picks[0], selection);
  assert.equal(enriched.decision, '继续观察', '同一复核判断必须用于后续操作。');
  assert.match(enriched.analysis, /历史复核：继续观察/);
  assert.equal(enriched.index.total, selection.picks[0].index.total, '原评分不得被替换。');
  assert.equal(selection.picks[0].decision, '优先跟进', '原始 AI 判断不被改写。');
  assert.equal(enriched.item.row.productId, selection.picks[0].item.row.productId);
  assert.ok(selection.trendReviews[enriched.item.row.productId].facts.length === 1);
  controller.dispose();
});

function gapFactOf(id: string, key: string): TrendFact {
  return {
    key,
    id,
    date: '2026-12-13',
    scopeKey: 'compass/category/window',
    window: 'realtime',
    kind: 'gap',
    label: '成交档位缺采',
    valueText: '缺少采集批次',
  };
}

test('整批无有效同口径观测时零复核调用，保留本批已核实判断与评分', async () => {
  const recorder: AskRecorder = { calls: 0, tasks: [] };
  const runner = adapter.createSelectionWorkflowRunner({
    loadHistory: async () => [],
    loadTrendEvidence: async () => [gapFactOf(ID_A, 'gap-a'), gapFactOf(ID_B, 'gap-b')],
    ask: askStub(recorder, selectionPlan, { picks: [judgmentOf('P1'), judgmentOf('P2')] }, { products: [] }),
  });
  const controller = new controllerModule.AiWorkflowController(runner);
  controller.sync(batchOf());
  await controller.reanalyze(TEST_QUESTION);

  const state = controller.getSnapshot();
  assert.equal(state.status, 'ready', state.error);
  const selection = selectionOf(controller);
  assert.equal(selection.historyNotice, '无有效历史');
  assert.equal(recorder.calls, 2, '只有解析与判断，没有额外复核模型调用。');
  assert.equal(state.modelCalls, 2);
  assert.ok(!recorder.tasks.some((task) => task.includes('复核本批入选商品')));
  assert.deepEqual(selection.trendReviews, {}, '无历史不得改写任何商品判断。');
  assert.equal(selection.picks.length, 2);
  for (const pick of selection.picks) {
    assert.equal(pick.decision, '优先跟进', '本批已核实判断保留。');
    assert.equal(pick.reason, judgmentOf('P1').reason);
    assert.equal(pick.nextStep, judgmentOf('P1').nextStep);
    assert.match(pick.analysis, /挂架能直接展示收纳前后的变化/);
    assert.doesNotMatch(pick.analysis, /历史复核/);
    assert.ok(pick.index.total > 0, '原推荐指数不改写。');
  }
  assert.deepEqual([...(selection.historyGapIds ?? [])].sort(), [ID_A, ID_B]);
  assert.deepEqual(selection.reviewedIds ?? [], []);
  controller.dispose();
});

test('混合覆盖：只有有有效观测的商品应用复核，无历史商品保留原判断且不误失败', async () => {
  const recorder: AskRecorder = { calls: 0, tasks: [] };
  const runner = adapter.createSelectionWorkflowRunner({
    loadHistory: async () => [],
    loadTrendEvidence: async () => [factOf(ID_A, 'fact-a'), gapFactOf(ID_B, 'gap-b')],
    ask: askStub(recorder, selectionPlan, { picks: [judgmentOf('P1'), judgmentOf('P2')] }, {
      products: [
        { id: ID_A, decision: '继续观察', reason: '成交档位存在阶段线索', nextStep: '复核次日表现', evidenceKeys: ['fact-a'] },
        // 无有效历史的商品：模型给出优先跟进也不改写、不使整段复核失败。
        { id: ID_B, decision: '优先跟进', reason: '仅见缺采', nextStep: '先补采再判断', evidenceKeys: ['gap-b'] },
      ],
    }),
  });
  const controller = new controllerModule.AiWorkflowController(runner);
  controller.sync(batchOf());
  await controller.reanalyze(TEST_QUESTION);

  const state = controller.getSnapshot();
  assert.equal(state.status, 'ready', state.error);
  const selection = selectionOf(controller);
  assert.deepEqual([...(selection.reviewedIds ?? [])], [ID_A]);
  assert.deepEqual([...(selection.historyGapIds ?? [])], [ID_B]);
  assert.equal(selection.trendReviews[ID_A].decision, '继续观察', '有观测的商品应用复核。');
  assert.equal(selection.trendReviews[ID_B], undefined, '无历史不得生成复核结论。');

  const reviewed = selection.picks.find((pick) => pick.item.row.productId === ID_A);
  const kept = selection.picks.find((pick) => pick.item.row.productId === ID_B);
  assert.ok(reviewed, '有观测的商品应在结果中。');
  assert.ok(kept, '无历史的商品同样保留。');
  const enriched = adapter.pickForFollowup(reviewed, selection);
  assert.equal(enriched.decision, '继续观察');
  assert.equal(enriched.index.total, reviewed.index.total, '原评分不改写。');
  const untouched = adapter.pickForFollowup(kept, selection);
  assert.equal(untouched.decision, '优先跟进', '无有效历史不得升级或降级原判断。');
  assert.equal(untouched.reason, kept.reason);
  assert.equal(untouched.nextStep, kept.nextStep);
  assert.equal(untouched.analysis, kept.analysis);
  assert.equal(untouched.index.total, kept.index.total);
  assert.match(selection.historyNotice ?? '', /无有效历史/);
  controller.dispose();
});

test('历史读不到时保留本批已核实的推荐与评分，并给出短状态', async () => {
  const recorder: AskRecorder = { calls: 0, tasks: [] };
  const plan = { ...selectionPlan, count: 1 };
  const offline = adapter.createSelectionWorkflowRunner({
    loadHistory: async () => [],
    loadTrendEvidence: async () => {
      throw new Error('历史服务离线');
    },
    ask: askStub(recorder, plan, { picks: [judgmentOf('P1')] }, { products: [] }),
  });
  const controller = new controllerModule.AiWorkflowController(offline);
  controller.sync(batchOf());
  await controller.reanalyze(TEST_QUESTION);
  const state = controller.getSnapshot();
  assert.equal(state.status, 'ready', '历史复核失败不能把整轮判为失败。');
  const selection = selectionOf(controller);
  assert.equal(selection.picks.length, 1, '本批已核实推荐必须保留。');
  assert.ok(selection.picks[0].index.total > 0, '原推荐指数保留。');
  assert.match(selection.historyNotice ?? '', /历史服务离线/);
  assert.deepEqual(selection.trendReviews, {});

  const empty = adapter.createSelectionWorkflowRunner({
    loadHistory: async () => [],
    loadTrendEvidence: async () => [],
    ask: askStub({ calls: 0, tasks: [] }, plan, { picks: [judgmentOf('P1')] }, { products: [] }),
  });
  const second = new controllerModule.AiWorkflowController(empty);
  second.sync(batchOf());
  await second.reanalyze(TEST_QUESTION);
  const emptySelection = selectionOf(second);
  assert.match(emptySelection.historyNotice ?? '', /无有效历史/);
  assert.equal(emptySelection.picks.length, 1, '无历史不得清空本批推荐。');
  controller.dispose();
  second.dispose();
});

test('源业务日期未知时只跳过历史复核：不冒系统日期、不阻断本批推荐', async () => {
  const recorder: AskRecorder = { calls: 0, tasks: [] };
  const evidenceRequests: TrendRequest[] = [];
  const runner = adapter.createSelectionWorkflowRunner({
    loadHistory: async () => [],
    loadTrendEvidence: async (request: TrendRequest) => {
      evidenceRequests.push(request);
      return [];
    },
    ask: askStub(
      recorder,
      selectionPlan,
      { picks: [judgmentOf('P1'), judgmentOf('P2')] },
      reviewOf([]),
    ),
  });
  // 周期换算本身仍严格：空值、非法日期与带时刻一律待核。
  assert.throws(() => adapter.selectionPeriod(''), /日期待核/);
  assert.throws(() => adapter.selectionPeriod('2026-02-30'), /日期待核/);
  assert.throws(() => adapter.selectionPeriod('2026-12-14T00:00:00Z'), /日期待核/);

  const controller = new controllerModule.AiWorkflowController(runner);
  controller.sync(batchOf({ context: { ...batchOf().context, businessDate: '' } }));
  await controller.reanalyze(TEST_QUESTION);
  const state = controller.getSnapshot();
  assert.equal(state.status, 'ready', '源日期未知不得阻断本批推荐。');
  const selection = selectionOf(controller);
  assert.equal(selection.picks.length, 2, '推荐照常产出。');
  assert.match(selection.historyNotice ?? '', /业务日期待核/);
  assert.equal(evidenceRequests.length, 0, '未知源日期不得读取历史证据。');
  assert.equal(state.modelCalls, 2, '只计解析与判断，未追加历史复核调用。');

  // 传给模型的日期必须显式为空，但参考周期来自本批真实源窗口（2026-12-14），不是系统今天。
  const intent = payloadOf(recorder.tasks[0]);
  assert.equal(intent.today, '');
  assert.deepEqual(intent.reference, { begin: '2026-12-14', end: '2026-12-14' });

  const scoped = new controllerModule.AiWorkflowController(runner);
  scoped.sync(batchOf({ context: { ...batchOf().context, scopeKey: '' } }));
  await scoped.reanalyze(TEST_QUESTION);
  const scopeSelection = selectionOf(scoped);
  assert.match(scopeSelection.historyNotice ?? '', /可比口径待核/);
  assert.equal(scopeSelection.picks.length, 2, '口径未知同样不阻断推荐。');
  assert.equal(evidenceRequests.length, 0, '口径未知同样不读历史。');

  // 真正没有源窗口日期的行：参考周期为空，仍可用本批指标继续推荐。
  const undatedItems: Candidate[] = structuredClone(batchOf().items).map((item: Candidate) => {
    delete item.row.compassWindows.realtime.window;
    return item;
  });
  const taskBefore = recorder.tasks.length;
  const undated = new controllerModule.AiWorkflowController(runner);
  undated.sync(
    batchOf({
      key: '8',
      items: undatedItems,
      context: { ...batchOf().context, businessDate: '' },
    }),
  );
  await undated.reanalyze(TEST_QUESTION);
  const undatedTask = recorder.tasks[taskBefore];
  assert.ok(undatedTask, '无源日期时仍应发起一轮分析。');
  const undatedIntent = payloadOf(undatedTask);
  assert.equal(undatedIntent.today, '', '无源日期不得填充系统今天。');
  assert.deepEqual(undatedIntent.reference, { begin: '', end: '' });
  assert.equal(selectionOf(undated).picks.length, 2, '无源日期不阻断推荐。');
  controller.dispose();
  scoped.dispose();
  undated.dispose();
});

test('一次批量入池：去重合并、不丢款、不覆盖人工备注、行快照不可变', () => {
  const picks = [pickOf(ID_A), pickOf(ID_B)];
  const source = {
    expectedBatchKey: '7',
    currentBatchKey: '7',
    items: [candidateOf(ID_A, 1), candidateOf(ID_B, 2), candidateOf(ID_C, 3)],
  };
  const metadata = { criterion: 'gmv' as Criterion, direction: 'desc' as Direction, selectedAt: '2026-12-17T06:00:00Z' };
  const entries = actions.entriesForAiPicks(picks, realtimeConditions, source, metadata);
  assert.equal(entries.length, 2, '批量入池不得丢款。');
  assert.equal(new Set(entries.map((entry) => entry.key)).size, 2);
  assert.equal(entries.every((entry) => entry.included), true);
  assert.equal(entries[0].note, '', 'AI 入池不写入人工备注。');
  assert.equal(entries[0].aiJudgment, picks[0].analysis);
  assert.equal(entries[0].item.row.productId, ID_A, '入池必须使用完整字符串商品ID。');
  assert.equal(entries[1].item.row.productId, ID_B);
  assert.equal(entries[0].aiDecision, picks[0].decision, '复核后的判断随入池一起保存。');
  assert.equal(entries[0].aiReason, picks[0].reason);
  assert.equal(entries[0].aiNextStep, picks[0].nextStep);

  picks[0].item.row.name = '已被外部改动';
  assert.notEqual(entries[0].item.row.name, '已被外部改动', '入池必须使用不可变行快照。');

  const existing = [{ ...entries[0], note: '人工备注' }];
  const merged = actions.appendAiPoolEntries(existing, entries);
  assert.equal(merged.length, 2, '重复款不得重复入池。');
  assert.equal(merged[0].note, '人工备注', '不得覆盖人工备注。');
  assert.equal(actions.appendAiPoolEntries(merged, entries).length, 2, '重复合并不膨胀。');

  const third = actions.entriesForAiPicks(
    [pickOf(ID_C)],
    realtimeConditions,
    { ...source, items: [...source.items] },
    metadata,
  );
  assert.equal(actions.appendAiPoolEntries(merged, third).length, 3, '追加不同款不丢款。');

  assert.throws(
    () => actions.entriesForAiPicks(picks, realtimeConditions, { ...source, currentBatchKey: '8' }, metadata),
    /批次/,
  );
  assert.throws(
    () =>
      actions.entriesForAiPicks(
        picks,
        realtimeConditions,
        {
          ...source,
          items: source.items.map((item) =>
            item.row.productId === ID_A
              ? { ...item, customerEvidence: { banConfirmed: true, banBasis: '明确禁售' } }
              : item,
          ),
        },
        metadata,
      ),
    /禁选/,
  );
  assert.throws(
    () => actions.entriesForAiPicks([pickOf(ID_A, { window: 'week' })], realtimeConditions, source, metadata),
    /无法核对/,
  );
  // 没有完整字符串ID的行不得入池，即使本轮商品键能对上。
  const idlessRow = { name: '货号缺失', source: '抖音电商罗盘', sourceKey: '抖音电商罗盘' };
  assert.throws(
    () =>
      actions.entriesForAiPicks(
        [pickOf(ID_A, { item: { row: idlessRow } })],
        realtimeConditions,
        { ...source, items: [{ row: { ...idlessRow } }] },
        metadata,
      ),
    /商品ID/,
  );
});

test('报告直接使用 AI 勾选快照：真实调用 buildReport/buildServiceReport/serviceReportMarkdown', () => {
  const source = {
    expectedBatchKey: '7',
    currentBatchKey: '7',
    items: [candidateOf(ID_A, 1), candidateOf(ID_B, 2), candidateOf(ID_C, 3)],
  };
  const metadata = { criterion: 'gmv' as Criterion, direction: 'desc' as Direction, selectedAt: '2026-12-17T06:00:00Z' };
  const entries = actions.entriesForAiPicks(
    [pickOf(ID_A, { analysis: '已核实的运营判断：优先跟进' }), pickOf(ID_B, { analysis: '已核实的运营判断：继续观察' })],
    realtimeConditions,
    source,
    metadata,
  );
  const report = buildReport({
    generatedAt: '2026-12-17T06:00:00Z',
    conditions: realtimeConditions,
    entries,
    datasetName: '采集批次甲',
    datasetMode: 'import',
  });
  assert.deepEqual(report.products.map((product) => product.productId), [ID_A, ID_B]);
  assert.equal(report.products.length, 2, '未勾选款不得进入报告。');
  assert.ok(report.products[0].reasons.some((reason) => reason.includes('已核实的运营判断：优先跟进')));

  const service = buildServiceReport(report, entries, '挂架');
  const markdown = serviceReportMarkdown(service, report);
  assert.equal(service.header.selectedCount, 2);
  assert.deepEqual(service.details.map((detail) => detail.productId), [ID_A, ID_B]);
  for (const id of [ID_A, ID_B]) assert.ok(markdown.includes(id));
  assert.ok(!markdown.includes(ID_C), '报告不得混入未勾选款。');
  assert.match(markdown, /市场规模与趋势/);
  assert.match(markdown, /数据与口径限制/);
  assert.equal(entries[0].note, '');
});
