import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  CATEGORY_CASCADE_ALL_NAME,
  CATEGORY_CASCADE_FOLLOW_LABEL,
  CATEGORY_CASCADE_FOLLOW_ROW_ID,
  CATEGORY_CASCADE_OVERSCAN,
  CATEGORY_CASCADE_PLACEHOLDER_NAME,
  CATEGORY_CASCADE_ROW_HEIGHT,
  CATEGORY_CASCADE_VIEWPORT_HEIGHT,
  buildCategoryCascadeTree,
  cascadeActiveRowForValue,
  cascadeKeyIntent,
  cascadeScrollTopForRow,
  cascadeVirtualWindow,
  categoryCascadeColumn,
  categoryCascadeColumns,
  type CategoryCascadeItem,
  type CategoryCascadeRow,
} from '../../client/src/pages/selection-workbench/collector/category-cascade-model.ts';
import { parseShopBrowserCategories } from '../../client/src/pages/selection-workbench/collector/shop-browser-categories.ts';

// 真实合同：collector-service-src/collector/protocol.mjs flattenCategories 的形状。
const INDUSTRY_COUNT = 8;
const LEVEL1_COUNT = 10;
const LEVEL2_COUNT = 9;
const TARGET_ENTRIES = 7808;
const BASE_ENTRIES =
  INDUSTRY_COUNT * (1 + LEVEL1_COUNT + LEVEL1_COUNT * LEVEL2_COUNT);

const industryKey = (industry: number): string => String(7000 + industry);
const level1Key = (industry: number, index: number): string =>
  String(800000 + industry * 1000 + index);
const level2Key = (
  industry: number,
  index: number,
  leaf: number,
): string => String(900000000 + industry * 1000000 + index * 1000 + leaf);
const industryName = (industry: number): string => `行业${industry}`;
const level1Name = (index: number): string => `一级${index}`;
const level2Name = (index: number, leaf: number): string =>
  `二级${index}-${leaf}`;

function pushRoot(target: CategoryCascadeItem[], industry: number): void {
  const id = industryKey(industry);
  const name = industryName(industry);
  target.push({
    key: id,
    name,
    label: `${name} / 全部`,
    industryId: id,
    categoryId: '0',
    path: [name],
  });
}

function pushLevel1(
  target: CategoryCascadeItem[],
  industry: number,
  index: number,
): void {
  const id = level1Key(industry, index);
  const name = level1Name(index);
  target.push({
    key: `${industryKey(industry)}/${id}`,
    name,
    label: [industryName(industry), name].join(' / '),
    industryId: industryKey(industry),
    categoryId: `${id},0`,
    path: [name],
  });
}

function pushLevel2(
  target: CategoryCascadeItem[],
  industry: number,
  index: number,
  leaf: number,
): void {
  const parent = level1Key(industry, index);
  const id = level2Key(industry, index, leaf);
  const name = level2Name(index, leaf);
  target.push({
    key: `${industryKey(industry)}/${parent}/${id}`,
    name,
    label: [industryName(industry), level1Name(index), name].join(' / '),
    industryId: industryKey(industry),
    categoryId: `${parent},${id},0`,
    path: [level1Name(index), name],
  });
}

// 7808 条真实 ID 合同条目：目录乱序（1 号行业先子后父）、并把剩余条目
// 补到同一个一级类目下，制造一个超长兄弟列用于虚拟化断言。
function makeContractEntries(): CategoryCascadeItem[] {
  const entries: CategoryCascadeItem[] = [];
  for (let industry = 0; industry < INDUSTRY_COUNT; industry += 1) {
    if (industry === 1) {
      for (let index = 0; index < LEVEL1_COUNT; index += 1) {
        for (let leaf = 0; leaf < LEVEL2_COUNT; leaf += 1) {
          pushLevel2(entries, industry, index, leaf);
        }
      }
      for (let index = 0; index < LEVEL1_COUNT; index += 1) {
        pushLevel1(entries, industry, index);
      }
      pushRoot(entries, industry);
      continue;
    }
    pushRoot(entries, industry);
    for (let index = 0; index < LEVEL1_COUNT; index += 1) {
      pushLevel1(entries, industry, index);
      for (let leaf = 0; leaf < LEVEL2_COUNT; leaf += 1) {
        pushLevel2(entries, industry, index, leaf);
      }
    }
  }
  let padding = 0;
  while (entries.length < TARGET_ENTRIES) {
    const parent = level1Key(0, 0);
    const id = `99${padding}`;
    const name = `补充分类${padding}`;
    entries.push({
      key: `${industryKey(0)}/${parent}/${id}`,
      name,
      label: [industryName(0), level1Name(0), name].join(' / '),
      industryId: industryKey(0),
      categoryId: `${parent},${id},0`,
      path: [level1Name(0), name],
    });
    padding += 1;
  }
  return entries;
}

