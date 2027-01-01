import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRankCategoryCache,
  groupShopBrowserCategories,
  parseRankCategoryChildren,
  parseShopBrowserCategories,
} from '../../client/src/pages/selection-workbench/collector/shop-browser-categories.ts';
import { validateShopBrowserCollectRequest } from '../../client/src/pages/selection-workbench/collector/shop-browser-controller.ts';
import {
  COLLECTOR_WINDOWS,
  type CollectorWindow,
} from '../../client/src/pages/selection-workbench/collector/collector-types.ts';

test('类目只依赖 label：按第一个 / 前的一级行业分组，完整 label 就是提交值', () => {
  const options = parseShopBrowserCategories({
    version: 2,
    categories: [
      { label: '智能家居 / 家装建材 / 全部' },
      { label: '智能家居 / 五金/工具' },
      { label: '美妆 / 全部' },
    ],
  });
  assert.deepEqual(options, [
    { label: '智能家居 / 家装建材 / 全部', group: '智能家居' },
    { label: '智能家居 / 五金/工具', group: '智能家居' },
    { label: '美妆 / 全部', group: '美妆' },
  ]);
  const groups = groupShopBrowserCategories(options);
  assert.deepEqual(groups.map((group) => [group.label, group.items.length]), [
    ['智能家居', 2],
    ['美妆', 1],
  ]);
  assert.deepEqual(groups[0].items.map((item) => item.label), [
    '智能家居 / 家装建材 / 全部',
    '智能家居 / 五金/工具',
  ]);
});

test('重复 label 去重且保留首次出现顺序；没有 / 的 label 自成分组', () => {
  const options = parseShopBrowserCategories({
    categories: [
      { key: 'a', label: '美妆 / 全部' },
      { key: 'b', label: ' 智能家居 / 家居 ' },
      { key: 'c', label: '美妆 / 全部' },
      { key: 'd', label: '无分隔类目' },
    ],
  });
  assert.deepEqual(options.map((item) => item.label), [
    '美妆 / 全部',
    '智能家居 / 家居',
    '无分隔类目',
  ]);
  assert.deepEqual(options.map((item) => item.group), ['美妆', '智能家居', '无分隔类目']);
});

test('空列表与缺 label 的项不会产生选项，也不抛错', () => {
  assert.deepEqual(parseShopBrowserCategories({ categories: [] }), []);
  const options = parseShopBrowserCategories({
    categories: [
      { key: 'k1' },
      { key: 'k2', label: '   ' },
      { key: 'k3', label: 42 },
      null,
      ['数组不是类目项'],
      { key: 'k4', label: '智能家居 / 家具' },
    ],
  });
  assert.deepEqual(options, [{ label: '智能家居 / 家具', group: '智能家居' }]);
  assert.deepEqual(groupShopBrowserCategories([]), []);
});

test('类目响应格式错误时抛错，不静默当成空列表', () => {
  assert.throws(() => parseShopBrowserCategories(null), /格式无效/);
  assert.throws(() => parseShopBrowserCategories('categories'), /格式无效/);
  assert.throws(() => parseShopBrowserCategories([]), /格式无效/);
  assert.throws(() => parseShopBrowserCategories({ version: 2 }), /categories/);
  assert.throws(() => parseShopBrowserCategories({ categories: '智能家居' }), /categories/);
});

test('category 传参：完整 label 原样提交，trim 后为空则整个字段省略', () => {
  assert.deepEqual(
    validateShopBrowserCollectRequest({
      windowKey: 'week',
      maxPages: 3,
      category: ' 智能家居 / 家装建材 / 全部 ',
    }),
    { windowKey: 'week', maxPages: 3, category: '智能家居 / 家装建材 / 全部' },
  );
  for (const empty of [undefined, '', '   ']) {
    const payload = validateShopBrowserCollectRequest({
      windowKey: 'week',
      maxPages: 3,
      category: empty,
    });
    assert.equal('category' in payload, false, `${String(empty)} 不得下发 category`);
  }
  assert.throws(
    () =>
      validateShopBrowserCollectRequest({
        windowKey: 'week',
        maxPages: 3,
        category: 7 as never,
      }),
    /采集类目无效/,
  );
});

test('四个窗口键都能按所选类目提交，越界值仍被拒绝', () => {
  for (const windowKey of COLLECTOR_WINDOWS) {
    const payload = validateShopBrowserCollectRequest({
      windowKey: windowKey as CollectorWindow,
      maxPages: 1,
      category: '美妆 / 全部',
    });
    assert.deepEqual(payload, { windowKey, maxPages: 1, category: '美妆 / 全部' });
  }
  assert.deepEqual(COLLECTOR_WINDOWS, ['realtime', 'day', 'week', 'month']);
});

test('实时类目只接受对应统计窗口和完整父路径的罗盘响应', () => {
  const response = { version: 1, source: 'compass-short-video', windowKey: 'week',
    path: ['智能家居'], children: [{ name: '五金/工具', hasChildren: true }, { name: '全部', hasChildren: false }] };
  assert.deepEqual(parseRankCategoryChildren(response, 'week', ['智能家居']), response.children);
  assert.throws(() => parseRankCategoryChildren(response, 'realtime', ['智能家居']), /不一致/);
  assert.throws(() => parseRankCategoryChildren(response, 'week', ['玩具乐器']), /不一致/);
  assert.throws(() => parseRankCategoryChildren({ ...response, children: [response.children[0], response.children[0]] }, 'week', ['智能家居']), /不一致/);
  assert.throws(() => parseRankCategoryChildren({ version: 1, categories: [], snapshot: true }, 'week', []), /不一致/);
});

test('按统计窗口与路径复用真实目录，过期或刷新后重新读取', () => {
  let now = 0;
  const cache = createRankCategoryCache(() => now);
  const root = [{ name: '智能家居', hasChildren: true }];
  const branch = [{ name: '五金/工具', hasChildren: true }];
  cache.put('week', [], root);
  cache.put('week', ['智能家居'], branch);
  cache.put('realtime', [], []);
  assert.equal(cache.get('week', []), root);
  assert.equal(cache.get('week', ['智能家居']), branch);
  assert.deepEqual(cache.get('realtime', []), []);
  assert.equal(cache.get('realtime', ['智能家居']), undefined);
  cache.clear('week');
  assert.equal(cache.get('week', []), undefined);
  assert.deepEqual(cache.get('realtime', []), []);
  now = 15 * 60 * 1000;
  assert.equal(cache.get('realtime', []), undefined);
  cache.put('week', [], root);
  cache.clear();
  assert.equal(cache.get('week', []), undefined);
});
