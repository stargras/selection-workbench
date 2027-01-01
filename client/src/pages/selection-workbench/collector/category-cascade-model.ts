// 行业类目级联模型：按真实 ID 合同建树，纯函数、可单测。
//
// 服务端（local-collector/collector/protocol.mjs flattenCategories）输出：
//   root     { key: industryId, name: industryName, label: `${industryName} / 全部`,
//              industryId, categoryId: '0', path: [industryName] }
//   非 root  { key: `${industryId}/${pathIds.join('/')}`, name: lastName,
//              label: [industryName, ...pathNames].join(' / '),
//              industryId, categoryId: [...pathIds, '0'].join(','), path: pathNames }
//
// 只按 ID 建树，绝不按 label 拆层级（类目名里本身可能含 `/`）。原始 label 始终原样
// 保留并原样提交；缺上级时插入禁选占位父节点，不伪造可提交的 label。
// 建树与父子索引都是一次 Map 索引，复杂度 O(条目数 × 层级深度)。

export const CATEGORY_CASCADE_FOLLOW_LABEL = '跟随官方窗口当前类目';
export const CATEGORY_CASCADE_ALL_NAME = '全部';
export const CATEGORY_CASCADE_PLACEHOLDER_NAME = '未命名分类';
export const CATEGORY_CASCADE_FOLLOW_ROW_ID = '__category-follow__';
export const CATEGORY_CASCADE_ROW_HEIGHT = 56;
export const CATEGORY_CASCADE_VIEWPORT_HEIGHT = 280;
export const CATEGORY_CASCADE_OVERSCAN = 2;

export interface CategoryCascadeItem {
  /** 提交值：服务返回的完整原始 label，不重建。 */
  label: string;
  key?: string;
  industryId?: string;
  categoryId?: string;
  name?: string;
  path?: readonly string[];
}

export interface CategoryCascadeNode {
  /** 树节点 ID：root 为 industryId，其余为 `${industryId}/${路径 ID}`。 */
  id: string;
  parentId: string | null;
  depth: number;
  industryId: string;
  categoryId: string;
  ids: string[];
  key: string;
  /** 行内展示用的短名（占位节点可能为空）。 */
  name: string;
  /** 原始 label；占位节点为空串，绝不参与提交。 */
  label: string;
  placeholder: boolean;
  selectable: boolean;
  childIds: string[];
}

export interface CategoryCascadeTree {
  roots: string[];
  nodes: Map<string, CategoryCascadeNode>;
}

export type CategoryCascadeRowKind = 'follow' | 'all' | 'node';

export interface CategoryCascadeRow {
  rowId: string;
  /** 该行对应的树节点；「跟随」行为空串。 */
  nodeId: string;
  kind: CategoryCascadeRowKind;
  /** 行文本：短名或「全部」。 */
  name: string;
  /** 该行提交的原始 label（占位节点为空串）。 */
  label: string;
  hasChildren: boolean;
  selectable: boolean;
}

export interface CategoryCascadeColumn {
  /** 该列展开的父节点；首列为 null。 */
  parentId: string | null;
  rows: CategoryCascadeRow[];
}

export interface CascadeVirtualWindow {
  rowHeight: number;
  viewportHeight: number;
  overscan: number;
  /** 首个渲染行（含）。 */
  start: number;
  /** 末个渲染行的下一行（不含）。 */
  end: number;
  /** 已渲染区的顶部偏移。 */
  offsetTop: number;
  /** 整列的滚动高度。 */
  totalHeight: number;
}

export type CategoryCascadeIntent =
  | { type: 'ignore' }
  | { type: 'close' }
  | { type: 'move'; column: number; rowIndex: number }
  | { type: 'expand'; column: number; rowIndex: number }
  | { type: 'commit'; column: number; rowIndex: number };

interface ResolvedChain {
  industryId: string;
  ids: string[];
  key: string;
}

