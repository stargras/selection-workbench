import test from 'node:test';
import assert from 'node:assert/strict';
import { recommendWithAI, type AskSelectionModel } from '../../client/src/pages/selection-workbench/ai-selection.ts';
import { buildReport, defaultConditions, productKey, type Candidate } from '../../client/src/pages/selection-workbench/recommendation-model.ts';
import { buildServiceReport } from '../../client/src/pages/selection-workbench/service-report/model.ts';
import { serviceReportCsv, serviceReportMarkdown } from '../../client/src/pages/selection-workbench/service-report/markdown.ts';

const base = { ...defaultConditions(), window: 'realtime' as const };
const input = '找一款适合演示收纳的商品，价格带不超过 100 元。';
function sample(id: number, hi = 40, lo = 0): Candidate {
  return { row: { productId: String(id), source: '罗盘', name: '收纳挂架 ' + id, category: '家装建材',
    store: 'PRIVATE_SHOP', url: 'https://invalid.test/PRIVATE_URL', storeId: 'PRIVATE_ID',
    compassWindows: { realtime: { rank: id, newOnRank: true, rankChangeText: '上升2', qty: { lo: 10, hi: 20 },
      window: { label: '今日实时', begin: '2026-12-09', end: '2026-12-09' },
      rankProduct: { priceBand: '¥' + lo + '–¥' + hi } } } },
    customerEvidence: { customer: 'PRIVATE_CUSTOMER' }, quoteSummary: { note: 'PRIVATE_QUOTE' }, review: { note: 'PRIVATE_NOTE' } };
}
const plan = { bounds: [{ field: 'price', min: 0, max: 100 }], count: 1 };
const rackViews = [
  { lens:'demand', finding:'挂架的卖点能通过同一处墙面收纳前后的画面对照展示。', verify:'拍下原先杂乱与上墙后的取用动作，检查变化是否一眼可见。' },
  { lens:'competition', finding:'外形相近的挂架可能使用不同固定方式，仅凭标题无法确认同款。', verify:'按安装方式与尺寸搜相近链接，对照配件和使用步骤。' },
  { lens:'risk', finding:'不同墙面对安装和拆除的要求不同，可能影响售后。', verify:'在实际目标墙面安装样品，若拆除留痕就收窄适用场景。' },
];
const choice = { id: 'P1', fit: 'explicit', evidence: ['price', 'qty'], anchor: '挂架', decision:'优先跟进', reason:'挂架能直接展示收纳前后的变化。', nextStep:'对比安装前后画面，核实挂架适配的墙面。', perspectives: rackViews };
const signal = () => new AbortController().signal;
const runner = (intent: Record<string, unknown>, final: Record<string, unknown> = { picks: [choice] }): AskSelectionModel =>
  async task => task.startsWith('【今日选品 / 解析】') ? intent : final;
const payload = (task: string) => JSON.parse(task.split('\n').find(line => line.startsWith('{"request":'))!);
const adjacent = { ...choice, fit: 'use', overlap: '挂架也能把零散工具集中收纳到墙面上。', gap: '标题没有说明是否能像洞洞板一样重新排列挂钩。' };

