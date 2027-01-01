import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { buildReport, defaultConditions, productKey, type PoolEntry } from '../../client/src/pages/selection-workbench/recommendation-model.ts';
import { buildServiceReport } from '../../client/src/pages/selection-workbench/service-report/model.ts';
import { serviceReportMarkdown } from '../../client/src/pages/selection-workbench/service-report/markdown.ts';
import {
  POOL_AI_TOPICS, generatePoolReportAnalysis, parsePoolReportAnalysis,
  poolModulesMarkdown, poolReportIdeaProducts, poolReportRules, poolReportTask,
} from '../../client/src/pages/selection-workbench/service-report/pool-report.ts';
import { poolReportEvidenceIndex, poolReportEvidenceLabels, projectPoolReportEvidence } from '../../client/src/pages/selection-workbench/service-report/pool-report-evidence.ts';

const workbench = readFileSync(new URL('../../client/src/pages/selection-workbench/RecommendationWorkspace.tsx', import.meta.url), 'utf8');
const generatedAt = '2026-12-21T04:00:00.000Z';
const conditions = { ...defaultConditions(), min: '0', max: '89', minClicks: '12' };

function fixture() {
  const entries: PoolEntry[] = [
    { id: '12345678901234567890', name: '测试收纳盒 <样品>', included: true },
    { id: '98765432109876543210', name: '测试桌面挂钩', included: true },
    { id: '11111111111111111111', name: '未勾选耳机', included: false },
  ].map(({ id, name, included }) => {
    const row = {
      productId: id, name, category: '家居测试', source: '罗盘测试源', store: '不发送测试店铺',
      recommendationDatasetName: '不发送测试真实批次', recommendationDatasetMode: 'csv',
      compassWindows: { week: { gmv: { lo: 100, hi: 800 }, clicks: { lo: 20, hi: 40 }, window: { label: '近7天', begin: '2026-12-14', end: '2026-12-20', timezone: 'Asia/Shanghai' }, rankProduct: { priceBand: '19-29' } } },
    };
    return { key: productKey(row), item: { row }, conditions, criterion: 'gmv', direction: 'desc', selectedAt: generatedAt, note: '不发送测试私密备注', included };
  });
  const report = buildReport({ generatedAt, conditions, entries, datasetName: '测试批次', datasetMode: 'csv', scopeNote: '仅纳入勾选且未禁入商品' });
  return { entries, report, service: buildServiceReport(report, entries, '') };
}

function candidateResult() {
  return {
    summary: '在不同使用场景下为样品安排验证，并以对照结果调整优先级。'.repeat(6),
    sections: Object.fromEntries(POOL_AI_TOPICS.map(([key, label]) => [key, [1, 2].map((index) => ({
      title: label + '测试路径' + index,
      basis: 'comparison', evidence: ['P1.gmv', 'P2.gmv'],
      hypothesis: '设想把入门款安排在宿舍场景而非传统家庭场景，用于测试真实需求。',
      rationale: '榜单只能看选中样品的支付金额区间，无法确认人群结构，这里只提出使用线索。',
      action: '用同样设备拍两版开箱与使用过程，分别展示桌面与收纳柜两种位置。',
      signal: '继续：新场景较对照改善购买意向且咨询没有规格误解；停止：无改善或误解变多。',
    }))])),
  };
}

test('AI 仅发送勾选商品及窗口事实，不发送备注、店铺或站内 ID', () => {
  const { service } = fixture();
  const task = poolReportTask(service.details);
  assert.equal(service.details.length, 2);
  assert.match(task, /测试收纳盒/);
  assert.match(task, /测试桌面挂钩/);
  assert.match(task, /2026-12-14/);
  assert.match(task, /100.{0,3}800/);
  assert.doesNotMatch(task, /不发送测试|未勾选耳机|12345678901234567890|98765432109876543210/);
  assert.match(task, /继续.*停止/);
  assert.match(task, /点击次数不是访客数/);
  assert.equal(projectPoolReportEvidence(service.details)[0].facts.qty, null);
});

test('六个主题必须有实质内容，并且只引用本次商品', () => {
  const { service } = fixture();
  const result = candidateResult();
  const analysis = parsePoolReportAnalysis(result, service.details);
  assert.equal(Object.values(analysis.sections).flat().length, 12);
  assert.throws(() => parsePoolReportAnalysis({ ...result, sections: { ...result.sections, decision: [] } }, service.details), /全部主题/);
  result.sections.opportunity[0].evidence = ['P3.gmv'];
  assert.throws(() => parsePoolReportAnalysis(result, service.details), /本次快照之外/);
  result.sections.opportunity[0].evidence = ['P1.gmv', 'P2.gmv'];
  result.sections.opportunity[0].action = '再看看';
  assert.throws(() => parsePoolReportAnalysis(result, service.details), /内容不完整/);
});