function textOf(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isDigits(value: string): boolean {
  return /^\d+$/u.test(value);
}

function composeCategoryKey(industryId: string, ids: readonly string[]): string {
  return ids.length ? `${industryId}/${ids.join('/')}` : industryId;
}

function categoryNodeId(industryId: string, ids: readonly string[]): string {
  return ids.length ? `${industryId}/${ids.join('/')}` : industryId;
}

/** categoryId 去掉末尾哨兵 0 即真实 ID 链；格式不符返回 null。 */
function idsFromCategoryId(raw: string): string[] | null {
  if (!raw) return null;
  const parts = raw.split(',').map((part: string) => part.trim());
  if (!parts.length) return null;
  if (parts.some((part: string) => !isDigits(part))) return null;
  return parts[parts.length - 1] === '0' ? parts.slice(0, -1) : parts;
}

function resolveChain(item: CategoryCascadeItem): ResolvedChain | null {
  const givenIndustryId = textOf(item.industryId);
  const rawKey = textOf(item.key);
  const rawCategoryId = textOf(item.categoryId);
  const keySegments = rawKey
    ? rawKey.split('/').map((part: string) => part.trim())
    : [];
  const keyUsable = keySegments.length > 0 && keySegments.every(isDigits);
  const industryId = givenIndustryId || (keyUsable ? keySegments[0] : '');
  // 既没有行业 ID 也没有可解析的 key：交给 label-only 单级叶节点。
  if (!industryId) return null;
  const fromCategory = idsFromCategoryId(rawCategoryId);
  const fromKey =
    keyUsable && keySegments[0] === industryId ? keySegments.slice(1) : null;
  // categoryId 优先，key 只做交叉核对与后备。
  const ids = fromCategory ?? fromKey;
  if (!ids) {
    if (rawCategoryId || rawKey) return null;
    // 只有行业 ID：按 root 合同（categoryId 为 0）处理。
    return { industryId, ids: [], key: industryId };
  }
  return { industryId, ids, key: composeCategoryKey(industryId, ids) };
}

export function isCategoryCascadeIndustrySummary(item: CategoryCascadeItem): boolean {
  return resolveChain(item)?.ids.length === 0;
}

function nodeRow(node: CategoryCascadeNode): CategoryCascadeRow {
  return {
    rowId: node.id,
    nodeId: node.id,
    kind: 'node',
    name: node.name || CATEGORY_CASCADE_PLACEHOLDER_NAME,
    label: node.selectable ? node.label : '',
    hasChildren: node.childIds.length > 0,
    selectable: node.selectable,
  };
}

function followRow(): CategoryCascadeRow {
  return {
    rowId: CATEGORY_CASCADE_FOLLOW_ROW_ID,
    nodeId: '',
    kind: 'follow',
    name: CATEGORY_CASCADE_FOLLOW_LABEL,
    label: '',
    hasChildren: false,
    selectable: true,
  };
}

function allRow(node: CategoryCascadeNode): CategoryCascadeRow {
  return {
    rowId: `${node.id}::all`,
    nodeId: node.id,
    kind: 'all',
    name: CATEGORY_CASCADE_ALL_NAME,
    // 每级「全部」都用该节点自己的原始 label 提交。
    label: node.label,
    hasChildren: false,
    selectable: node.selectable,
  };
}

export function buildCategoryCascadeTree(
  items: readonly CategoryCascadeItem[],
): CategoryCascadeTree {
  const nodes = new Map<string, CategoryCascadeNode>();
  const roots: string[] = [];

  const ensureRoot = (industryId: string): CategoryCascadeNode => {
    const existing = nodes.get(industryId);
    if (existing) return existing;
    const node: CategoryCascadeNode = {
      id: industryId,
      parentId: null,
      depth: 0,
      industryId,
      categoryId: '0',
      ids: [],
      key: industryId,
      name: '',
      label: '',
      placeholder: true,
      selectable: false,
      childIds: [],
    };
    nodes.set(industryId, node);
    roots.push(industryId);
    return node;
  };

  const ensureBranch = (
    industryId: string,
    ids: readonly string[],
    names: readonly string[],
  ): CategoryCascadeNode => {
    let current = ensureRoot(industryId);
    for (let depth = 1; depth <= ids.length; depth += 1) {
      const chain = ids.slice(0, depth);
      const id = categoryNodeId(industryId, chain);
      let node = nodes.get(id);
      if (!node) {
        const rawName = names[depth - 1];
        node = {
          id,
          parentId: current.id,
          depth,
          industryId,
          categoryId: [...chain, '0'].join(','),
          ids: chain,
          key: composeCategoryKey(industryId, chain),
          name: typeof rawName === 'string' ? rawName.trim() : '',
          label: '',
          placeholder: true,
          selectable: false,
          childIds: [],
        };
        nodes.set(id, node);
        current.childIds.push(id);
      }
      current = node;
    }
    return current;
  };

  for (const item of items) {
    const label = textOf(item.label);
    if (!label) continue;
    const names = Array.isArray(item.path) ? item.path : [];
    const chain = resolveChain(item);
    if (!chain) {
      // 兼容旧服务/旧测试：无 ID 的条目只能作为单级可选叶节点，保持原 label。
      const id = `label:${label}`;
      if (nodes.has(id)) continue;
      const node: CategoryCascadeNode = {
        id,
        parentId: null,
        depth: 0,
        industryId: '',
        categoryId: '',
        ids: [],
        key: '',
        name: label,
        label,
        placeholder: false,
        selectable: true,
        childIds: [],
      };
      nodes.set(id, node);
      roots.push(id);
      continue;
    }
    const target = ensureBranch(chain.industryId, chain.ids, names);
    // 重复 ID：保留首次出现的原始 label，不覆盖、不重复挂载。
    if (!target.placeholder) continue;
    const lastName = names.length ? names[names.length - 1] : '';
    target.label = label;
    target.name =
      textOf(item.name) ||
      (typeof lastName === 'string' ? lastName.trim() : '') ||
      target.name;
    target.key = chain.key;
    target.categoryId =
      chain.ids.length === 0 ? '0' : [...chain.ids, '0'].join(',');
    target.placeholder = false;
    target.selectable = chain.ids.length > 0;
  }

  return { roots, nodes };
}

export function categoryCascadeColumn(
  tree: CategoryCascadeTree,
  parentId: string | null,
): CategoryCascadeColumn {
  if (parentId === null) {
    const rows: CategoryCascadeRow[] = [followRow()];
    for (const id of tree.roots) {
      const node = tree.nodes.get(id);
      if (node && (node.selectable || node.childIds.length)) rows.push(nodeRow(node));
    }
    return { parentId: null, rows };
  }
  const parent = tree.nodes.get(parentId);
  if (!parent) return { parentId, rows: [] };
  const rows: CategoryCascadeRow[] = parent.depth > 0 ? [allRow(parent)] : [];
  for (const id of parent.childIds) {
    const child = tree.nodes.get(id);
    if (child) rows.push(nodeRow(child));
  }
  return { parentId, rows };
}

/** 只构建实际展开的列：首列 + 展开路径上每个有子级的节点各一列。 */
export function categoryCascadeColumns(
  tree: CategoryCascadeTree,
  expandedPath: readonly string[],
): CategoryCascadeColumn[] {
  const columns: CategoryCascadeColumn[] = [categoryCascadeColumn(tree, null)];
  for (const id of expandedPath) {
    const node = tree.nodes.get(id);
    if (!node || node.childIds.length === 0) break;
    columns.push(categoryCascadeColumn(tree, id));
  }
  return columns;
}

export function cascadeVirtualWindow(input: {
  rowCount: number;
  scrollTop: number;
  rowHeight?: number;
  viewportHeight?: number;
  overscan?: number;
}): CascadeVirtualWindow {
  const rowHeight =
    input.rowHeight && input.rowHeight > 0
      ? input.rowHeight
      : CATEGORY_CASCADE_ROW_HEIGHT;
  const viewportHeight =
    input.viewportHeight && input.viewportHeight > 0
      ? input.viewportHeight
      : CATEGORY_CASCADE_VIEWPORT_HEIGHT;
  const overscan =
    typeof input.overscan === 'number' && input.overscan >= 0
      ? Math.floor(input.overscan)
      : CATEGORY_CASCADE_OVERSCAN;
  const rowCount = Math.max(0, Math.floor(input.rowCount));
  const totalHeight = rowCount * rowHeight;
  if (rowCount === 0) {
    return {
      rowHeight,
      viewportHeight,
      overscan,
      start: 0,
      end: 0,
      offsetTop: 0,
      totalHeight: 0,
    };
  }
  const visibleRows = Math.ceil(viewportHeight / rowHeight);
  const scrollTop = Math.max(0, input.scrollTop);
  const maxStart = Math.max(0, rowCount - visibleRows);
  const start = Math.min(Math.max(0, Math.floor(scrollTop / rowHeight) - overscan), maxStart);
  // 任何目录长度下每列 DOM 行数都封顶在 可视行数 + 两侧 overscan。
  const end = Math.min(rowCount, start + visibleRows + overscan * 2);
  return {
    rowHeight,
    viewportHeight,
    overscan,
    start,
    end,
    offsetTop: start * rowHeight,
    totalHeight,
  };
}

/** 让指定行在列内可见所需的最小 scrollTop。 */
export function cascadeScrollTopForRow(input: {
  rowIndex: number;
  scrollTop: number;
  rowHeight?: number;
  viewportHeight?: number;
}): number {
  const rowHeight =
    input.rowHeight && input.rowHeight > 0
      ? input.rowHeight
      : CATEGORY_CASCADE_ROW_HEIGHT;
  const viewportHeight =
    input.viewportHeight && input.viewportHeight > 0
      ? input.viewportHeight
      : CATEGORY_CASCADE_VIEWPORT_HEIGHT;
  const scrollTop = Math.max(0, input.scrollTop);
  const rowTop = Math.max(0, Math.floor(input.rowIndex)) * rowHeight;
  if (rowTop < scrollTop) return rowTop;
  if (rowTop + rowHeight > scrollTop + viewportHeight) {
    return rowTop + rowHeight - viewportHeight;
  }
  return scrollTop;
}

function clampIndex(value: number, min: number, max: number): number {
  if (max < min) return min;
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(Math.floor(value), min), max);
}

