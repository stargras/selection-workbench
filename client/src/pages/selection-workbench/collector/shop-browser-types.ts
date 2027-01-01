import type { CollectionSource } from './collector-presentation';
import type { CollectorWindow } from './collector-types';
import type { RankCategoryOption, ShopBrowserCategoryOption } from './shop-browser-categories';

export const SHOP_BROWSER_STATES = ['idle', 'waiting', 'detected', 'authorized'] as const;
export type ShopBrowserState = (typeof SHOP_BROWSER_STATES)[number];

export interface ShopBrowserStatus {
  state: ShopBrowserState;
  shopName: string;
  category: string;
  windowKey: string;
  page: number | null;
}

export interface ShopBrowserCollectRequest {
  windowKey: CollectorWindow;
  maxPages: number;
  // 具体类目的完整 label；留空表示跟随官方窗口当前类目，提交时省略该字段。
  category?: string;
}

export interface ShopBrowserCollected {
  name: string;
  csv: string;
  collection: CollectionSource;
}

export interface ShopBrowserSnapshot {
  connected: boolean;
  supported: boolean;
  status: ShopBrowserStatus | null;
  stale: boolean;
  checking: boolean;
  polling: boolean;
  busy: 'open' | 'confirm' | 'collect' | 'history' | null;
  error: string;
  notice: string;
  loaded: boolean;
  // 独立于店铺状态的类目选项：GET /api/categories，按连接缓存一次。
  categories: ShopBrowserCategoryOption[];
  categoriesLoading: boolean;
  categoriesError: string;
}

export interface ShopBrowserActions {
  setVisible: (visible: boolean) => void;
  open: () => Promise<void>;
  refresh: () => Promise<void>;
  stop: () => void;
  confirm: () => Promise<void>;
  collect: (request: ShopBrowserCollectRequest) => Promise<void>;
  collectForHistory?: (request: ShopBrowserCollectRequest, shopName: string, signal: AbortSignal) => Promise<ShopBrowserCollected>;
  peekRankCategoryChildren?: (windowKey: CollectorWindow, path: readonly string[]) => RankCategoryOption[] | undefined;
  clearRankCategoryCache?: (windowKey: CollectorWindow) => void;
  readRankCategoryChildren?: (windowKey: CollectorWindow, path: string[], signal: AbortSignal) => Promise<RankCategoryOption[]>;
  retryCategories: () => void;
  cancelCollect: () => void;
}

export interface ShopBrowserRequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  allowEmpty?: boolean;
}

export interface ShopBrowserTransport {
  request: <T>(path: string, options?: ShopBrowserRequestOptions) => Promise<T>;
}
