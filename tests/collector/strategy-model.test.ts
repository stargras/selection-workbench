import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultConditions,
  filterCandidates,
  type Candidate,
  type Conditions,
} from '../../client/src/pages/selection-workbench/recommendation-model.ts';
import {
  STRATEGY_STORAGE_KEY,
  evaluateStrategy,
  normalizeStrategyConditions,
  parseSavedStrategies,
  serializeSavedStrategies,
  strategySignature,
  validateStrategyConditions,
  type SavedStrategy,
} from '../../client/src/pages/selection-workbench/strategy-model.ts';

function conditions(overrides: Partial<Conditions> = {}): Conditions {
  return { ...defaultConditions(), ...overrides };
}

function candidate(id: string, values: Record<string, unknown> = {}): Candidate {
  return {
    row: {
      name: `商品${id}`,
      source: '抖音电商罗盘',
      sourceKey: '抖音电商罗盘',
      productId: id,
      ...values,
    },
  };
}

function product(
  id: string,
  week: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
): Candidate {
  return {
    ...candidate(id, {
      category: '五金',
      price: 15,
      compassWindows: {
        week: {
          gmv: { lo: 100, hi: 100 },
          qty: { lo: 10, hi: 10 },
          clicks: { lo: 5, hi: 5 },
          videos: { lo: 1, hi: 1 },
          ...week,
        },
      },
      ...extra,
    }),
    flagship: false,
  };
}

const ids = (items: Candidate[]): unknown[] =>
  items.map((item) => item.row.productId);

test('四个阈值不填不筛、0有效、缺失指标不当0', () => {
  const items = [
    product('zero', { gmv: { lo: 0, hi: 0 } }),
    product('missing', { gmv: undefined }),
  ];
  assert.deepEqual(ids(filterCandidates(items, conditions()).items), [
    'zero',
    'missing',
  ]);
  const zero = filterCandidates(items, conditions({ minGmv: '0' }));
  assert.deepEqual(ids(zero.items), ['zero']);
  assert.equal(zero.diagnostics.metricMissing.minGmv, 1);

  const plenty = [product('rich'), product('nothing', { gmv: { lo: 0, hi: 0 } })];
  const min = filterCandidates(plenty, conditions({ minGmv: '100' }));
  assert.deepEqual(ids(min.items), ['rich']);
  assert.equal(min.diagnostics.metricExcluded.minGmv, 1);
});

test('区间比较：最低阈值用下界，视频上限用上界', () => {
  const items = [
    product('straddle-low', { qty: { lo: 50, hi: 200 } }),
    product('equal-low', { qty: { lo: 100, hi: 100 } }),
    product('wide-videos', { videos: { lo: 1, hi: 10 } }),
    product('exact-videos', { videos: { lo: 5, hi: 5 } }),
  ];
  assert.deepEqual(
    ids(filterCandidates(items, conditions({ minQty: '100' })).items),
    ['equal-low'],
  );
  assert.deepEqual(
    ids(filterCandidates(items, conditions({ maxVideos: '5' })).items),
    ['straddle-low', 'equal-low', 'exact-videos'],
  );
});

test('非法阈值报诊断错误且不静默放开筛选', () => {
  for (const minGmv of ['-1', '十元']) {
    const input = conditions({ minGmv });
    const result = filterCandidates([product('one')], input);
    assert.ok(result.diagnostics.errors.length > 0);
    assert.equal(result.items.length, 0);
    assert.ok(validateStrategyConditions(input).length > 0);
  }
});

test('无数据时漏斗为空且不报错', () => {
  const evaluation = evaluateStrategy([], conditions());
  assert.equal(evaluation.rawRows, 0);
  assert.equal(evaluation.rawUnique, 0);
  assert.equal(evaluation.windowExcluded, 0);
  assert.deepEqual(evaluation.steps, []);
  assert.deepEqual(evaluation.matched, []);
  assert.deepEqual(evaluation.errors, []);
});

test('窗口缺失先剔除，不借其他窗口，week CSV 带可视为有效', () => {
  const items = [
    candidate('month-only', {
      compassWindows: { month: { qty: { lo: 10, hi: 10 } } },
    }),
    candidate('week', {
      compassWindows: { week: { qty: { lo: 3, hi: 3 } } },
    }),
    candidate('csv-week', { gmvBand: { lo: 100, hi: 100 }, qtyBand: { lo: 2, hi: 2 } }),
  ];
  const evaluation = evaluateStrategy(items, conditions({ window: 'week' }));
  assert.equal(evaluation.windowExcluded, 1);
  assert.equal(evaluation.windowValidCount, 2);
  assert.deepEqual(ids(evaluation.matched), ['week', 'csv-week']);
  assert.equal(evaluation.rawUnique, evaluation.windowExcluded + evaluation.matched.length);
});