test('real-batch recommendation intersects hard limits and only discloses observed product fields', async () => {
  const good = sample(1, 100), excluded = sample(3);
  excluded.customerEvidence = { banConfirmed: true, banBasis: 'PRIVATE_BASIS' };
  const invocations: string[] = [];
  const result = await recommendWithAI(input, [good, sample(2, 101), excluded, good], base, async task => {
    invocations.push(task); return runner(plan)(task, signal());
  }, signal());
  assert.equal(result.eligible, 1);
  assert.equal(result.picks[0].item, good);
  assert.deepEqual(payload(invocations[1]).candidates.map((p: any) => p.title), [good.row.name]);
  assert.doesNotMatch(invocations.join(''), /PRIVATE_|https:\/\//);
  assert.match(result.picks[0].analysis, /2026-12-09/);
  assert.match(result.picks[0].analysis, /0–100 元/);
  assert.doesNotMatch(result.picks[0].analysis, /拿货价和快递费|建议关注/);
});

test('semantic preferences keep low volume products and ordinal ties while hard exclusions intersect', async () => {
  const a = sample(1), no = sample(2), flagship = sample(3), other = sample(4);
  no.row.compassWindows.realtime.newOnRank = false; flagship.flagship = true; other.row.category = '厨房';
  const p = { ...plan, categories: ['家装建材'], must: ['收纳'], omit: ['玻璃'], newOnly: true, risingOnly: true, excludeFlagship: true };
  const result = await recommendWithAI(input, [a, no, flagship, other], base, runner(p), signal());
  assert.equal(result.eligible, 1);
  const over = await recommendWithAI(input, [a], { ...base, min: '45' }, runner(p), signal());
  assert.equal(over.picks.length, 0);
});

test('bounds use complete intervals, strict comparisons and exact AOV when explicitly requested', async () => {
  const product = sample(1, 100);
  for (const bound of [{ field: 'price', max: 100, maxExclusive: true }, { field: 'aov', max: 100 }, { field: 'qty', min: 11 }]) {
    const result = await recommendWithAI(input, [product], base, runner({ ...plan, bounds: [bound] }), signal());
    assert.equal(result.eligible, 0);
  }
});

test('unavailable windows, unknown categories and unverified requirements return actionable feedback', async () => {
  for (const [delta, pattern] of [[{ window: 'month' }, /近30天/], [{ categories: ['美妆'] }, /类目/],
    [{ clarify: '需要先补充真实报价。' }, /真实报价/]] as const) {
    const answer=await recommendWithAI('categories' in delta ? '仅限美妆类目' : input,[sample(1)],base,runner({...plan,...delta}),signal());
    assert.match(answer.message,pattern); assert.equal(answer.picks.length,0);
  }
  await assert.rejects(recommendWithAI(input,[sample(1)],base,runner({...plan,count:-1}),signal()),/无法与本批商品核对/);
});

test('untrusted ids, invented facts, unsupported numbers and cross-product angles never become a recommendation', async () => {
  for (const picks of [[{ ...choice, id: 'P300' }], [choice, choice], [{ ...choice, evidence: ['commission'] }],
    [{ ...choice, anchor: '全网爆品' }], [{ ...choice, reason: '利润达80%。' }], [{ ...choice, evidence: ['__proto__'] }]]) {
    await assert.rejects(recommendWithAI(input, [sample(1)], base, runner({ ...plan, count: 2 }, { picks }), signal()), /无法与本批商品核对/);
  }
});

test('a malformed model response can be corrected once; both direct and adjacent searches can return empty', async () => {
  let attempts = 0;
  const none = await recommendWithAI(input, [sample(1)], base, async task => {
    if (task.startsWith('【今日选品 / 解析】')) return plan;
    attempts++;
    return attempts === 1 ? { picks: [{ ...choice, id: 'OTHER' }] } : { picks: [] };
  }, signal());
  assert.equal(attempts, 3);
  assert.deepEqual(none.picks, []);
  assert.match(none.message, /没有找到/);
});

test('a one-line rationale is repaired into distinct, actionable perspectives on the same product', async () => {
  let tries = 0;
  const out = await recommendWithAI(input, [sample(1)], base, async task => {
    if (task.startsWith('【今日选品 / 解析】')) return plan;
    if (++tries === 1) return {picks:[{...choice, perspectives:[]}]};
    assert.match(task, /至少三个不同的选品视角/);
    return {picks:[choice]};
  }, signal());
  assert.equal(tries, 2);
  assert.deepEqual(out.picks[0].perspectives, rackViews);
  assert.ok(out.picks[0].analysis.includes(rackViews[1].verify));
});

test('repeated dimensions, empty verification and fabricated economics or metrics cannot become operator advice', async () => {
  for (const perspectives of [
    [rackViews[0], rackViews[0], rackViews[0]],
    [rackViews[0], rackViews[1], {...rackViews[2], verify:rackViews[1].verify}],
    [rackViews[0], rackViews[1], {...rackViews[2], verify:'复核'}],
    [rackViews[0], rackViews[1], {...rackViews[2], finding:'这款收纳挂架的利润率为20%，值得继续投放。'}],
    [rackViews[0], rackViews[1], {...rackViews[2], finding:'本款确认累计卖了99999件，具备市场基础。'}],
  ]) {
    await assert.rejects(recommendWithAI(input,[sample(1)],base,runner(plan,{picks:[{...choice,perspectives}]}),signal()), /无法与本批商品核对/);
  }
});

test('explicit source fields are accepted and invented cutoffs are removed from an otherwise useful experiment', async () => {
  const perspectives = rackViews.map((v,i) => i===0 ? {...v,verify:'对比近期同类挂架的实拍安装过程，若播放差异超过30%则判定胜出。'} : v);
  const normalized = await recommendWithAI(input,[sample(1)],base,runner(plan,{picks:[{...choice,evidence:['title','category','price'],perspectives}]}),signal());
  assert.ok(normalized.picks[0].evidence.some(s=>s.includes('商品类目')));
  assert.equal(normalized.picks[0].perspectives[0].verify,'对比近期同类挂架的实拍安装过程。');
  assert.doesNotMatch(normalized.picks[0].analysis,/30%|判定胜出/);
});
test('an unsupported extra perspective is dropped while the same product retains three grounded perspectives', async () => {
  const views = [...rackViews, {lens:'pricing', finding:'该款承诺的利润率为40%，值得投流。', verify:'核对报价和运费（若有）。'}];
  const out = await recommendWithAI(input,[sample(1)],base,runner(plan,{picks:[{...choice,perspectives:views}]}),signal());
  assert.equal(out.picks[0].perspectives.length,3);
  assert.doesNotMatch(out.picks[0].analysis,/40%|承诺的利润/);
});

test('all 200 candidates take part, including the last source row; no partial result after cancellation', async () => {
  const all = Array.from({ length: 200 }, (_, i) => sample(i + 1)), compared: string[] = [];
  const result = await recommendWithAI(input, all, base, async task => {
    if (task.startsWith('【今日选品 / 解析】')) return plan;
    const rows = payload(task).candidates, id = rows.at(-1).id;
    if (task.startsWith('【今日选品 / 比较候选】')) { compared.push(...rows.map((r: any) => r.id)); return { picks: [{ id }] }; }
    return { picks: [{ ...choice, id }] };
  }, signal());
  assert.equal(new Set(compared).size, 200);
  assert.equal(result.picks[0].item, all.at(-1));
  const controller = new AbortController();
  await assert.rejects(recommendWithAI(input, all, base, async () => { controller.abort(); return plan; }, controller.signal), { name: 'AbortError' });
});

test('Operator judgment survives a selected pool snapshot, report and export apart from human notes', async () => {
  const item = sample(2);
  const { picks } = await recommendWithAI(input, [item], base, runner(plan), signal());
  const entries = [{ key: productKey(item.row), item, aiJudgment: picks[0].analysis, conditions: base,
    criterion: 'qty' as const, direction: 'desc' as const, selectedAt: '2026-12-09T05:00:00Z', included: true, note: '' }];
  const report = buildReport({ generatedAt: entries[0].selectedAt, entries, conditions: base, datasetMode: 'csv', datasetName: '本批' });
  const service = buildServiceReport(report, entries, '');
  assert.equal(service.details[0].aiJudgment, picks[0].analysis);
  assert.match(picks[0].analysis, /需求与素材[\s\S]*收纳前后[\s\S]*同款竞争[\s\S]*评价与履约[\s\S]*优先验证/);
  assert.equal(service.details[0].note, '');
  assert.match(serviceReportCsv(service), /运营选品判断/);
  assert.match(serviceReportMarkdown(service, report), /运营选品判断/);
});

test('large requests generate operator judgments in batches and never repeat a product', async () => {
  const products = Array.from({length: 20}, (_, i) => sample(i + 1));
  const result = await recommendWithAI('把符合的都推荐给我', products, base, async task => {
    if (task.startsWith('【今日选品 / 解析】')) return {...plan, count: 'all'};
    const {candidates, limit} = payload(task);
    assert.ok(limit <= 4);
    return { picks: candidates.slice(0, limit).map((product: any) => ({ ...choice, id: product.id })) };
  }, signal());
  assert.equal(new Set(result.picks.map(pick => pick.item)).size, 20);
});

test('index uses the fit for this question and distinct verified evidence groups, and orders cards and follow-ups together', async () => {
  const products = [sample(1), sample(2)];
  for (const p of products) p.row.statsEnd = '2026-12-09 12:00';
  Object.assign(products[1].row, {qty24h:{lo:22,hi:30}, previous24h:{lo:9,hi:20}});
  products[1].row.compassWindows.realtime.qty = {lo:22,hi:30};
  const strong = { ...choice, id: 'P2', evidence: ['price', 'qty', 'peer_qty', 'rank', 'rank'], score: 9000 };
  const tentative = { ...choice, fit: 'supported', decision: '暂缓', evidence: ['title'], score: 999 };
  const reply = { picks: [tentative, strong] };
  const select = (question: string) => recommendWithAI(question, products, base, async task => {
    if (task.startsWith('【今日选品 / 解析】')) return { count: 2 };
    assert.match(task, /^【今日选品 \/ 运营判断】/);
    return reply;
  }, signal());
  const result = await select('哪些收纳挂架值得先跟进？');
  assert.deepEqual(result.picks.map(p => p.index.total), [100, 73]);
  assert.deepEqual(result.conversation.selected, [productKey(products[1].row), productKey(products[0].row)]);
  for (const pick of result.picks) {
    assert.equal(pick.index.total, pick.index.parts.reduce((sum, row) => sum + row.points, 0));
    assert.equal(pick.alternative, undefined);
    assert.match(pick.analysis, /直接推荐 · 推荐指数/);
  }
  assert.deepEqual((await select('保持原顺序列出这批挂架')).picks.map(p => p.index.total), [73, 100]);
});

test('no direct matches searches the whole batch for up to three lower-scored, traceable alternatives', async () => {
  const products = Array.from({ length: 80 }, (_, i) => sample(i + 1));
  const inspected = new Set<string>();
  const result = await recommendWithAI('想找可以收纳工具的可重排洞洞板', products, base, async task => {
    if (task.startsWith('【今日选品 / 解析】')) return { count: 6 };
    const { candidates, limit } = payload(task);
    if (task.startsWith('【今日选品 / 比较候选】')) return { picks: [] };
    if (task.startsWith('【今日选品 / 比较相近候选】')) {
      candidates.forEach((c: {id:string}) => inspected.add(c.id));
      return { picks: [{ id: candidates.at(-1).id }] };
    }
    assert.match(task, /^【今日选品 \/ 相近备选】/);
    assert.equal(limit, 3);
    return { picks: candidates.map((c: {id:string}, i: number) => ({ ...adjacent, id: c.id,
      fit: ['scene', 'audience', 'use'][i], evidence: ['qty','peer_qty','rank','price'], score: 100 })) };
  }, signal());
  assert.equal(inspected.size, products.length);
  assert.deepEqual(result.picks.map(p => p.index.total), [44, 38, 30]);
  assert.equal(result.picks[0].item, products.at(-1));
  assert.equal(result.picks[0].decision, '继续观察');
  assert.equal(new Set(result.conversation.selected).size, 3);
  assert.match(result.message, /3 款相近备选/);
  assert.match(result.picks[0].analysis, /相近备选 · 推荐指数 44\/100[\s\S]*相近之处[\s\S]*需求差距/);
});

test('a second desired feature only raises an alternative when independently anchored in the question, title, and explanation', async () => {
  const product = sample(1);
  product.row.name = '免打孔工具挂架';
  const question = '想找免打孔洞洞板来整理工具';
  const run = async (extraFeature: {need:string; seen:string}) => {
    const result = await recommendWithAI(question, [product], base, async task => {
      if (task.startsWith('【今日选品 / 解析】')) return {};
      if (task.startsWith('【今日选品 / 运营判断】')) return { picks:[] };
      return { picks:[{...adjacent, overlap:'挂架可以整理工具，免打孔也保留了所需的安装方式。', extraFeature}] };
    }, signal());
    return result.picks[0].index;
  };
  const extra = await run({need:'免打孔', seen:'免打孔'});
  assert.match(extra.parts[0].detail, /另有需求特征可对照（免打孔）/);
  for (const invalid of [{need:'防锈',seen:'免打孔'}, {need:'免打孔',seen:'不留痕'}, {need:'整理工具',seen:'挂架'}]) {
    const basic = await run(invalid);
    assert.equal(extra.total - basic.total, 9);
  }
  assert.ok(extra.total < 60);
});

test('an unavailable preferred category can yield an alternative without widening budget, manual category, exclusions, or follow-up scope', async () => {
  const good = sample(1, 100), expensive = sample(2, 101), fragile = sample(3), otherCategory = sample(4), banned = sample(5), outside = sample(6), flagship = sample(7);
  fragile.row.name = '玻璃挂架'; otherCategory.row.category = '办公'; flagship.flagship = true;
  banned.customerEvidence = { banConfirmed: true, banBasis: '已核实禁推' };
  const previousRows = [good, expensive, fragile, otherCategory, banned, flagship];
  const answer = await recommendWithAI('这些里想找洞洞板，100 元以内，排除玻璃和旗舰店', [...previousRows, outside], { ...base, category:'家装建材' }, async task => {
    if (task.startsWith('【今日选品 / 解析】')) return { ...plan, preferredCategories:['工具收纳'], omit:['玻璃'], excludeFlagship:true, focus:'previous' };
    assert.match(task, /^【今日选品 \/ 相近备选】/);
    assert.deepEqual(payload(task).candidates.map((c: {title:string}) => c.title), [good.row.name]);
    return { picks: [adjacent] };
  }, signal(), undefined, { previous:{question:'推荐收纳用品', resolved:'收纳用品', titles:[], selected:previousRows.map(c => productKey(c.row))} });
  assert.equal(answer.picks[0].item, good);
  assert.equal(answer.conditions.category, '家装建材');
  assert.equal(answer.conditions.max, '100');
});

test('mandatory terms and categories, no-alternative requests, and an empty catalog never yield substitute products', async () => {
  for (const fields of [{ must:['洞洞板'] }, { categories:['金属工具板'] }, { alternatives:false }, {}]) {
    const products = Object.keys(fields).length ? [sample(1)] : [];
    const result = await recommendWithAI('必须是洞洞板，类目只看金属工具板', products, base, async task => {
      if (task.startsWith('【今日选品 / 解析】')) return fields;
      assert.match(task, /^【今日选品 \/ 运营判断】/);
      return { picks: [] };
    }, signal());
    assert.deepEqual(result.picks, []);
    assert.ok(result.message);
  }
});

test('a desired shape misparsed as mandatory can still yield nearby items while quoted requirements and prohibitions stay binding', async () => {
  const good = sample(1, 18), glass = sample(2, 18), over = sample(3, 21);
  glass.row.name = '玻璃收纳挂架';
  const question = '想找金属翻盖工具盒来整理工具，20 元以内，排除玻璃';
  const parser = {categories:['工具盒'], must:['金属','翻盖'], omit:['玻璃'], bounds:[{field:'price',max:20}]};
  const select = (q: string) => recommendWithAI(q, [good, glass, over], base, async task => {
    if (task.startsWith('【今日选品 / 解析】')) return {...parser, resolved:'必须是金属翻盖工具盒'};
    assert.match(task, /^【今日选品 \/ 相近备选】/);
    assert.doesNotMatch(payload(task).request, /必须是金属翻盖工具盒/);
    assert.deepEqual(payload(task).candidates.map((p:{title:string}) => p.title), [good.row.name]);
    return {picks:[{...adjacent,overlap:'包含 anchor 原词「挂架」，同样能集中收纳工具。'}]};
  }, signal());
  const open = await select(question);
  assert.equal(open.picks[0].item, good);
  assert.equal(open.conditions.category, '');
  assert.doesNotMatch(open.picks[0].analysis, /anchor/);
  const locked = await select(question + '，材质必须是金属');
  assert.deepEqual(locked.picks, []);
  assert.deepEqual(locked.directions, []);
});

test('verified cards from the first response survive when the retry only repairs a different card', async () => {
  const products = [sample(1), sample(2)];
  let rounds = 0;
  const result = await recommendWithAI('找工具收纳挂架', products, base, async task => {
    if (task.startsWith('【今日选品 / 解析】')) return {count:2};
    return ++rounds === 1 ? {picks:[{...choice, id:'P2', perspectives:[]}, choice]} : {picks:[{...choice,id:'P2'}]};
  }, signal());
  assert.equal(rounds, 2);
  assert.deepEqual(new Set(result.picks.map(p=>p.item)), new Set(products));
});

test('unsupported alternative explanations, exact-fit labels and unknown candidates cannot acquire a score', async () => {
  for (const invalid of [{ gap:'' }, { overlap:'这款商品也是家居用品' }, { gap:adjacent.overlap }, { gap:'该商品已售出9999件' }, { fit:'explicit' }, { id:'P77' }]) {
    const run = recommendWithAI('找可以自由摆挂工具的洞洞板', [sample(1)], base, async task => {
      if (task.startsWith('【今日选品 / 解析】')) return { count:1 };
      return task.startsWith('【今日选品 / 运营判断】') ? { picks:[] } : { picks:[{...adjacent,...invalid}] };
    }, signal());
    await assert.rejects(run, /无法与本批商品核对/);
  }
});

test('a service error or cancellation while searching alternatives stays an error', async () => {
  for (const abort of [false, true]) {
    const controller = new AbortController();
    const run = recommendWithAI('找用于整理工具的洞洞板', [sample(1)], base, async task => {
      if (task.startsWith('【今日选品 / 解析】')) return {};
      if (task.startsWith('【今日选品 / 运营判断】')) return { picks:[] };
      if (!abort) throw new Error('服务连接失败');
      controller.abort();
      return { picks:[adjacent] };
    }, controller.signal);
    await assert.rejects(run, abort ? {name:'AbortError'} : /服务连接失败/);
  }
});

test('rolling sales evidence requires adjacent 24h fields and a cutoff; overlapping ranges and reviews remain qualified', async () => {
  const item = sample(1);
  Object.assign(item.row, {statsEnd: '2026-12-09 12:00', qty24h: {lo: 20, hi: 40}, previous24h: {lo: 10, hi: 30}, positiveRateRaw: '96%'});
  const final = {picks: [{...choice, evidence: ['rolling','rating']}]};
  const {picks} = await recommendWithAI(input, [item], base, runner(plan, final), signal());
  assert.match(picks[0].analysis, /区间重叠/);
  assert.match(picks[0].analysis, /96%.*样本量待核/);
  item.row.statsEnd = '';
  await assert.rejects(recommendWithAI(input, [item], base, runner(plan, final), signal()), /无法与本批商品核对/);
});