export function cascadeKeyIntent(input: {
  key: string;
  column: number;
  rowIndex: number;
  columns: readonly CategoryCascadeColumn[];
}): CategoryCascadeIntent {
  const { columns } = input;
  if (input.key === 'Escape') return { type: 'close' };
  if (!columns.length) return { type: 'ignore' };
  const column = clampIndex(input.column, 0, columns.length - 1);
  const rows = columns[column].rows;
  if (!rows.length) return { type: 'ignore' };
  const rowIndex = clampIndex(input.rowIndex, 0, rows.length - 1);
  const row = rows[rowIndex];
  switch (input.key) {
    case 'ArrowDown':
      return { type: 'move', column, rowIndex: clampIndex(rowIndex + 1, 0, rows.length - 1) };
    case 'ArrowUp':
      return { type: 'move', column, rowIndex: clampIndex(rowIndex - 1, 0, rows.length - 1) };
    case 'Home':
      return { type: 'move', column, rowIndex: 0 };
    case 'End':
      return { type: 'move', column, rowIndex: rows.length - 1 };
    case 'ArrowLeft': {
      if (column === 0) return { type: 'ignore' };
      const parentId = columns[column].parentId;
      const parentRows = columns[column - 1].rows;
      const parentIndex = parentRows.findIndex(
        (candidate: CategoryCascadeRow) => candidate.nodeId === parentId,
      );
      return { type: 'move', column: column - 1, rowIndex: parentIndex >= 0 ? parentIndex : 0 };
    }
    case 'ArrowRight':
      return row.hasChildren && row.kind === 'node'
        ? { type: 'expand', column, rowIndex }
        : { type: 'ignore' };
    case 'Enter':
      if (row.kind === 'node' && row.hasChildren) {
        return { type: 'expand', column, rowIndex };
      }
      if (!row.selectable) return { type: 'ignore' };
      return { type: 'commit', column, rowIndex };
    default:
      return { type: 'ignore' };
  }
}

/** 当前展开路径的逐级短名，用于弹层显示路径。 */
export function cascadePathNames(
  tree: CategoryCascadeTree,
  expandedPath: readonly string[],
): string[] {
  const names: string[] = [];
  for (const id of expandedPath) {
    const node = tree.nodes.get(id);
    if (!node) break;
    names.push(node.name || CATEGORY_CASCADE_PLACEHOLDER_NAME);
  }
  return names;
}

/** 打开时定位到当前选中项所在行；找不到就用首行（跟随官方窗口当前类目）。 */
export function cascadeActiveRowForValue(
  column: CategoryCascadeColumn,
  value: string,
): number {
  if (!value) return 0;
  const index = column.rows.findIndex(
    (row: CategoryCascadeRow) =>
      row.kind !== 'follow' && row.selectable && row.label === value,
  );
  return index >= 0 ? index : 0;
}
