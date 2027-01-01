import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultConditions,
  filterCandidates,
  nextBatch,
  productKey,
  sortCandidates,
  type Candidate,
  type Conditions,
} from '../../client/src/pages/selection-workbench/recommendation-model.ts';
import {
  evaluateStrategy,
  normalizeStrategyConditions,
  strategySignature,
} from '../../client/src/pages/selection-workbench/strategy-model.ts';

function conditions(overrides: Partial<Conditions> = {}): Conditions {
  return { ...defaultConditions(), ...overrides };
}

function product(
  id: string,
  week: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
): Candidate {
  return {
    row: {
      name: `商品${id}`,
      source: '抖音电商罗盘',
      sourceKey: '抖音电商罗盘',
      productId: id,
      category: '五金',
      price: 15,
      compassWindows: {
        week: {
          gmv: { lo: 200, hi: 200 },
          qty: { lo: 20, hi: 20 },
          clicks: { lo: 9, hi: 9 },
          videos: { lo: 2, hi: 2 },
          ...week,
        },
      },
      ...extra,
    },
    flagship: false,
  };
}

const keys = (items: readonly Candidate[]): string[] =>
  items.map((item) => productKey(item.row)).sort();

test('漏斗最终匹配与大盘筛选、排序、导出列表完全一致', () => {
  const items: Candidate[] = [
    product('a'),
    product('b'),
    product('a', {}, { sourceRow: 2 }),
    product('c-low-gmv', { gmv: { lo: 10, hi: 10 } }),
    product('d-many-videos', { videos: { lo: 2, hi: 9 } }),
    product('e-other-category', {}, { category: '家居' }),
    Object.assign(product('f-flagship'), { flagship: true }),
    product('g-price-out', {}, { price: 99 }),
    {
      row: {
        name: '月度商品',
        source: '抖音电商罗盘',
        sourceKey: '抖音电商罗盘',
        productId: 'h-month',
        category: '五金',
        price: 15,
        compassWindows: { month: { qty: { lo: 10, hi: 10 } } },
      },
    },
  ];
  const input = conditions({
    category: '五金',
    excludeFlagship: true,
    min: '10',
    max: '20',
    minGmv: '100',
    minQty: '10',
    minClicks: '5',
    maxVideos: '5',
  });
  const evaluation = evaluateStrategy(items, input);
  const filtered = filterCandidates(items, input);
  assert.deepEqual(keys(evaluation.matched), keys(filtered.items));
  assert.equal(evaluation.matched.length, filtered.items.length);
  assert.deepEqual(
    keys(sortCandidates(filtered.items, 'gmv', 'desc', input.window)),
    keys(evaluation.matched),
  );
  // Duplicate physical rows are reported once and never re-counted per step.
  assert.equal(evaluation.rawRows, items.length);
  assert.equal(evaluation.rawUnique, items.length - 1);
  assert.equal(evaluation.duplicateCount, 1);
});

test('漏斗按全批计算，不被六卡批次截断', () => {
  const items = Array.from({ length: 14 }, (_, index) =>
    product(`bulk-${index + 1}`),
  );
  const input = conditions();
  const evaluation = evaluateStrategy(items, input);
  const filtered = filterCandidates(items, input);
  assert.equal(evaluation.matched.length, 14);
  assert.equal(evaluation.matched.length, filtered.items.length);
  assert.equal(nextBatch(filtered.items, [], 6).length, 6);
  assert.equal(evaluation.windowExcluded, 0);
  assert.deepEqual(evaluation.steps, []);
});

test('规则草稿按签名判断未生效，旧评价不随草稿变化', () => {
  const applied = conditions({ minGmv: '100', minQty: '10' });
  const items = [
    product('pass'),
    product('bulk', { qty: { lo: 50, hi: 50 } }),
  ];
  const before = evaluateStrategy(items, applied);
  const draft = conditions({ minGmv: '100', minQty: '500' });
  const afterDraft = evaluateStrategy(items, applied);
  assert.deepEqual(keys(before.matched), keys(afterDraft.matched));
  assert.equal(before.matched.length, 2);
  assert.equal(evaluateStrategy(items, draft).matched.length, 0);
  assert.equal(
    strategySignature(applied),
    strategySignature(normalizeStrategyConditions({ ...applied })),
  );
  assert.notEqual(strategySignature(applied), strategySignature(draft));
});

test('无数据或空条件时漏斗为空结果且不报错', () => {
  const empty = evaluateStrategy([], conditions({ minGmv: '10' }));
  assert.equal(empty.rawRows, 0);
  assert.equal(empty.matched.length, 0);
  assert.deepEqual(empty.errors, []);
  const filtered = filterCandidates([], conditions({ minGmv: '10' }));
  assert.equal(filtered.items.length, 0);
  assert.deepEqual(filtered.diagnostics.errors, []);
});
