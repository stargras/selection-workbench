import test from 'node:test';
import assert from 'node:assert/strict';
import { businessDate, dateOnly, observationsFromCsv, queryPeriod, referencePeriod, summarizeHistory, observations } from '../../client/src/pages/selection-workbench/ai-history.ts';
import { recommendWithAI } from '../../client/src/pages/selection-workbench/ai-selection.ts';
import { inquiryFor } from '../../client/src/pages/selection-workbench/ai-judgment.ts';
import { defaultConditions } from '../../client/src/pages/selection-workbench/recommendation-model.ts';
const base = { ...defaultConditions(), window: 'day' as const };
const sig = () => new AbortController().signal;
const row = (id: string, title: string, cat: string, day: string, gmv: number, clicks = 10, rank = 1) => ({ row: { productId: id, source: '罗盘', name: title, category: cat, compassWindows: { day: { rank, gmv: { lo: gmv, hi: gmv + 10 }, clicks, qty: 5, window: { begin: day, end: day, timezone: 'Asia/Shanghai' }, rankProduct: { priceBand: '10–29' } } } } });
const a = row('1', '驯鹿礼品袋', '节庆', '2026-12-09', 500, 5), b = row('2', '麋鹿礼品袋', '节庆', '2026-12-09', 100, 200, 2);
const giftViews = [
  { lens: 'demand', finding: '礼袋能把散装礼物整理成可直接递送的成品，适合桌面开箱演示。', verify: '用同一份礼物对照装袋前后，观察图案和大小是否清楚。' },
  { lens: 'pricing', finding: '单只和多只包装的用途不同，单看最低价容易选错送礼规格。', verify: '对齐挂车主推尺寸与每包只数，再问对应拿货价和运费。' },
  { lens: 'risk', finding: '装入较重礼盒时提手与袋底的承重会影响交付体验。', verify: '按目标礼盒实际装袋试提，若袋口变形则换规格复核。' },
];
const judgment = { fit: 'supported', decision: '优先跟进', reason: '带驯鹿图案的包装更直接呼应送礼场景。', nextStep: '核实礼袋是否可容纳目标礼盒。', evidence: ['peer_gmv', 'peer_clicks'], anchor: '礼品袋', perspectives: giftViews };
const parse = (task: string) => JSON.parse(task.split('\n').find(l => l.startsWith('{"request":'))!);
test('open seasonal research works without loaded products and narrower follow-ups use previous picks', async () => {
  const direction = await recommendWithAI('圣诞节有什么方向', [], base, async () => ({ mode: 'direction', directions: ['驯鹿图案的礼袋适合节日礼物包装。'] }), sig());
  assert.match(direction.directions[0], /驯鹿/);
  const calls: string[] = [];
  const first = await recommendWithAI('有节日属性强的商品吗', [a, b], base, async (t) => {
    calls.push(t);
    return t.startsWith('【今日选品 / 解析】') ? { mode: 'products', resolved: '优先圣诞送礼', count: 1 } : { picks: [{ id: 'P1', ...judgment }] };
  }, sig());
  assert.match(first.picks[0].analysis, /区间更高/);
  assert.match(first.picks[0].analysis, /区间更低/);
  const follow = await recommendWithAI('这些里面只看30元以内', [a, b], base, async (t) => {
    if (t.startsWith('【今日选品 / 解析】')) {
      assert.equal(parse(t).previous.resolved, '优先圣诞送礼');
      return { mode: 'products', resolved: '圣诞送礼且30元内', focus: 'previous', bounds: [{ field: 'price', max: 30 }] };
    }
    assert.equal(parse(t).candidates.length, 1);
    return { picks: [{ ...judgment, id: 'P1', evidence: ['price'] }] };
  }, sig(), undefined, { previous: first.conversation });
  assert.equal(follow.picks.length, 1);
  assert.equal(follow.picks[0].item, a);
  assert.doesNotMatch(calls[1], /PRIVATE_/);
});
test('history CSV retains different periods for the same ID, skips undated rows, and deduplicates repeat imports', () => {
  const csv = '商品ID,产品名称,产品所属类目,统计窗口,统计开始时间,统计结束时间,短视频支付金额,短视频成交件数\n1,礼袋,礼品,昨日,2025-12-01,2025-12-01,10–20,2\n1,礼袋,礼品,昨日,2025-12-02,2025-12-02,20–30,4\n2,彩灯,灯饰,昨日,,,80,12';
  const records = observationsFromCsv(csv, '历史.csv');
  assert.equal(records.length, 2);
  const out = summarizeHistory([...records, ...records], { begin: '2025-12-01', end: '2025-12-02' }, 'gmv', 'week');
  assert.equal(out.groups[0].complete, true);
  assert.deepEqual(out.groups[0].categories[0], { category: '礼品', lo: 30, hi: 50, count: 1, missing: 0, days: 2 });
  assert.throws(() => observationsFromCsv('产品名称,产品所属类目\n收纳袋,家居', '缺日期.csv'), /统计/);
});
test('overlapping weekly and daily snapshots never sum together and incomplete coverage never implies a winner', () => {
  const daily = observations([a.row, b.row]);
  const week = { ...daily[0], key: 'weekly', window: 'week' as const, begin: '2026-12-03', end: '2026-12-09', gmv: { lo: 1000, hi: 1500 } };
  const out = summarizeHistory([...daily, week], { begin: week.begin, end: week.end }, 'gmv', 'week');
  assert.equal(out.groups[0].categories[0].lo, 1000);
  const partial = summarizeHistory(daily, { begin: '2026-12-08', end: '2026-12-09' }, 'gmv', 'week');
  assert.equal(partial.groups[0].complete, false);
  assert.deepEqual(partial.leading, []);
});
test('same-period routing finds archive without a current batch; mixed history and products select only matching categories', async () => {
  const old = observations([row('11', '礼袋', '节庆', '2025-12-09', 500).row, row('12', '浴巾', '家纺', '2025-12-09', 10).row]);
  const planned = { mode: 'history', history: { when: 'sameLastYear', metric: 'gmv' } };
  const answer = await recommendWithAI('去年同期哪类卖得好', [], base, async () => planned, sig(), undefined, { today: '2026-12-10', loadHistory: async (p) => { assert.deepEqual(p, { begin: '2025-12-09', end: '2025-12-09' }); return old; } });
  assert.match(answer.message, /节庆/);
  assert.match(answer.message, /支付金额/);
  const missing = await recommendWithAI('去年同期', [], base, async () => planned, sig(), undefined, { today: '2026-12-10', loadHistory: async () => [] });
  assert.equal(missing.picks.length, 0);
  assert.match(missing.message, /导入/);
  const combo = await recommendWithAI('去年领先类目，今年本批有什么', [a, row('3', '浴巾', '家纺', '2026-12-09', 800)], base, async (t) => {
    if (t.startsWith('【今日选品 / 解析】'))
      return { ...planned, mode: 'historyProducts' };
    assert.deepEqual(parse(t).candidates.map((r: any) => r.category), ['节庆']);
    return { picks: [{ ...judgment, evidence: ['gmv'], id: 'P1' }] };
  }, sig(), undefined, { loadHistory: async () => old });
  assert.equal(combo.picks[0].item, a);
});
test('each SKU retains its full operator analysis and customer inquiry is explicitly separate', async () => {
  const out = await recommendWithAI('比较两款', [a, b], base, async (t) => t.startsWith('【今日选品 / 解析】') ? {} : {
    picks: [
      { id: 'P1', ...judgment }, { id: 'P2', ...judgment, decision: '继续观察', reason: '点击更集中但同批支付表现较弱。', nextStep: '核对后续同口径支付区间。' }
    ]
  }, sig());
  assert.equal(out.picks.length, 2);
  assert.notEqual(out.picks[0].reason, out.picks[1].reason);
  assert.ok(out.picks.every(p => p.perspectives.length === 3 && p.analysis.includes('单只和多只包装')));
  const inquiry = await inquiryFor(out.picks[0], async (task) => { assert.match(task, /独立询价/); return { inquiry: '请提供这款礼袋的尺寸和对应规格报价。' }; }, sig());
  assert.match(inquiry, /报价/);
  assert.doesNotMatch(out.picks[0].analysis, /提供.*报价/);
});
test('supplier inquiry replaces internal sales analytics with a question about item specifications', async () => {
  const chosen = await recommendWithAI('挑一款礼袋', [a], base, async t => t.startsWith('【今日选品 / 解析】') ? {} :
    { picks: [{ ...judgment, evidence: ['price'], id: 'P1', nextStep: '核实流量来源及转化路径。' }] }, sig());
  let calls = 0;
  const inquiry = await inquiryFor(chosen.picks[0], async task => {
    assert.doesNotMatch(task, /核实流量来源及转化路径/);
    return { inquiry: ++calls === 1 ? '请提供该款的流量来源。' : '这款驯鹿礼袋有哪些尺寸，对应报价是多少？' };
  }, sig());
  assert.equal(calls, 2);
  assert.match(inquiry, /礼袋.*尺寸/);
});
test('operator prose expands verified short IDs and rejects an unknown peer ID', async () => {
  const run = (ref:string) => recommendWithAI('比较两款', [a,b], base, async task => task.startsWith('【今日选品 / 解析】') ? {count:1} :
    {picks:[{...judgment, id:'P1', reason:'P1支付金额区间高于'+ref+'。'}]}, sig());
  assert.match((await run('P2')).picks[0].reason, /本款支付金额区间高于「麋鹿礼品袋」/);
  await assert.rejects(run('P45'), /同类商品名称/);
});
test('real date validation and leap-year alignment, no recording cutoff inferred from today', () => {
  assert.equal(dateOnly('2025-02-29'), '');
  assert.match(businessDate(), /^\d{4}-\d\d-\d\d$/);
  assert.deepEqual(queryPeriod({ when: 'sameLastYear', metric: 'qty' }, { begin: '2024-02-29', end: '2024-03-01' }), { begin: '2023-02-28', end: '2023-03-01' });
  assert.deepEqual(referencePeriod([a], 'day', '2026-12-30'), { begin: '2026-12-09', end: '2026-12-09' });
});
test('category-only questions and repeat-after-import use the historical channel and the original dates', async () => {
  const archive = observations([row('11', '礼品包装样本', '礼品包装', '2025-12-09', 500).row]);
  let productCalls = 0;
  const mistakenPlan = async (task: string) => {
    if (!task.startsWith('【今日选品 / 解析】')) productCalls++;
    return { mode: 'historyProducts', history: { when: 'current', metric: 'qty' } };
  };
  const empty = await recommendWithAI('请统计去年同期各类目的短视频支付金额', [a], base, mistakenPlan, sig());
  assert.deepEqual(empty.history?.period, { begin: '2025-12-09', end: '2025-12-09' });
  assert.equal(empty.history?.metric, 'gmv');
  const again = await recommendWithAI('已补入数据，按刚才的日期和指标再比较一次。', [a], base, async () => ({ mode: 'products' }), sig(), undefined,
    { previous: empty.conversation, loadHistory: async () => archive });
  assert.match(again.message, /礼品包装/);
  assert.equal(again.history?.metric, 'gmv');
  assert.deepEqual(again.picks, []);
  const byVolume = await recommendWithAI('换成件数呢', [a], base, mistakenPlan, sig(), undefined,
    { previous: again.conversation, loadHistory: async () => archive });
  assert.equal(byVolume.history?.metric, 'qty');
  assert.deepEqual(byVolume.history?.period, empty.history?.period);
  assert.equal(productCalls, 0);
});
test('the user budget can accompany an eligible item but cannot become a profit or invented number', async () => {
  const select = (reason: string) => recommendWithAI('礼品袋只看30元以内', [a], base,
    async task => task.startsWith('【今日选品 / 解析】')
      ? { bounds: [{ field: 'price', max: '30' }], count: '1' }
      : { picks: [{ id: 'P1', ...judgment, evidence: ['price'], reason }] }, sig());
  assert.equal((await select('这款礼袋满足30元预算，可装小件礼物。')).picks.length, 1);
  await assert.rejects(select('这款礼袋的利润有30元。'), /正文只能/);
  await assert.rejects(select('该礼袋适用99元预算。'), /正文只能/);
});
test('recognizable pairs need no product IDs and alternative titles do not become simultaneous hard requirements', async () => {
  const one = row('A', '高压水枪多档套装', '清洁', '2026-12-09', 700);
  const two = row('B', '高压水枪便携套装', '清洁', '2026-12-09', 250);
  const catalog = [a, one, two];
  for (const [query, intent] of [
    ['比较两款高压水枪，先跟进哪款？', { mode: 'clarify', clarify: '请提供两款的具体商品编号。' }],
    ['高压水枪多档套装和高压水枪便携套装分别好在哪里？', { mode: 'products', must: [one.row.name, two.row.name] }]
  ] as const) {
    const out = await recommendWithAI(query, catalog, base, async task => {
      if (task.startsWith('【今日选品 / 解析】')) {
        assert.deepEqual(parse(task).catalog.titles.slice(0,2), [one.row.name, two.row.name]);
        return intent;
      }
      const {candidates} = parse(task);
      assert.deepEqual(candidates.map((p:any)=>p.title), [one.row.name, two.row.name]);
      return {picks:candidates.map((p:any)=>({...judgment,id:p.id,anchor:'套装'}))};
    }, sig());
    assert.equal(out.picks.length,2);
    assert.deepEqual(out.directions,[]);
  }
  const constrained = await recommendWithAI('比较高压水枪多档套装和高压水枪便携套装，只看便携', catalog, base, async task => {
    if (task.startsWith('【今日选品 / 解析】')) return { must:[one.row.name, two.row.name, '便携'] };
    assert.deepEqual(parse(task).candidates.map((p:any)=>p.title), [two.row.name]);
    return {picks:[]};
  }, sig());
  assert.equal(constrained.eligible,1);
});
test('unmeasured conversion and comparisons between touching sales bands lead to specific correction requests', async () => {
  const correct = '支付金额区间更高，可先核实驯鹿礼袋的适配规格。';
  for (const [reason, hint] of [['成交转化表现突出。', '不能判定转化'], ['成交件数也更优。', '区间重叠']]) {
    let attempts = 0;
    const answer = await recommendWithAI('从同类里挑一款', [a, b], base, async task => {
      if (task.startsWith('【今日选品 / 解析】')) return { count: 1 };
      if (++attempts > 1) assert.ok(task.includes(hint));
      return { picks: [{ id: 'P1', ...judgment, reason: attempts === 1 ? reason : correct }] };
    }, sig());
    assert.equal(answer.picks[0].reason, correct);
  }
});
test('extra valid citations, alternate key serialization and title-only judgments survive validation', async () => {
  for (const input of [['price','rank','gmv','clicks','peer_gmv','peer_clicks'], 'price,rank', [{key:'price'}], []]) {
    const out = await recommendWithAI('推荐一款礼袋', [a,b], base, async task => task.startsWith('【今日选品 / 解析】') ? {count:1} :
      {picks:[{id:'P1', ...judgment, evidence:input}]}, sig());
    assert.equal(out.picks.length,1);
    assert.equal(out.picks[0].evidence.length, Array.isArray(input) ? input.length : 2);
  }
});
test('one repeatedly unsupported product does not hide the independently verified item', async () => {
  const out = await recommendWithAI('比较两款包装', [a,b], base, async task => task.startsWith('【今日选品 / 解析】') ? {} :
    {picks:[{...judgment,id:'P1'},{...judgment,id:'P2', evidence:['commission']}]}, sig());
  assert.deepEqual(out.picks.map(p=>p.item),[a]);
  assert.match(out.message,/已核实 1 款/);
});