const contractEntries = makeContractEntries();
const contractOptions = parseShopBrowserCategories({
  version: 2,
  categories: contractEntries,
});
const contractTree = buildCategoryCascadeTree(contractOptions);

test('7808 条真实合同条目按 ID 建树：root/父/子层级与乱序目录都正确', () => {
  assert.equal(BASE_ENTRIES, 808);
  assert.equal(contractEntries.length, TARGET_ENTRIES);
  assert.equal(contractOptions.length, TARGET_ENTRIES);
  assert.equal(contractTree.nodes.size, TARGET_ENTRIES);
  assert.equal(contractTree.roots.length, INDUSTRY_COUNT);

  const first = categoryCascadeColumn(contractTree, null);
  assert.equal(first.rows.length, INDUSTRY_COUNT + 1);
  assert.equal(first.rows[0].kind, 'follow');
  assert.equal(first.rows[0].label, '');
  assert.equal(first.rows[0].selectable, true);
  assert.equal(first.rows[0].name, CATEGORY_CASCADE_FOLLOW_LABEL);

  const rootRow = first.rows[1];
  assert.equal(rootRow.label, '');
  assert.equal(rootRow.name, '行业0');
  assert.equal(rootRow.hasChildren, true);
  assert.equal(rootRow.selectable, false);

  const rootNode = contractTree.nodes.get(industryKey(0));
  assert.ok(rootNode);
  assert.equal(rootNode.depth, 0);
  assert.equal(rootNode.ids.length, 0);
  assert.equal(rootNode.childIds.length, LEVEL1_COUNT);

  // 乱序目录（先子后父）同样得到完整根与一级子级。
  const shuffledRoot = contractTree.nodes.get(industryKey(1));
  assert.ok(shuffledRoot);
  assert.equal(shuffledRoot.childIds.length, LEVEL1_COUNT);
  const shuffledColumn = categoryCascadeColumn(contractTree, industryKey(1));
  assert.equal(shuffledColumn.rows.length, LEVEL1_COUNT);

  const columns = categoryCascadeColumns(contractTree, [industryKey(0)]);
  assert.equal(columns.length, 2);
  assert.equal(columns[1].rows.length, LEVEL1_COUNT);
  assert.equal(columns[1].rows[0].kind, 'node');
  assert.equal(columns[1].rows[0].label, `行业0 / ${level1Name(0)}`);
});

test('一级行业汇总不可提交，下级「全部」继续使用原始 label', () => {
  const level1 = contractTree.nodes.get(
    `${industryKey(0)}/${level1Key(0, 0)}`,
  );
  assert.ok(level1);
  assert.equal(level1.label, `行业0 / ${level1Name(0)}`);
  assert.equal(level1.label.includes('全部'), false);

  const level2 = contractTree.nodes.get(
    `${industryKey(0)}/${level1Key(0, 0)}/${level2Key(0, 0, 0)}`,
  );
  assert.ok(level2);
  assert.equal(
    level2.label,
    `行业0 / ${level1Name(0)} / ${level2Name(0, 0)}`,
  );

  const level1Column = categoryCascadeColumn(contractTree, level1.id);
  assert.equal(level1Column.rows[0].kind, 'all');
  assert.equal(level1Column.rows[0].name, CATEGORY_CASCADE_ALL_NAME);
  assert.equal(level1Column.rows[0].label, level1.label);
  assert.equal(level1Column.rows[0].selectable, true);

  const level2Column = categoryCascadeColumn(contractTree, level2.id);
  assert.equal(level2Column.rows[0].label, level2.label);

  const rootColumn = categoryCascadeColumn(contractTree, industryKey(0));
  assert.ok(rootColumn.rows.every((row) => row.kind !== 'all'));
});

