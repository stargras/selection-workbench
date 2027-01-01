// 新版店铺浏览器的类目选项：提交值始终是服务返回的完整 label。
//
// 服务返回形如 { version, categories: [{ label, key, industryId, categoryId, name, path }] }；
// 分组取第一个「/」前的一级行业，去重后保留服务返回顺序。只有 key 符合真实 ID 合同
// （`industryId` 或 `industryId/路径ID/…`）时才保留 ID 元数据，供级联选择器按 ID 建树；
// 没有 ID 的历史条目仍按完整 label 作为单级选项。
export interface ShopBrowserCategoryOption {
  label: string;
  group: string;
  // 真实服务的 ID 元数据（可选）：旧服务或只有 label 的条目不会出现这些字段。
  key?: string;
  industryId?: string;
  categoryId?: string;
  name?: string;
  path?: string[];
}

/** 真实 ID 合同里的 key：`industryId` 或 `industryId/路径ID/…`。 */
const CATEGORY_KEY_PATTERN = /^\d+(?:\/\d+)*$/u;

interface ShopBrowserCategoryMetadata {
  key: string;
  industryId: string;
  categoryId: string;
  name: string;
  path: string[];
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function collectedCategoryKey(value: string): string {
  return value.trim().replace(/\s+\/\s+全部$/u, '').trim();
}

// 只有 key 形如真实 ID 合同、且 industryId/categoryId 都可用时才带上 ID 元数据；
// 其余历史写法（随便填的 key）按 label-only 处理，不参与按 ID 建树。
function readMetadata(
  item: Record<string, unknown>,
): ShopBrowserCategoryMetadata | null {
  const key = readText(item.key);
  const industryId = readText(item.industryId);
  const categoryId = readText(item.categoryId);
  if (!key || !CATEGORY_KEY_PATTERN.test(key)) return null;
  if (!/^\d+$/u.test(industryId) || !/^\d+(?:,\d+)*$/u.test(categoryId)) {
    return null;
  }
  // 路径名与 ID 链逐项对齐，空名保留占位，不压缩数组。
  const path = Array.isArray(item.path)
    ? item.path.map((part: unknown) => readText(part))
    : [];
  return {
    key,
    industryId,
    categoryId,
    name: readText(item.name),
    path,
  };
}

export interface ShopBrowserCategoryGroup {
  label: string;
  items: ShopBrowserCategoryOption[];
}

const SEPARATOR = '/';

/** 一级行业：第一个「/」之前的片段；没有分隔符时整条 label 作分组。 */
export function shopBrowserCategoryGroup(label: string): string {
  const index = label.indexOf(SEPARATOR);
  const head = (index < 0 ? label : label.slice(0, index)).trim();
  return head || label.trim();
}

/** 严格解析：非对象或缺少 categories 数组时抛错；单项缺 label 只跳过该项。 */
export function parseShopBrowserCategories(
  value: unknown,
): ShopBrowserCategoryOption[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('本机服务返回的类目数据格式无效。');
  }
  const raw = (value as { categories?: unknown }).categories;
  if (!Array.isArray(raw)) {
    throw new Error('本机服务未返回 categories 类目数组。');
  }
  const seenLabels = new Set<string>();
  const seenIds = new Set<string>();
  const options: ShopBrowserCategoryOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const label = record.label;
    if (typeof label !== 'string') continue;
    const text = label.trim();
    if (!text) continue;
    const group = shopBrowserCategoryGroup(text);
    const metadata = readMetadata(record);
    if (!metadata) {
      // label-only：沿用旧行为，按完整 label 去重，只作单级可选叶节点。
      if (seenLabels.has(text)) continue;
      seenLabels.add(text);
      options.push({ label: text, group });
      continue;
    }
    // 同名不同 ID 是不同节点，只按 ID 去重。
    if (seenIds.has(metadata.key)) continue;
    seenIds.add(metadata.key);
    options.push({ label: text, group, ...metadata });
  }
  return options;
}

/** 按一级行业分组，组与组内顺序都沿用服务返回顺序。 */
export function groupShopBrowserCategories(
  items: readonly ShopBrowserCategoryOption[],
): ShopBrowserCategoryGroup[] {
  const groups = new Map<string, ShopBrowserCategoryGroup>();
  for (const item of items) {
    const existing = groups.get(item.group);
    if (existing) existing.items.push(item);
    else groups.set(item.group, { label: item.group, items: [item] });
  }
  return [...groups.values()];
}

export interface RankCategoryOption {
  name: string;
  hasChildren: boolean;
}

export function parseRankCategoryChildren(
  raw: unknown, windowKey: string, path: readonly string[],
): RankCategoryOption[] {
  const invalid = () => new Error('罗盘目录响应与当前统计窗口或类目路径不一致，请重试。');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid();
  const result = raw as Record<string, unknown>;
  if (result.version !== 1 || result.source !== 'compass-short-video' ||
      result.windowKey !== windowKey || !Array.isArray(result.path) ||
      result.path.length !== path.length || result.path.some((part, index) => part !== path[index]) ||
      !Array.isArray(result.children)) throw invalid();
  const seen = new Set<string>();
  return result.children.map((child: unknown) => {
    if (!child || typeof child !== 'object' || Array.isArray(child)) throw invalid();
    const { name, hasChildren } = child as Record<string, unknown>;
    if (typeof name !== 'string' || !name || name !== name.trim() || /[\r\n]/u.test(name) ||
        name.includes(' / ') || seen.has(name) || typeof hasChildren !== 'boolean') throw invalid();
    seen.add(name);
    return { name, hasChildren };
  });
}

const rankCacheTtlMs = 15 * 60 * 1000;
const rankCacheMaxColumns = 200;

export function createRankCategoryCache(now = Date.now) {
  const entries = new Map<string, { windowKey: string; expires: number; children: RankCategoryOption[] }>();
  const keyOf = (windowKey: string, path: readonly string[]) => JSON.stringify([windowKey, path]);
  return {
    get(windowKey: string, path: readonly string[]) {
      const key = keyOf(windowKey, path);
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.expires <= now()) {
        entries.delete(key);
        return undefined;
      }
      return entry.children;
    },
    put(windowKey: string, path: readonly string[], children: RankCategoryOption[]) {
      const key = keyOf(windowKey, path);
      entries.delete(key);
      entries.set(key, { windowKey, expires: now() + rankCacheTtlMs, children });
      if (entries.size > rankCacheMaxColumns) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
    },
    clear(windowKey?: string) {
      if (windowKey === undefined) {
        entries.clear();
      } else {
        for (const [key, entry] of entries) if (entry.windowKey === windowKey) entries.delete(key);
      }
    },
  };
}