test('漏斗每商品首次剔除，顺序固定且全批守恒', () => {
  const items: Candidate[] = [
    product('match'),
    product('match', {}, { sourceRow: 2 }),
    product('other-category', {}, { category: '家居' }),
    Object.assign(product('flagship'), { flagship: true }),
    product('price-out', {}, { price: 25 }),
    product('gmv-low', { gmv: { lo: 1, hi: 1 } }),
    product('qty-low', { qty: { lo: 1, hi: 1 } }),
    product('clicks-low', { clicks: { lo: 0, hi: 0 } }),
    product('videos-high', { videos: { lo: 1, hi: 9 } }),
    product('gmv-missing', { gmv: undefined }),
    candidate('month-only', {
      compassWindows: { month: { qty: { lo: 10, hi: 10 } } },
    }),
  ];
  const input = conditions({
    category: '五金',
    excludeFlagship: true,
    min: '10',
    max: '20',
    minGmv: '50',
    minQty: '10',
    minClicks: '5',
    maxVideos: '3',
  });
  const evaluation = evaluateStrategy(items, input);
  assert.equal(evaluation.rawRows, 11);
  assert.equal(evaluation.rawUnique, 10);
  assert.equal(evaluation.duplicateCount, 1);
  assert.equal(evaluation.windowExcluded, 1);
  assert.deepEqual(
    evaluation.steps.map((step) => step.id),
    ['category', 'flagship', 'price', 'minGmv', 'minQty', 'minClicks', 'maxVideos'],
  );
  assert.deepEqual(
    evaluation.steps.map((step) => [step.excluded, step.missing]),
    [
      [1, 0],
      [1, 0],
      [1, 0],
      [2, 1],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
  );
  for (const step of evaluation.steps) {
    assert.equal(step.before - step.excluded, step.after);
  }
  assert.deepEqual(ids(evaluation.matched), ['match']);
  const excluded = evaluation.steps.reduce(
    (total, step) => total + step.excluded,
    0,
  );
  assert.equal(
    evaluation.rawUnique,
    evaluation.windowExcluded + excluded + evaluation.matched.length,
  );
});

test('漏斗覆盖全批，不清零到六款', () => {
  const items = Array.from({ length: 9 }, (_, index) =>
    product(`p${index + 1}`),
  );
  const evaluation = evaluateStrategy(items, conditions());
  assert.equal(evaluation.matched.length, 9);
  assert.equal(evaluation.rawUnique, 9);
  assert.deepEqual(evaluation.steps, []);
});

test('策略存储白名单往返且丢弃凭据字段', () => {
  const saved: SavedStrategy[] = [
    {
      id: 's1',
      name: '  五金低价  ',
      conditions: conditions({
        category: ' 五金 ',
        min: '10',
        max: '20',
        minGmv: '100',
        minQty: '5',
        minClicks: '0',
        maxVideos: '3',
        excludeFlagship: true,
      }),
    },
  ];
  const parsed = parseSavedStrategies(serializeSavedStrategies(saved));
  assert.deepEqual(parsed, [
    {
      id: 's1',
      name: '五金低价',
      conditions: {
        ...conditions({
          category: '五金',
          min: '10',
          max: '20',
          minGmv: '100',
          minQty: '5',
          minClicks: '0',
          maxVideos: '3',
          excludeFlagship: true,
        }),
      },
    },
  ]);
  const hostile = JSON.stringify([
    {
      id: 's2',
      name: '保密规则',
      credential: 'secret-token',
      conditions: {
        ...conditions({ category: '五金', minGmv: '100' }),
        token: 'secret-token',
        endpoint: 'http://127.0.0.1:9',
        account: 'someone',
      },
    },
  ]);
  const cleaned = parseSavedStrategies(hostile);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].conditions.minGmv, '100');
  assert.equal(cleaned[0].conditions.category, '五金');
  assert.ok(!('token' in cleaned[0].conditions));
  assert.ok(!('endpoint' in cleaned[0].conditions));
  assert.ok(!('account' in cleaned[0].conditions));
  assert.ok(!serializeSavedStrategies(cleaned).includes('secret-token'));
  assert.equal(STRATEGY_STORAGE_KEY, 'selection-workbench:saved-strategies:v1');
});

test('策略解析拒绝 malformed 与空名称，并去重 id', () => {
  assert.deepEqual(parseSavedStrategies('{not json'), []);
  assert.deepEqual(parseSavedStrategies('null'), []);
  assert.deepEqual(parseSavedStrategies(undefined), []);
  assert.deepEqual(parseSavedStrategies([{ id: 'a', name: '   ' }]), []);
  assert.deepEqual(parseSavedStrategies([{ id: '', name: '有名字' }]), []);
  const strategies = parseSavedStrategies([
    { id: 'a', name: '甲' },
    { id: 'a', name: '甲重复' },
    'nope',
  ]);
  assert.equal(strategies.length, 1);
  assert.equal(strategies[0].name, '甲');
  assert.deepEqual(normalizeStrategyConditions('nope'), defaultConditions());
});

test('策略签名规范化顺序与数字格式，并可判未生效', () => {
  const applied = conditions({ min: '10', max: '20', minGmv: '100' });
  assert.equal(
    strategySignature(applied),
    strategySignature(conditions({ min: ' 10 ', max: '20.0', minGmv: '100.00' })),
  );
  assert.notEqual(
    strategySignature(applied),
    strategySignature(conditions({ min: '10', max: '20', minGmv: '101' })),
  );
  assert.notEqual(
    strategySignature(applied),
    strategySignature(conditions({ min: '10', max: '20', minGmv: '100', category: '家居' })),
  );
  assert.equal(
    strategySignature(conditions({ min: '10', max: '20' })),
    strategySignature(conditions({ min: '10', max: '20', includeBand: false })),
  );
  assert.match(
    strategySignature(conditions({ min: '30', max: '20' })),
    /invalid-range/,
  );
});