test('同名不同 ID、name 含 /、缺父占位、重复 ID、label-only 都不伪造值', () => {
  const items: CategoryCascadeItem[] = [
    {
      key: '11',
      name: '工具',
      label: '工具 / 全部',
      industryId: '11',
      categoryId: '0',
      path: ['工具'],
    },
    {
      key: '11/101',
      name: '五金/工具',
      label: '工具 / 五金/工具',
      industryId: '11',
      categoryId: '101,0',
      path: ['五金/工具'],
    },
    {
      key: '11/102',
      name: '五金/工具',
      label: '工具 / 五金/工具',
      industryId: '11',
      categoryId: '102,0',
      path: ['五金/工具'],
    },
    {
      key: '11/101',
      name: '五金/工具',
      label: '工具 / 五金/工具（重复）',
      industryId: '11',
      categoryId: '101,0',
      path: ['五金/工具'],
    },
    {
      key: '12',
      name: '工具',
      label: '工具 / 全部',
      industryId: '12',
      categoryId: '0',
      path: ['工具'],
    },
    {
      key: '12/201',
      name: '工具',
      label: '工具 / 工具',
      industryId: '12',
      categoryId: '201,0',
      path: ['工具'],
    },
    {
      key: '13/301/302',
      name: '深层',
      label: '新行业 / 缺父 / 深层',
      industryId: '13',
      categoryId: '301,302,0',
      path: ['缺父', '深层'],
    },
    { label: '老类目 / 一级 / 全部' },
  ];
  const tree = buildCategoryCascadeTree(items);

  // 同名不同 ID 必须是两个可分别展开的节点，且原始 label 完全相同。
  const firstChild = tree.nodes.get('11/101');
  const secondChild = tree.nodes.get('11/102');
  assert.ok(firstChild && secondChild);
  assert.notEqual(firstChild.id, secondChild.id);
  assert.equal(firstChild.label, '工具 / 五金/工具');
  assert.equal(secondChild.label, '工具 / 五金/工具');
  assert.equal(firstChild.name, '五金/工具');
  // name 里的「/」不参与层级拆分。
  assert.equal(firstChild.depth, 1);
  assert.equal(firstChild.ids.length, 1);

  // 重复 ID：保留首次 label，不重复挂载。
  assert.equal(firstChild.label, '工具 / 五金/工具');
  const industryColumn = categoryCascadeColumn(tree, '11');
  assert.equal(industryColumn.rows.length, 2);
  assert.deepEqual(
    industryColumn.rows.map((row: CategoryCascadeRow) => row.label),
    ['工具 / 五金/工具', '工具 / 五金/工具'],
  );

  // 缺中间父项：占位父节点禁选，不造可提交 label。
  const placeholder = tree.nodes.get('13/301');
  assert.ok(placeholder);
  assert.equal(placeholder.placeholder, true);
  assert.equal(placeholder.selectable, false);
  assert.equal(placeholder.label, '');
  assert.deepEqual(placeholder.childIds, ['13/301/302']);
  const placeholderColumn = categoryCascadeColumn(tree, '13/301');
  assert.equal(placeholderColumn.rows[0].kind, 'all');
  assert.equal(placeholderColumn.rows[0].selectable, false);
  assert.equal(placeholderColumn.rows[0].label, '');
  const deepLeaf = tree.nodes.get('13/301/302');
  assert.ok(deepLeaf);
  assert.equal(deepLeaf.selectable, true);
  assert.equal(deepLeaf.label, '新行业 / 缺父 / 深层');

  const first = categoryCascadeColumn(tree, null);
  const rootRows = first.rows.slice(1);
  assert.equal(rootRows.length, 4);
  assert.equal(
    rootRows.some((row: CategoryCascadeRow) => row.label.includes('新行业')),
    false,
  );
  // 旧服务 label-only 条目：单级可选叶节点，保持原 label，不造多级。
  const legacy = rootRows.find(
    (row: CategoryCascadeRow) => row.label === '老类目 / 一级 / 全部',
  );
  assert.ok(legacy);
  assert.equal(legacy.kind, 'node');
  assert.equal(legacy.hasChildren, false);
  assert.equal(legacy.selectable, true);
});