test('规则保留原筛选口径；双模块下载可重开、可区分缺失 AI 和完整分析', () => {
  const { entries, report, service } = fixture();
  const rules = poolReportRules(report, new Set([entries[1].key]));
  assert.match(rules.items[0].rules.join(' '), /价格带完整落入.*¥0.*¥89/);
  assert.match(rules.items[1].rules.join(' '), /不把原 AI 判断作为规则依据/);
  const analysis = parsePoolReportAnalysis(candidateResult(), service.details);
  const saved = JSON.parse(JSON.stringify({ rules, analysis }));
  const original = serviceReportMarkdown(service, report);
  const combined = poolModulesMarkdown(original, saved, service.details);
  assert.match(combined, /^## 一、基于选品规则的小盘选品分析报告$/m);
  assert.match(combined, /^## 二、基于 AI 分析的小盘选品分析报告$/m);
  assert.match(combined, /反方判断与隐藏风险/);
  assert.match(combined, /如何验证/);
  assert.match(combined, /测试收纳盒 &lt;样品&gt;/);
  assert.doesNotMatch(combined, /未勾选耳机/);
  assert.match(poolReportIdeaProducts(analysis.sections.tests[0], service.details), /P2 测试桌面挂钩/);
  assert.match(poolModulesMarkdown(original, { rules, analysis: null }, service.details), /AI 分析尚未生成/);
});


test('跨窗口比较、虚构价格和缺少退出条件不会通过；原始证据由快照渲染', () => {
  const { service } = fixture();
  const result = candidateResult();
  const [first, second] = service.details;
  const mixed = [first, { ...second, window: 'day' as const, windowLabel: '昨日', begin: second.end }];
  assert.throws(() => parsePoolReportAnalysis(result, mixed), /不可直接比较/);
  const idea = result.sections.opportunity[0];
  idea.action = '先用现有素材进行等量对照，再以9.9元试卖并对比归因口径。';
  assert.throws(() => parsePoolReportAnalysis(result, service.details), /未经核准/);
  idea.action = '在同一时间段测两版相同商品的内容，并记录其中一个变量变化的结果。';
  idea.signal = '如果多放两组素材有更大触达量，就不妨继续看回访表现。';
  assert.throws(() => parsePoolReportAnalysis(result, service.details), /继续和停止/);
  const evidence = poolReportEvidenceIndex(mixed);
  assert.match(poolReportEvidenceLabels(['P1.gmv'], evidence)[0], /P1\.gmv · 支付金额：.*近7天/);
  assert.match(poolReportEvidenceLabels(['P2.qty'], evidence)[0], /P2\.qty · 成交件数：未提供.*昨日/);
});

test('报告重开和下载按快照解释各项，模型提供的角色无效，旧报告保留原值', () => {
  const { report, service } = fixture();
  const result = candidateResult();
  const idea = result.sections.opportunity[0];
  Object.assign(idea, { basis: 'observation', evidence: ['P1.gmv', 'P1.qty'],
    items: [{ reference:'P1.qty', value:'100', role:'observed' }], hypothesis: '因此销量上涨，这是待运营核验的观点。' });
  const analysis = JSON.parse(JSON.stringify(parsePoolReportAnalysis(result, service.details)));
  const modules = { rules: poolReportRules(report, new Set()), analysis };
  const saved = analysis.sections.opportunity[0];
  assert.equal(saved.basis, 'observation');
  assert.equal(saved.items, undefined);
  const exported = () => poolModulesMarkdown('', modules, service.details);
  assert.match(exported(), /P1\.qty.*成交件数：未提供.*仅作缺失背景/);
  assert.match(exported(), /假设：因此销量上涨/);
  delete saved.basis;
  assert.match(exported(), /P1\.qty.*成交件数：未提供.*旧报告未记录引用用途/);
});

test('比较只标记同口径同字段的不同商品，其他组的同字段及标题仍是背景', () => {
  const { service } = fixture();
  const details = [...service.details, { ...service.details[0], category: '其他类目' }];
  const index = poolReportEvidenceIndex(details);
  const codes = ['P1.gmv','P2.gmv','P3.gmv','P1.product','P1.qty'];
  const labels = poolReportEvidenceLabels(codes, index, 'comparison');
  assert.match(labels[0], /同口径比较.*P2\.gmv/);
  assert.match(labels[1], /同口径比较.*P1\.gmv/);
  assert.match(labels[2], /仅作已记录背景/);
  assert.match(labels[3], /仅作已记录背景/);
  assert.match(labels[4], /仅作缺失背景/);
});

test('只修正不合规的实验段落一轮，保留合规内容和原始引用', async () => {
  const { service } = fixture();
  const result = candidateResult();
  const bad = result.sections.opportunity[0];
  const untouched = result.sections.opportunity[1].action;
  const goodAction = bad.action;
  const goodSignal = bad.signal;
  bad.action += ' 试卖价设为9.9元。';
  const requests: string[] = [];
  const fixed = await generatePoolReportAnalysis(service.details, async (task) => {
    requests.push(task);
    if (requests.length === 1) return result;
    assert.match(task, /opportunity\.1/);
    assert.doesNotMatch(task, /opportunity\.2|不发送测试/);
    return { repairs: { 'opportunity.1': { action: goodAction, signal: goodSignal, evidence: ['P999.qty'] } } };
  }, new AbortController().signal);
  assert.equal(requests.length, 2);
  assert.equal(fixed.sections.opportunity[0].action, goodAction);
  assert.equal(fixed.sections.opportunity[1].action, untouched);
  assert.deepEqual(fixed.sections.opportunity[0].evidence, ['P1.gmv', 'P2.gmv']);
  let exhausted = 0;
  const retained = await generatePoolReportAnalysis(service.details, async () => {
    exhausted += 1;
    return exhausted === 1 ? result : { repairs: { 'opportunity.1': { action: bad.action, signal: goodSignal } } };
  }, new AbortController().signal);
  assert.equal(exhausted, 2);
  assert.equal(retained.omitted, 1);
  assert.equal(retained.sections.opportunity[0].action, untouched);
});

test('无效跨窗口引用只剔除该观点，不触发再请求或重写已核验内容', async () => {
  const { service, report } = fixture();
  const result = candidateResult();
  const [firstDetail, secondDetail] = service.details;
  const mixed = [firstDetail, { ...secondDetail, window: 'day' as const, windowLabel: '昨日', begin: secondDetail.end }];
  for (const ideas of Object.values(result.sections)) {
    for (const idea of ideas) { idea.basis = 'observation'; }
  }
  result.sections.opportunity[0].basis = 'comparison';
  let requests = 0;
  const verified = await generatePoolReportAnalysis(mixed, async () => {
    requests += 1;
    return result;
  }, new AbortController().signal);
  assert.equal(requests, 1);
  assert.equal(verified.omitted, 1);
  assert.equal(verified.sections.opportunity.length, 1);
  assert.equal(verified.sections.countercase.length, 2);
  const markdown = poolModulesMarkdown('', { analysis: verified, rules: poolReportRules(report, new Set()) }, mixed);
  assert.match(markdown, /有 1 条观点未通过/);
});

test('报告分析请求取消后即使结果晚到也不接受', async () => {
  const { service } = fixture();
  const controller = new AbortController();
  let calls = 0;
  const analysis = generatePoolReportAnalysis(service.details, async () => {
    calls += 1;
    controller.abort();
    return candidateResult();
  }, controller.signal);
  await assert.rejects(analysis, { name: 'AbortError' });
  await assert.rejects(generatePoolReportAnalysis(service.details, async () => {
    calls += 1;
    return candidateResult();
  }, controller.signal), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('只在小盘确认或主动重试时启动；双击、旧响应和失败不覆盖规则快照', async () => {
  const create = /^  const createReport = \(\) => \{[\s\S]+?^  \};/mu.exec(workbench)?.[0];
  const control = /^(  const stopPoolAnalysis =[\s\S]+?)^  const saveReport =/mu.exec(workbench)?.[1];
  assert.ok(create && control);
  assert.doesNotMatch(create, /startPoolAnalysis|askSelectionModel/);
  assert.match(workbench, /void startPoolAnalysis\(report\);\s*\}\}>确认选品并生成报告/);
  assert.match(workbench, /onRetry=\{\(\) => void startPoolAnalysis\(report\)\}/);
  assert.equal([...workbench.matchAll(/startPoolAnalysis\(report\)/g)].length, 2);
  const { report: raw, service } = fixture();
  const draft = { id: 'confirmed', serviceReport: service, poolModules: { rules: poolReportRules(raw, new Set()), analysis: null } };
  let current: unknown = draft;
  let message = '';
  let running = false;
  let calls = 0;
  let settle: ((value: unknown) => void) | undefined;
  let reject: ((reason: Error) => void) | undefined;
  const context = {
    draft, AbortController, Error, poolAiRequest: { current: null }, askSelectionModel: () => {},
    setPoolAiRunning: (value: boolean) => { running = value; },
    setPoolAiMessage: (value: string) => { message = value; },
    setReport: (next: (value: unknown) => unknown) => { current = next(current); },
    isServiceReport: (value: unknown) => !!value,
    generatePoolReportAnalysis: () => { calls += 1; return new Promise((resolve, fail) => { settle = resolve; reject = fail; }); },
  };
  const callable = vm.runInNewContext(stripTypeScriptTypes(control, { mode: 'strip' }) + '\n({ startPoolAnalysis, stopPoolAnalysis })', context);
  const first = callable.startPoolAnalysis(draft);
  await callable.startPoolAnalysis(draft);
  assert.equal(calls, 1);
  assert.equal(running, true);
  reject?.(new Error('测试失败'));
  await first;
  assert.equal(message, '测试失败');
  assert.equal(current, draft);
  assert.equal(running, false);
  const stopped = callable.startPoolAnalysis(draft);
  callable.stopPoolAnalysis();
  settle?.(parsePoolReportAnalysis(candidateResult(), service.details));
  await stopped;
  assert.equal(current, draft);
  const retry = callable.startPoolAnalysis(draft);
  settle?.(parsePoolReportAnalysis(candidateResult(), service.details));
  await retry;
  assert.equal((current as typeof draft).poolModules.rules, draft.poolModules.rules);
  assert.ok((current as typeof draft).poolModules.analysis);
});
