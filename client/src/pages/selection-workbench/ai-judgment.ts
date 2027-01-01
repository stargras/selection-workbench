import { formatMetric, metricValue, type Candidate, type MetricWindow } from './recommendation-model.ts';
import { getRankProductDisplay } from './rank-product.ts';
export type Product = {
  id: string;
  title: string;
  category: string;
  period: string;
  facts: Record<string, string>;
  checks: string[];
};
export type Option = {
  item: Candidate;
  product: Product;
  peerSales?: Partial<Record<'gmv' | 'qty', 'higher' | 'lower' | 'overlap'>>;
};
export type Decision = '优先跟进' | '继续观察' | '暂缓';
export const lensLabels = {
  demand: '需求与素材',
  momentum: '起量与新品',
  competition: '同款竞争',
  pricing: '规格与报价',
  risk: '评价与履约',
} as const;
type Lens = keyof typeof lensLabels;
export type Perspective = { lens: Lens; finding: string; verify: string };
const matchBasis = {
  explicit: { points: 70, label: '商品特征或榜单指标直接符合需求' },
  supported: { points: 60, label: '商品用途支持本次需求' },
  use: { points: 24, label: '能替代所需用途' },
  audience: { points: 18, label: '面向相同的具体人群' },
  scene: { points: 10, label: '适用于相同的具体场景' },
} as const;
type MatchBasis = keyof typeof matchBasis;
type RecommendationIndex = {
  total: number;
  parts: { label: string; points: number; max: number; detail: string }[];
};
export type AiPick = {
  item: Candidate;
  index: RecommendationIndex;
  alternative?: { overlap: string; gap: string };
  analysis: string;
  reason: string;
  nextStep: string;
  decision: Decision;
  perspectives: Perspective[];
  evidence: string[];
  period: string;
  window: MetricWindow;
};
export const invalidAnswer = (hint = '') => new Error('AI 返回的内容无法与本批商品核对。' + hint);
function grams(value: string) {
  const text = value.toLowerCase().replace(/[\d\s\p{P}\p{S}]/gu, '');
  const set = new Set<string>();
  for (let i = 1; i < text.length; i++)
    set.add(text.slice(i - 1, i + 1));
  return set;
}
function similarity(a: Set<string>, b: Set<string>) {
  let shared = 0;
  for (const gram of a)
    if (b.has(gram))
      shared++;
  return 2 * shared / Math.max(1, a.size + b.size);
}
export function attachPeerEvidence(options: Option[], window: MetricWindow) {
  const names = options.map(o => grams(o.product.title));
  const groups = options.map(({ item, product }) => {
    const p = item.row.compassWindows?.[window]?.window;
    if (!p?.begin || !p.end || !product.category)
      return '';
    return JSON.stringify([item.row.sourceKey || item.row.source || '', product.category, p.begin, p.end, p.timezone || '',
    window === 'realtime' ? item.row.statsEnd || '' : '']);
  });
  for (let i = 0; i < options.length; i++) {
    if (!groups[i])
      continue;
    let peer = -1, best = -1;
    for (let j = 0; j < options.length; j++) {
      if (i === j || groups[j] !== groups[i])
        continue;
      const score = similarity(names[i], names[j]);
      if (score > best) {
        best = score;
        peer = j;
      }
    }
    if (peer < 0)
      continue;
    const current = options[i], other = options[peer];
    const display = getRankProductDisplay(other.item.row, window);
    const peerLabel = '同类参照「' + other.product.title + '」' + (display.rank ? '（榜单第' + display.rank + '名）' : '');
    for (const [key, label] of [['gmv', '支付金额'], ['clicks', '点击'], ['qty', '成交件数']] as const) {
      const first = metricValue(current.item.row, key, window), second = metricValue(other.item.row, key, window);
      if (!first || !second)
        continue;
      const comparison = first.lo > second.hi ? 'higher' : first.hi < second.lo ? 'lower' : 'overlap';
      const direction = { higher: '本款区间更高', lower: '本款区间更低', overlap: '区间重叠或相同' }[comparison];
      if (key !== 'clicks') (current.peerSales ??= {})[key] = comparison;
      current.product.facts['peer_' + key] = label + '：本款 ' + formatMetric(first) + '，' + peerLabel + ' ' + formatMetric(second) + '，' + direction;
    }
  }
}
const concerning = /稳赚|保赚|必爆|必赚|已获资质|已确认新品|已通过认证|保证.{0,5}(销量|盈利|爆单)|(?:利润|销量|成交)已翻倍|(?:您|贵司).{0,14}(报价|拿货|快递费)|https?:\/\//;
function text(value: unknown, max: number) {
  if (typeof value !== 'string' || value.trim().length < 2 || value.trim().length > max || concerning.test(value))
    throw invalidAnswer('请用简短的运营判断和具体的复核动作，避开承诺与询价。');
  return value.trim();
}
export function numbers(value: string): number[] {
  const normalized = value.normalize('NFKC').replace(/(\d)[,，](?=\d{3}(?:\D|$))/g, '$1')
    .replace(/(\d+(?:\.\d+)?)\s*([–—~～至-])\s*[¥￥]?(\d+(?:\.\d+)?)\s*([万千])/g, '$1$4$2$3$4');
  return [...normalized.matchAll(/(\d+(?:\.\d+)?)\s*([万千]?)/g)].map(m =>
    Number(m[1]) * (m[2] === '万' ? 10000 : m[2] === '千' ? 1000 : 1));
}
function checkClaims(prose: string, product: Product) {
  for (const part of prose.split(/[，,；;。！？!?\n]/)) {
    if (/(?:毛利率|利润率|盈亏ROI|盈亏\s*ROI|佣金率)\s*(?:已达|达到|为|约为|是|=)\s*\d|已确认(?:盈利|新品|资质齐全)|(?:保证|必然)(?:盈利|起量|热卖)/i.test(part))
      throw invalidAnswer('缺少核实过的报价、成本或资质，不能给出已确认的利润、新品或资质结论。');
    if (/能否|是否|不代表|不能|无法|尚[不待]|未必|未证实|可能|待核|需.{0,6}(查|核|验证|确认)|有待/.test(part)) continue;
    if (/(?:转化(?:率|效率|能力|表现)?|成交效率).{0,8}(?:更[好高强低差弱优]|很[好高差低]|优于|高于|低于|突出|强劲|优秀|较[强弱高低好差]|偏[低高弱强]|强于|弱于|不佳)|(?:高|低|强|弱)转化/.test(part))
      throw invalidAnswer('缺少可比订单数和点击口径，不能判定转化优劣。可用支付金额和点击各自的实际差异。');
    for (const [key, label] of [['peer_qty', /销量|成交件数|售出件数/], ['peer_gmv', /支付额|成交额|支付金额/], ['peer_clicks', /点击/]] as const) {
      if (product.facts[key]?.endsWith('区间重叠或相同') && label.test(part) &&
          /更[高低好差优强弱多大少]|优于|领先于|高于|低于|超[过出]|胜过|落后于/.test(part))
        throw invalidAnswer('同类的' + product.facts[key].split('：')[0] + '区间重叠，不能给出确定的高低顺序。');
    }
  }
}
function mentionsBudget(part: string) {
  return /预算|限价|价格上限|价格下限|元[以之]?[内上下]|元[及以]下/.test(part) && !/成交额|支付|利润|点击|佣金|转化率/.test(part);
}
function cleanPlan(value: string, allowed: Set<number>, budgets: number[]) {
  const cleaned = value.replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1')
    .replace(/(?:最近|过去|近)\s*\d+\s*(?:个自然日|天|日)(?:内)?/g, '近期')
    .replace(/(?:后续|未来|连续)\s*\d+\s*(?:个自然日|天|日)(?:内)?/g, '连续可比时段')
    .replace(/(?:今日|当天)\s*24\s*(?:点|时)后/g, '本统计日结束后')
    .replace(/(?:TOP|前)\s*\d+\s*(?:个|款|条)?(?=商品|链接|视频)/gi, '靠前的')
    .replace(/\d+\s*件(?:[、和至–—-]+\s*\d+\s*件)+(?:两|多|各|几个)?个?(?:起订量|起订档位|起订档)/g, '不同起订量')
    .replace(/([^\s（(，,。;；])(?=如果|一旦|若(?!有[）)]))/g, '$1，');
  const parts = cleaned.split(/[，,；;。！？!?\n]/).map(s => s.trim()).filter(Boolean);
  const kept: string[] = [];
  for (const part of parts) {
    const ns = numbers(part);
    const budget = mentionsBudget(part) && ns.length > 0 && ns.every(n => budgets.includes(n));
    const inventedGate = ns.length > 0 && /超过|高[于出]|低于|不足|以下|以上|达到|大于|少于|小于|大过|起码|至少|不超过|不高于|连续|[%％]|永远/.test(part);
    if (!budget && (inventedGate || ns.some(n => !allowed.has(n)))) continue;
    if (/^(?:则|就|否则)/.test(part) && !kept.length) continue;
    kept.push(part);
  }
  const plan = kept.join('，');
  return plan.replace(/[\s\p{P}]/gu, '').length >= 8 ? plan + '。' : '';
}
function readPerspectives(input: unknown, showNames: (s: string) => string): Perspective[] {
  const values = Array.isArray(input) ? input : [];
  const perspectives: Perspective[] = [];
  const used = new Set<string>();
  for (const row of values) {
    if (!row || typeof row !== 'object') continue;
    const lens = (Object.keys(lensLabels) as Lens[]).find(k => k === row.lens || lensLabels[k] === row.lens);
    if (!lens || perspectives.some(view => view.lens === lens)) continue;
    const finding = showNames(text(row.finding, 260)), verify = showNames(text(row.verify, 190));
    const words = [finding, verify].map(s => s.replace(/[\s\p{P}]/gu, ''));
    if (words.some(s => s.length < 8 || used.has(s)) || words[0] === words[1]) continue;
    words.forEach(s => used.add(s));
    perspectives.push({ lens, finding, verify });
  }
  if (perspectives.length < 3)
    throw invalidAnswer('每款请写至少三个不同的选品视角，每项都要给出具体观察 finding 和能影响取舍的验证办法 verify。');
  return perspectives;
}
function recommendationIndex(option: Option, basis: MatchBasis, decision: Decision, anchor: string, extraFeature: string): RecommendationIndex {
  const facts = option.product.facts;
  const peers = Object.values(option.peerSales ?? {});
  const evidence: { label: string; points: number }[] = [];
  if (facts.gmv || facts.qty || facts.rolling || facts.trend) evidence.push({label: '有成交记录', points: 6});
  if (facts.rank || facts.clicks || facts.videos) evidence.push({label: '有排名或流量记录', points: 3});
  if (facts.price || facts.aov) evidence.push({label: '有价格记录', points: 3});
  if (facts.rolling || facts.trend) evidence.push({label: '有连续时段的成交记录', points: 4});
  if (peers.length) {
    if (peers.every(value => value === 'higher')) evidence.push({label: '成交区间高于同类参照', points: 4});
    else if (peers.every(value => value === 'lower')) evidence.push({label: '成交区间低于同类参照', points: 1});
    else evidence.push({label: '同类成交区间重叠或指标方向不一', points: 2});
  }
  const fit = matchBasis[basis];
  const parts = [
    { label: '需求匹配', points: fit.points + (extraFeature ? 9 : 0), max: 70,
      detail: fit.label + (anchor ? '（' + anchor + '）' : '') + (extraFeature ? '，另有需求特征可对照（' + extraFeature + '）' : '') },
    { label: '数据依据', points: evidence.reduce((sum, group) => sum + group.points, 0), max: 20,
      detail: evidence.map(group => group.label + ' +' + group.points).join('、') || '仅有定性线索' },
    { label: '跟进优先级', points: { 优先跟进: 10, 继续观察: 6, 暂缓: 0 }[decision], max: 10, detail: decision },
  ];
  return { total: parts.reduce((sum, part) => sum + part.points, 0), parts };
}
export function readJudgment(pick: Record<string, unknown>, option: Option, window: MetricWindow, userPriceBounds: number[] = [], names: ReadonlyMap<string,string> = new Map(), alternativeGoal?: string): AiPick {
  const { product, item } = option;
  const showNames = (value: string) => value.replace(/\bP\d+\b/g, ref => {
    if (ref === product.id) return '本款';
    const name = names.get(ref);
    if (name && Object.values(product.facts).some(f => f.includes('同类参照「' + name + '」'))) return '「' + name + '」';
    throw invalidAnswer('正文请使用本款及可核对的同类商品名称。');
  });
  const reason = showNames(text(pick.reason, 320)), proposedStep = showNames(text(pick.nextStep, 200));
  const proposedViews = readPerspectives(pick.perspectives, showNames);
  const proposedDecision = pick.decision as Decision;
  if (!['优先跟进', '继续观察', '暂缓'].includes(proposedDecision))
    throw invalidAnswer('decision 须选优先跟进、继续观察或暂缓。');
  const similar = alternativeGoal !== undefined;
  const decision = similar && proposedDecision === '优先跟进' ? '继续观察' : proposedDecision;
  const basis = pick.fit as MatchBasis;
  if (!(similar ? ['use', 'audience', 'scene'] : ['explicit', 'supported']).includes(basis))
    throw invalidAnswer(similar ? '相近备选的 fit 应为 use、audience 或 scene。' : '直接推荐的 fit 应为 explicit 或 supported。');
  const citations: Record<string,string> = { ...product.facts, title: '商品标题 ' + product.title, period: product.period };
  if (product.category) citations.category = '商品类目 ' + product.category;
  const known = Object.entries(citations);
  const source = pick.evidence ?? [];
  const labels = typeof source === 'string' ? (known.some(([,v]) => v === source) ? [source] : source.split(/[,，、;；\s]+/).filter(Boolean)) : source;
  if (!Array.isArray(labels) || labels.length > 64)
    throw invalidAnswer('请在 evidence 中列出本款引用的指标键。');
  const keys = new Set<string>();
  for (const entry of labels) {
    const label = typeof entry === 'object' && entry ? entry.key : entry;
    const key = known.find(([k,v]) => k === label || v === label)?.[0];
    if (!key) throw invalidAnswer('evidence 只能引用本款 facts 中存在的键。');
    keys.add(key);
  }
  const notes = proposedViews.map(v => v.finding);
  if (!keys.size) {
    for (const [key, pattern] of [['price', /价格带|售价/], ['gmv', /支付金额|成交额/], ['clicks', /点击/],
      ['qty', /成交件数|销量/], ['rank', /榜单|排名/], ['change', /名次|排名/]] as const) {
      if (pattern.test(reason) && product.facts[key]) keys.add(key);
      if (pattern.test(reason) && /同类|相比|相较|参照|更高|更低/.test(reason) && product.facts['peer_' + key]) keys.add('peer_' + key);
    }
  }
  const numericFields = { price: /价格带|售价|起售价|单价/, aov: /客单价/, gmv: /支付金额|成交额|GMV/i,
    clicks: /点击/, qty: /件数|销量/, videos: /视频数/, rank: /排名|榜单第/, change: /上升|上涨|名次/, rating: /好评率/ };
  for (const sentence of notes) {
    const values = numbers(sentence);
    if (!values.length) continue;
    for (const [field, words] of Object.entries(numericFields)) {
      if (!words.test(sentence)) continue;
      for (const key of [field, 'peer_' + field]) {
        if (product.facts[key] && numbers(product.facts[key]).some(n => values.includes(n))) keys.add(key);
      }
    }
  }
  const evidence = [...keys].map(k => citations[k]);
  const anchor = typeof pick.anchor === 'string' ? pick.anchor.trim() : '';
  if (anchor && !product.title.includes(anchor))
    throw invalidAnswer('anchor 必须逐字摘自本款标题，可留空并引用已核对的指标。');
  if (!anchor && !evidence.length)
    throw invalidAnswer('请引用至少一项可核实的指标或标题原词。');
  const allowed = new Set(numbers([product.title, product.period, ...evidence].join(' ')));
  function validateProse(value: string) {
    checkClaims(value, product);
    for (const part of value.split(/(?<!\d)[，,]|[；;。！？!?\n]/)) {
      const userBudget = mentionsBudget(part);
      if (numbers(part).some(n => !allowed.has(n) && !(userBudget && userPriceBounds.includes(n))))
        throw invalidAnswer('正文只能使用已引用证据里的数字，或用户明确的价格限制。可改用定性说明。');
    }
  }
  validateProse(reason);
  let alternative: AiPick['alternative'];
  let extraFeature = '';
  if (similar) {
    const overlap = showNames(text(pick.overlap, 160)).replace(/(?:包含|引用|基于)?\s*anchor\s*(?:中的|的)?\s*(?:标题)?(?:原词|字段)?[：:]?\s*/gi, '').trim();
    const gap = showNames(text(pick.gap, 160));
    const grounded = [...grams(anchor)].some(word => !/^(?:商品|产品|本款|同款|通用|新品|普通|款式|热销|家用|价格)$/.test(word) && overlap.includes(word));
    if (anchor.length < 2 || !grounded || [overlap, gap].some(line => line.replace(/[\s\p{P}]/gu, '').length < 6) || overlap === gap)
      throw invalidAnswer('相近备选的 overlap 需包含本款标题原词 anchor 并解释共同用途、人群或场景；gap 需另外点明哪项需求未满足或未证实。');
    validateProse(overlap);
    validateProse(gap);
    alternative = { overlap, gap };
    const extra = pick.extraFeature;
    if (basis === 'use' && extra && typeof extra === 'object' && 'need' in extra && 'seen' in extra) {
      const { need, seen } = extra;
      if (typeof need === 'string' && need.trim().length >= 2 && alternativeGoal.includes(need) &&
          typeof seen === 'string' && seen.trim().length >= 2 && product.title.includes(seen) && overlap.includes(seen) &&
          !anchor.includes(seen) && !seen.includes(anchor) && !/价格|预算|元以内|元以下|排除/.test(need))
        extraFeature = seen;
    }
  }
  const perspectives: Perspective[] = [];
  let issue: Error | undefined;
  for (const view of proposedViews) {
    const verify = cleanPlan(view.verify, allowed, userPriceBounds);
    if (!verify) continue;
    try { validateProse(view.finding); validateProse(verify); }
    catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith(invalidAnswer().message)) throw error;
      issue = error;
      continue;
    }
    perspectives.push({...view, verify});
  }
  if (perspectives.length < 3) throw issue ?? invalidAnswer('请给出三个可核验的选品视角，用同规格对照或实际可见的差异表达取舍，去掉自设的数字门槛。');
  const nextStep = cleanPlan(proposedStep, allowed, userPriceBounds) || perspectives[0].verify;
  validateProse(nextStep);
  const index = recommendationIndex(option, basis, decision, anchor, extraFeature);
  const analysis = [(alternative ? '相近备选' : '直接推荐') + ' · 推荐指数 ' + index.total + '/100',
    index.parts.map(part => part.label + ' ' + part.points + '/' + part.max + '（' + part.detail + '）').join(' · '),
    ...(alternative ? ['相近之处｜' + alternative.overlap, '需求差距｜' + alternative.gap] : []),
    decision + ' · ' + reason, ...perspectives.map(v => lensLabels[v.lens] + '｜' + v.finding + '\n' + v.verify),
    '优先验证｜' + nextStep, product.period + (evidence.length ? ' · ' + evidence.join('；') : ' · 标题线索：' + anchor)].join('\n\n');
  return { item, index, alternative, analysis, reason, nextStep, decision, perspectives, evidence, period: product.period, window };
}
export async function inquiryFor(pick: AiPick, ask: (task: string, signal: AbortSignal) => Promise<Record<string, unknown>>, signal: AbortSignal) {
  const internal = /流量来源|流量结构|支付金额|成交额|成交件数|点击量|转化(?:率|路径|效率)|榜单排名|GMV/i;
  const task = ['【今日选品 / 独立询价】只问供应商能够提供的本款规格、材质、适配、交期或对应报价，选一两项具体问题。流量、转化和榜单数据由运营自行核对。返回 {"inquiry":"…"}。不得编造规格、报价或销量。',
    JSON.stringify({ title: String(pick.item.row.name).slice(0, 180), supplierCheck: internal.test(pick.nextStep) ? '' : pick.nextStep })].join('\n');
  for (const instruction of ['', '\n请针对商品本身的规格和报价重写，省略平台经营数据。']) {
    const response = await ask(task + instruction, signal);
    signal.throwIfAborted();
    const value = typeof response.inquiry === 'string' ? response.inquiry.trim() : '';
    if (value && value.length <= 600 && !/https?:\/\/|稳赚|保证盈利/.test(value) && !internal.test(value)) return value;
  }
  throw invalidAnswer('请重新生成关于本款供货规格的询价。');
}