test('label-only 兼容：旧条目不带 ID 元数据，也不按名字分组', () => {
  const options = parseShopBrowserCategories({
    categories: [
      { label: '智能家居 / 家装建材 / 全部' },
      { key: 'legacy-key', label: '美妆 / 全部' },
    ],
  });
  assert.equal(options.length, 2);
  for (const option of options) {
    assert.equal('industryId' in option, false);
    assert.equal('categoryId' in option, false);
  }
  const tree = buildCategoryCascadeTree(options);
  const rows = categoryCascadeColumn(tree, null).rows;
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.map((row: CategoryCascadeRow) => row.label),
    ['', '智能家居 / 家装建材 / 全部', '美妆 / 全部'],
  );
  assert.equal(rows[1].nodeId, 'label:智能家居 / 家装建材 / 全部');
});

test('7808 项超长兄弟列也只用固定行数渲染，并将活动行滚到可见', () => {
  const parentId = `${industryKey(0)}/${level1Key(0, 0)}`;
  const column = categoryCascadeColumn(contractTree, parentId);
  assert.ok(column.rows.length > 7000);
  const rowCount = column.rows.length;
  const visibleRows = Math.ceil(
    CATEGORY_CASCADE_VIEWPORT_HEIGHT / CATEGORY_CASCADE_ROW_HEIGHT,
  );
  const maxRendered = visibleRows + CATEGORY_CASCADE_OVERSCAN * 2;

  const top = cascadeVirtualWindow({ rowCount, scrollTop: 0 });
  assert.equal(top.start, 0);
  assert.equal(top.end, maxRendered);
  assert.equal(
    top.totalHeight,
    rowCount * CATEGORY_CASCADE_ROW_HEIGHT,
  );

  const samples = [0, 1, CATEGORY_CASCADE_ROW_HEIGHT, CATEGORY_CASCADE_VIEWPORT_HEIGHT, 5000, 123456,
    rowCount * CATEGORY_CASCADE_ROW_HEIGHT - CATEGORY_CASCADE_VIEWPORT_HEIGHT];
  for (const scrollTop of samples) {
    const slice = cascadeVirtualWindow({ rowCount, scrollTop });
    assert.ok(slice.end - slice.start <= maxRendered);
    assert.ok(slice.start >= 0);
    assert.ok(slice.end <= rowCount);
  }

  const bottom = cascadeVirtualWindow({
    rowCount,
    scrollTop: rowCount * CATEGORY_CASCADE_ROW_HEIGHT - CATEGORY_CASCADE_VIEWPORT_HEIGHT,
  });
  assert.equal(bottom.end, rowCount);
  assert.ok(bottom.start >= rowCount - maxRendered);

  const empty = cascadeVirtualWindow({ rowCount: 0, scrollTop: 4000 });
  assert.deepEqual([empty.start, empty.end, empty.totalHeight], [0, 0, 0]);

  assert.equal(cascadeScrollTopForRow({ rowIndex: 0, scrollTop: 0 }), 0);
  assert.equal(cascadeScrollTopForRow({ rowIndex: 3, scrollTop: 0 }), 0);
  assert.equal(
    cascadeScrollTopForRow({ rowIndex: 100, scrollTop: 0 }),
    100 * CATEGORY_CASCADE_ROW_HEIGHT +
      CATEGORY_CASCADE_ROW_HEIGHT -
      CATEGORY_CASCADE_VIEWPORT_HEIGHT,
  );
  assert.equal(cascadeScrollTopForRow({ rowIndex: 50, scrollTop: 3600 }), 50 * CATEGORY_CASCADE_ROW_HEIGHT);
});

test('键盘模型：列内移动、Right/Enter 展开、Left 回父列、Enter 叶/全部确认', () => {
  const items: CategoryCascadeItem[] = [
    {
      key: '21',
      name: '家装',
      label: '家装 / 全部',
      industryId: '21',
      categoryId: '0',
      path: ['家装'],
    },
    {
      key: '21/211',
      name: '家具',
      label: '家装 / 家具',
      industryId: '21',
      categoryId: '211,0',
      path: ['家具'],
    },
    {
      key: '21/211/2111',
      name: '沙发',
      label: '家装 / 家具 / 沙发',
      industryId: '21',
      categoryId: '211,2111,0',
      path: ['家具', '沙发'],
    },
  ];
  const tree = buildCategoryCascadeTree(items);
  const columns = categoryCascadeColumns(tree, ['21']);
  assert.equal(columns.length, 2);
  assert.deepEqual(
    columns[0].rows.map((row: CategoryCascadeRow) => row.rowId),
    ['__category-follow__', '21'],
  );
  assert.equal(columns[0].rows[0].rowId, CATEGORY_CASCADE_FOLLOW_ROW_ID);
  assert.equal(columns[1].rows.length, 1);
  assert.equal(columns[1].rows[0].label, '家装 / 家具');
  assert.equal(columns[1].rows[0].hasChildren, true);

  const down = cascadeKeyIntent({
    key: 'ArrowDown',
    column: 0,
    rowIndex: 0,
    columns,
  });
  assert.deepEqual(down, { type: 'move', column: 0, rowIndex: 1 });
  assert.deepEqual(
    cascadeKeyIntent({ key: 'ArrowUp', column: 0, rowIndex: 0, columns }),
    { type: 'move', column: 0, rowIndex: 0 },
  );
  assert.deepEqual(
    cascadeKeyIntent({ key: 'End', column: 1, rowIndex: 0, columns }),
    { type: 'move', column: 1, rowIndex: 0 },
  );
  assert.deepEqual(
    cascadeKeyIntent({ key: 'Home', column: 1, rowIndex: 1, columns }),
    { type: 'move', column: 1, rowIndex: 0 },
  );

  // Right / Enter 展开分支，不立刻提交。
  assert.deepEqual(
    cascadeKeyIntent({ key: 'ArrowRight', column: 0, rowIndex: 1, columns }),
    { type: 'expand', column: 0, rowIndex: 1 },
  );
  assert.deepEqual(
    cascadeKeyIntent({ key: 'Enter', column: 0, rowIndex: 1, columns }),
    { type: 'expand', column: 0, rowIndex: 1 },
  );
  assert.deepEqual(
    cascadeKeyIntent({ key: 'Enter', column: 1, rowIndex: 0, columns }),
    { type: 'expand', column: 1, rowIndex: 0 },
  );
  // 跟随官方窗口当前类目：Enter 提交空值。
  assert.deepEqual(
    cascadeKeyIntent({ key: 'Enter', column: 0, rowIndex: 0, columns }),
    { type: 'commit', column: 0, rowIndex: 0 },
  );
  assert.equal(columns[0].rows[0].label, '');

  const deepColumns = categoryCascadeColumns(tree, ['21', '21/211']);
  assert.equal(deepColumns.length, 3);
  assert.equal(deepColumns[2].rows.length, 2);
  assert.deepEqual(
    cascadeKeyIntent({ key: 'Enter', column: 2, rowIndex: 0, columns: deepColumns }),
    { type: 'commit', column: 2, rowIndex: 0 },
  );
  assert.equal(deepColumns[2].rows[0].label, '家装 / 家具');
  assert.deepEqual(
    cascadeKeyIntent({ key: 'Enter', column: 2, rowIndex: 1, columns: deepColumns }),
    { type: 'commit', column: 2, rowIndex: 1 },
  );
  assert.equal(deepColumns[2].rows[1].label, '家装 / 家具 / 沙发');
  assert.deepEqual(
    cascadeKeyIntent({ key: 'ArrowRight', column: 2, rowIndex: 1, columns: deepColumns }),
    { type: 'ignore' },
  );

  // 下级 Left 返回父列，并停在打开该列的父行上。
  assert.deepEqual(
    cascadeKeyIntent({ key: 'ArrowLeft', column: 1, rowIndex: 0, columns }),
    { type: 'move', column: 0, rowIndex: 1 },
  );
  assert.deepEqual(
    cascadeKeyIntent({ key: 'ArrowLeft', column: 0, rowIndex: 0, columns }),
    { type: 'ignore' },
  );
  assert.deepEqual(
    cascadeKeyIntent({ key: 'Escape', column: 1, rowIndex: 0, columns }),
    { type: 'close' },
  );
  assert.deepEqual(
    cascadeKeyIntent({ key: 'a', column: 0, rowIndex: 0, columns }),
    { type: 'ignore' },
  );

  // 打开时定位到当前值所在行。
  assert.equal(cascadeActiveRowForValue(columns[0], ''), 0);
  assert.equal(cascadeActiveRowForValue(columns[0], '家装 / 全部'), 0);
  assert.equal(cascadeActiveRowForValue(columns[0], '未知值'), 0);
});

test('占位父节点键盘上不可提交，只允许继续展开', () => {
  const tree = buildCategoryCascadeTree([
    {
      key: '31/311/3111',
      name: '深层',
      label: '行业 / 缺父 / 深层',
      industryId: '31',
      categoryId: '311,3111,0',
      path: ['缺父', '深层'],
    },
  ]);
  const columns = categoryCascadeColumns(tree, ['31']);
  const placeholderRows = columns[0].rows;
  assert.equal(placeholderRows[1].selectable, false);
  assert.equal(placeholderRows[1].name, CATEGORY_CASCADE_PLACEHOLDER_NAME);
  assert.equal(placeholderRows[1].label, '');
  assert.deepEqual(
    cascadeKeyIntent({ key: 'Enter', column: 0, rowIndex: 1, columns }),
    { type: 'expand', column: 0, rowIndex: 1 },
  );
  assert.deepEqual(
    cascadeKeyIntent({ key: 'ArrowRight', column: 0, rowIndex: 1, columns }),
    { type: 'expand', column: 0, rowIndex: 1 },
  );

  const placeholderColumn = columns[1];
  assert.equal(placeholderColumn.rows.length, 1);
  assert.equal(placeholderColumn.rows[0].kind, 'node');
  assert.equal(placeholderColumn.rows[0].label, '');
  assert.equal(placeholderColumn.rows[0].selectable, false);
  assert.deepEqual(
    cascadeKeyIntent({ key: 'Enter', column: 1, rowIndex: 0, columns }),
    { type: 'expand', column: 1, rowIndex: 0 },
  );

  const deepColumns = categoryCascadeColumns(tree, ['31', '31/311']);
  assert.equal(deepColumns.length, 3);
  assert.equal(deepColumns[2].rows[0].kind, 'all');
  assert.equal(deepColumns[2].rows[0].selectable, false);
  assert.equal(deepColumns[2].rows[1].label, '行业 / 缺父 / 深层');
  assert.equal(deepColumns[2].rows[1].selectable, true);
  assert.deepEqual(
    cascadeKeyIntent({ key: 'Enter', column: 2, rowIndex: 1, columns: deepColumns }),
    { type: 'commit', column: 2, rowIndex: 1 },
  );
  assert.deepEqual(
    cascadeKeyIntent({ key: 'Enter', column: 2, rowIndex: 0, columns: deepColumns }),
    { type: 'ignore' },
  );
});

test('选择器在表单行内展开，整行布局不依赖 portal', () => {
  const source = readFileSync(
    new URL(
      '../../client/src/pages/selection-workbench/ShopBrowserCategoryPicker.tsx',
      import.meta.url,
    ),
    'utf8',
  );
  const css = readFileSync(new URL('../../client/src/pages/selection-workbench/category-cascade.css', import.meta.url), 'utf8');
  const formCss = readFileSync(new URL('../../client/src/pages/selection-workbench/shop-browser.css', import.meta.url), 'utf8');
  const column = readFileSync(new URL('../../client/src/pages/selection-workbench/CategoryCascadeColumn.tsx', import.meta.url), 'utf8');
  assert.equal(source.includes('createPortal'), false);
  assert.match(formCss, /\.shop-browser-fields\s*\{\s*position: relative/u);
  assert.match(css, /\.category-picker-popup\s*\{[^}]*inset-inline: 0/u);
  assert.match(css, /\.category-picker-path\s*\{[^}]*overflow-wrap: anywhere/u);
  assert.match(css, /\.category-cascade-name\s*\{[^}]*overflow-wrap: anywhere/u);
  assert.match(css, /\.category-cascade-column\s*\{[^}]*overflow-y: auto/u);
  assert.match(column, /height: CATEGORY_CASCADE_VIEWPORT_HEIGHT/u);
  assert.match(source, /className="category-picker"/u);
  assert.match(source, /role="combobox"/u);
  assert.match(source, /aria-expanded=\{open\}/u);
  assert.match(source, /aria-controls=\{open \? popupId : undefined\}/u);
  assert.match(source, /aria-label=\{allowFollow \? '行业类目' : '定时采集行业类目'\}/u);
  assert.match(source, /path.length \|\| !allowFollow \? \[\]/u);
  assert.match(source, /kind: name === '全部' && !hasChildren \? 'all'/u);
  assert.doesNotMatch(source, /name === '全部'[^\n]*continue/u);
  // 忙碌时收起弹层，但不抢忙碌按钮的焦点。
  assert.match(source, /disabled/u);
  assert.equal(source.includes('document.body.style'), false);
});
