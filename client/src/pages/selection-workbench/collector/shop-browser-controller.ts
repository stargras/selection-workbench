// 新版罗盘店铺授权与采集的状态机。
//
// 只通过注入的 authenticated request 访问四个 shop-browser 接口，凭据由 adapter
// 内存持有；本模块不读取、不缓存、也不对外暴露连接口令。
// 状态来源只有服务端 /api/shop-browser/status：不从旧 accounts、类目下拉或占位名推断。
//
// 代次分域：状态查询只递增 queryRevision，open/confirm/collect 与连接变化、卸载
// 递增 businessRevision。背景轮询、停止检查或隐藏面板都不会作废在途采集。
import { parseCollectorImport } from './collector-import';
import { isCategoryCascadeIndustrySummary } from './category-cascade-model';
import {
  COLLECTOR_MAX_PAGE,
  COLLECTOR_MIN_PAGE,
  isCollectorWindow,
  type CollectorMetadata,
} from './collector-types';
import { collectionScopeNote, projectCollectionMetadata } from './collector-presentation';
import { isSpecificScheduleCategory } from './collection-schedule';
import { publishDataIngestion } from '../data-ingestion-bridge';
import {
  collectedCategoryKey,
  parseShopBrowserCategories,
  type ShopBrowserCategoryOption,
} from './shop-browser-categories';
import {
  SHOP_BROWSER_STATES,
  type ShopBrowserCollected,
  type ShopBrowserCollectRequest,
  type ShopBrowserSnapshot,
  type ShopBrowserState,
  type ShopBrowserStatus,
  type ShopBrowserTransport,
} from './shop-browser-types';

export const SHOP_BROWSER_STATUS_PATH = '/api/shop-browser/status';
export const SHOP_BROWSER_OPEN_PATH = '/api/shop-browser/open';
export const SHOP_BROWSER_CONFIRM_PATH = '/api/shop-browser/confirm';
export const SHOP_BROWSER_COLLECT_PATH = '/api/shop-browser/collect';
// 类目列表与旧账号旧类目共用同一个服务接口，但加载时机、失败处理与调用方完全独立。
export const SHOP_BROWSER_CATEGORIES_PATH = '/api/categories';
export const SHOP_BROWSER_POLL_INTERVAL_MS = 2000;
export const SHOP_BROWSER_COLLECT_TIMEOUT_MS = 30 * 60 * 1000;

export const SHOP_BROWSER_UNSUPPORTED_NOTICE =
  '当前本机服务未声明店铺浏览器能力（shopBrowser v1），无法使用新版店铺授权与采集；请升级本机服务。' +
  '已有可用店铺仍可按原有流程采集。';

const STATE_LABELS: Record<ShopBrowserState, string> = {
  idle: '未登录',
  waiting: '等待登录',
  detected: '已检测到店铺',
  authorized: '已授权',
};

// 采集结果的处理阶段：completed 只代表已取得结果，父页面导入完成后才算已载入。
export type ShopBrowserCollectOutcome =
  | 'idle'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ShopBrowserControllerOptions {
  supported: boolean;
  useLiveRankCatalog?: boolean;
  request: ShopBrowserTransport['request'];
  publish: (snapshot: ShopBrowserSnapshot) => void;
  pollIntervalMs?: number;
  collectTimeoutMs?: number;
}

export interface ShopBrowserController {
  setVisible: (visible: boolean) => void;
  open: () => Promise<void>;
  refresh: () => Promise<void>;
  stop: () => void;
  confirm: () => Promise<void>;
  // 类目加载失败后手动重试；与状态查询/业务操作代次互不影响。
  retryCategories: () => void;
  runCollect: (request: ShopBrowserCollectRequest, signal?: AbortSignal, historyShop?: string) => Promise<ShopBrowserCollected>;
  // 用户主动取消才中止采集；停止状态检查、隐藏面板与卸载之外的路径不调用。
  cancelCollect: () => void;
  isCollecting: () => boolean;
  // 父页面导入完成 / 导入失败：只有这里才发布已载入或导入错误。
  markImported: () => void;
  failImport: (message: string) => void;
  getCollectOutcome: () => ShopBrowserCollectOutcome;
  getSnapshot: () => ShopBrowserSnapshot;
  dispose: () => void;
}

function isShopBrowserState(value: unknown): value is ShopBrowserState {
  return typeof value === 'string' && (SHOP_BROWSER_STATES as readonly string[]).includes(value);
}

function isPlain(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function categoryConflict(expected: string, actual: string): Error {
  return new Error(
    `所选类目为「${expected.trim()}」，罗盘当前为「${actual.trim()}」；` +
      '本次结果不载入，工作台原数据已保留。',
  );
}

function requireMatchingCategory(expected: string, actual: string): void {
  if (!expected.trim() || !actual.trim()) return;
  if (collectedCategoryKey(expected) !== collectedCategoryKey(actual)) {
    throw categoryConflict(expected, actual);
  }
}

// 具体类目模式：服务必须回报实际采集类目，且每一处非空类目都要与所选一致。
function requireCollectedCategory(
  selected: string,
  actuals: readonly string[],
): void {
  const nonEmpty = actuals.map((value: string) => value.trim()).filter(Boolean);
  if (nonEmpty.length === 0) {
    throw new Error(
      `所选类目为「${selected.trim()}」，但服务未返回实际采集类目，无法核实本次结果；` +
        '本次结果不载入，工作台原数据已保留。',
    );
  }
  for (const actual of nonEmpty) {
    if (collectedCategoryKey(selected) !== collectedCategoryKey(actual)) {
      throw categoryConflict(selected, actual);
    }
  }
}

// 报告里的实际采集类目：只取非空 categoryName，不用所选值补造。
function reportCategoryNames(raw: unknown): string[] {
  if (!isPlain(raw)) return [];
  const metadata = raw.metadata;
  if (!isPlain(metadata)) return [];
  const reports = metadata.reports;
  if (!Array.isArray(reports)) return [];
  const names: string[] = [];
  for (const report of reports) {
    if (!isPlain(report)) continue;
    const name = report.categoryName;
    if (typeof name === 'string' && name.trim()) names.push(name.trim());
  }
  return names;
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  const text = typeof error === 'string' ? error.trim() : '';
  return text || '未知错误。';
}

function isAbortError(error: unknown): boolean {
  return isPlain(error) && error.name === 'AbortError';
}

// 非主动中止（父页面取消导入、数据批次失效）也必须给出可读原因，不能当作成功或静默取消。
function abortReason(error: unknown): string {
  const text = messageOf(error);
  const readable = /[\u4e00-\u9fa5]/.test(text) && text !== '本次结果已作废。';
  return readable ? text : '本次采集等待被中止，结果未载入。';
}

function abandoned(): DOMException {
  return new DOMException('本次结果已作废。', 'AbortError');
}

function combineSignals(primary: AbortSignal, secondary: AbortSignal): AbortSignal {
  const controller = new AbortController();
  if (primary.aborted || secondary.aborted) {
    controller.abort();
    return controller.signal;
  }
  const onAbort = (): void => controller.abort();
  primary.addEventListener('abort', onAbort, { once: true });
  secondary.addEventListener('abort', onAbort, { once: true });
  return controller.signal;
}

/** 外部 unknown 的严格校验：四态、字符串字段、page 为 null 或正整数。 */
export function parseShopBrowserStatus(value: unknown): ShopBrowserStatus {
  if (!isPlain(value)) throw new Error('本机服务返回的店铺状态格式无效。');
  if (!isShopBrowserState(value.state)) {
    throw new Error('本机服务返回的店铺状态不在约定范围内（idle/waiting/detected/authorized）。');
  }
  if (typeof value.shopName !== 'string') throw new Error('本机服务返回的店铺名称字段无效。');
  if (typeof value.category !== 'string') throw new Error('本机服务返回的行业类目字段无效。');
  if (typeof value.windowKey !== 'string') throw new Error('本机服务返回的店铺窗口字段无效。');
  const rawPage = value.page;
  let page: number | null;
  if (rawPage === undefined || rawPage === null) page = null;
  else if (typeof rawPage === 'number' && Number.isInteger(rawPage) && rawPage > 0) {
    page = rawPage;
  } else throw new Error('本机服务返回的店铺页码无效（需为 null 或正整数）。');
  const status: ShopBrowserStatus = {
    state: value.state,
    shopName: value.shopName.trim(),
    category: value.category.trim(),
    windowKey: value.windowKey.trim(),
    page,
  };
  // 空店名不能作为已授权依据。
  if (status.state === 'authorized' && !status.shopName) {
    throw new Error('本机服务报告已授权，但没有返回店铺名称；请重新确认授权。');
  }
  return status;
}

export function validateShopBrowserCollectRequest(
  request: ShopBrowserCollectRequest,
): ShopBrowserCollectRequest {
  if (!isPlain(request)) throw new Error('请选择采集窗口与本次页数。');
  const windowKey = request.windowKey;
  if (typeof windowKey !== 'string' || !isCollectorWindow(windowKey)) {
    throw new Error('采集窗口无效，请选择实时、昨日、近 7 天或近 30 天。');
  }
  const maxPages = request.maxPages;
  if (
    typeof maxPages !== 'number' ||
    !Number.isInteger(maxPages) ||
    maxPages < COLLECTOR_MIN_PAGE ||
    maxPages > COLLECTOR_MAX_PAGE
  ) {
    throw new Error(`本次页数需为第 ${COLLECTOR_MIN_PAGE}–${COLLECTOR_MAX_PAGE} 页的整数。`);
  }
  // 具体类目按完整 label 提交；留空表示跟随官方窗口当前类目，字段整体省略。
  const rawCategory = request.category;
  if (rawCategory === undefined || rawCategory === null) {
    return { windowKey, maxPages };
  }
  if (typeof rawCategory !== 'string') {
    throw new Error('采集类目无效，请重新选择类目。');
  }
  const category = rawCategory.trim();
  return category ? { windowKey, maxPages, category } : { windowKey, maxPages };
}

export function createShopBrowserController(
  options: ShopBrowserControllerOptions,
): ShopBrowserController {
  const { supported, request, publish } = options;
  const pollIntervalMs = options.pollIntervalMs ?? SHOP_BROWSER_POLL_INTERVAL_MS;
  const collectTimeoutMs = options.collectTimeoutMs ?? SHOP_BROWSER_COLLECT_TIMEOUT_MS;

  let snapshotStatus: ShopBrowserStatus | null = null;
  let stale = true;
  let busy: ShopBrowserSnapshot['busy'] = null;
  let error = '';
  let notice = supported ? '正在检查罗盘店铺状态…' : SHOP_BROWSER_UNSUPPORTED_NOTICE;
  let loaded = false;

  let visible = false;
  let stopped = false;
  let disposed = false;
  let pollTimer: number | null = null;
  let statusAbort: AbortController | null = null;
  let statusInFlight = false;
  let collectAbort: AbortController | null = null;
  // 只有用户点「取消等待」才置 true；父页面中止、超时等一律按失败展示原因。
  let cancelRequested = false;
  // 状态查询代次：只作废迟到的状态响应，状态轮询不参与业务操作作废。
  let queryRevision = 0;
  // 业务操作代次：open/confirm/collect、连接变化与卸载共用。
  let businessRevision = 0;
  let collectOutcome: ShopBrowserCollectOutcome = 'idle';
  // 类目列表自带中止器与代次：不受状态查询、业务操作与停止检查影响，也不会作废采集。
  let categories: ShopBrowserCategoryOption[] = [];
  let categoriesLoading = false;
  let categoriesError = '';
  // 同一次连接内只尝试一次；成功即缓存，失败由 retryCategories 手动重试。
  let categoriesRequested = false;
  let categoriesAbort: AbortController | null = null;
  let categoriesRevision = 0;
  // 本会话已确认（或首次恢复）的店铺；null 表示当前不具备采集资格。
  let authorizedShop: string | null = null;
  // 观察到切店或退出后必须重新主动确认，不接受新的 authorized 自动恢复。
  let observedLoss = false;

  function effectiveStatus(): ShopBrowserStatus | null {
    if (!snapshotStatus) return null;
    if (
      snapshotStatus.state === 'authorized' &&
      (authorizedShop === null || authorizedShop !== snapshotStatus.shopName)
    ) {
      return { ...snapshotStatus, state: 'detected' };
    }
    return snapshotStatus;
  }

  function buildSnapshot(): ShopBrowserSnapshot {
    return {
      connected: true,
      supported,
      status: effectiveStatus(),
      stale,
      checking: statusInFlight,
      polling: pollTimer !== null || statusInFlight,
      busy,
      error,
      notice,
      loaded,
      categories,
      categoriesLoading,
      categoriesError,
    };
  }

  function emit(): void {
    if (disposed) return;
    publish(buildSnapshot());
  }

  function describeState(next: ShopBrowserStatus): string {
    const categoryHint = next.category
      ? ''
      : ' 当前未返回行业类目；请在官方窗口选择行业后刷新。';
    switch (next.state) {
      case 'idle':
        return '罗盘官方登录窗口尚未登录店铺；点「打开罗盘官方登录窗口」启动专用窗口。';
      case 'waiting':
        return '正在等待官方窗口完成登录；登录后会自动刷新店铺状态。';
      case 'detected':
        return next.shopName
          ? `检测到店铺「${next.shopName}」，请点击「授权此店铺」完成绑定。${categoryHint}`
          : '已打开登录窗口，但尚未返回店铺名称；请在官方窗口完成登录后刷新。';
      case 'authorized':
        return `已授权店铺「${next.shopName}」。`;
    }
  }

  function applyStatus(next: ShopBrowserStatus): void {
    const previous = authorizedShop;
    snapshotStatus = next;
    stale = false;
    error = '';
    if (next.state === 'authorized') {
      if (previous === null) {
        if (observedLoss) {
          notice = `检测到店铺「${next.shopName}」重新登录；请点击「授权此店铺」重新确认后再采集。`;
          return;
        }
        authorizedShop = next.shopName;
        notice = `已恢复服务端记录的授权店铺「${next.shopName}」；退出登录或切换店铺后需重新确认。`;
        return;
      }
      if (previous === next.shopName) {
        notice = `已授权店铺「${next.shopName}」。`;
        return;
      }
      authorizedShop = null;
      observedLoss = true;
      notice = `检测到店铺已切换为「${next.shopName}」；请点击「授权此店铺」重新确认后再采集。`;
      return;
    }
    if (previous !== null) observedLoss = true;
    authorizedShop = null;
    notice = describeState(next);
  }

  function loadCategories(): Promise<void> {
    if (options.useLiveRankCatalog || !supported || disposed || categoriesLoading || categoriesRequested) {
      return Promise.resolve();
    }
    categoriesRequested = true;
    const run = ++categoriesRevision;
    const abort = new AbortController();
    categoriesAbort = abort;
    categoriesLoading = true;
    categoriesError = '';
    emit();
    return (async () => {
      try {
        const raw = await request<unknown>(SHOP_BROWSER_CATEGORIES_PATH, {
          signal: abort.signal,
        });
        if (disposed || run !== categoriesRevision) return;
        categories = parseShopBrowserCategories(raw);
        categoriesError = categories.length
          ? ''
          : '本机服务未返回可用类目；仍可跟随官方窗口当前类目采集，或重新载入类目。';
      } catch (caught) {
        if (disposed || run !== categoriesRevision || isAbortError(caught)) return;
        categories = [];
        categoriesError = `类目加载失败：${messageOf(caught)} 仍可跟随官方窗口当前类目采集，也可点「重新载入类目」重试。`;
      } finally {
        if (categoriesAbort === abort) categoriesAbort = null;
        if (run === categoriesRevision) {
          categoriesLoading = false;
          emit();
        }
      }
    })();
  }

  function retryCategories(): void {
    if (disposed || !supported || categoriesLoading) return;
    // 只作废自己的在途请求，不碰 queryRevision / businessRevision，因此不会作废在途采集。
    categoriesRevision += 1;
    categoriesAbort?.abort();
    categoriesAbort = null;
    categoriesRequested = false;
    categoriesLoading = false;
    void loadCategories();
  }

  function clearPollTimer(): void {
    if (pollTimer === null) return;
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }

  // 停止/隐藏只清理状态查询：不碰 collectAbort、不重置 stopped、不递增业务代次。
  function pauseStatusQueries(): void {
    clearPollTimer();
    queryRevision += 1;
    statusAbort?.abort();
    statusAbort = null;
    statusInFlight = false;
  }

  function schedulePoll(): void {
    if (disposed || !visible || stopped || !supported) return;
    if (busy !== null) return;
    if (pollTimer !== null) return;
    if (snapshotStatus && snapshotStatus.state === 'idle' && authorizedShop === null) return;
    pollTimer = window.setTimeout(() => {
      pollTimer = null;
      void pollTick();
    }, pollIntervalMs);
  }

  async function pollTick(): Promise<void> {
    if (disposed || !visible || stopped) return;
    // busy 期间不并发状态请求；业务操作结束时重新排一次，避免定时器丢失。
    if (busy !== null || statusInFlight) {
      schedulePoll();
      return;
    }
    await checkStatus({ silent: true });
    schedulePoll();
  }

  async function checkStatus(config: { silent: boolean }): Promise<void> {
    if (!supported || disposed) return;
    // 业务操作进行中不发起背景查询，避免状态响应与 open/confirm/collect 竞争。
    if (config.silent && busy !== null) return;
    const run = ++queryRevision;
    const abort = new AbortController();
    statusAbort = abort;
    statusInFlight = true;
    if (!config.silent) error = '';
    emit();
    try {
      const raw = await request<unknown>(SHOP_BROWSER_STATUS_PATH, { signal: abort.signal });
      if (disposed || run !== queryRevision) return;
      const next = parseShopBrowserStatus(raw);
      if (config.silent && collectOutcome === 'failed' && error && !stale &&
          next.state === 'authorized' && next.shopName === authorizedShop) {
        snapshotStatus = next;
      } else {
        applyStatus(next);
      }
    } catch (caught) {
      if (disposed || run !== queryRevision || isAbortError(caught)) return;
      const message = messageOf(caught);
      stale = true;
      error = message;
      notice = `店铺状态检查失败：${message} 已保留上次店铺信息，确认与采集暂不可用；请点「刷新店铺状态」重试。`;
      if (!config.silent) throw caught;
    } finally {
      if (statusAbort === abort) statusAbort = null;
      statusInFlight = false;
      emit();
    }
  }

  function setVisible(next: boolean): void {
    if (disposed) return;
    const value = next === true;
    // 幂等：同值不发请求、不复活已停止的轮询、不递增任何代次。
    if (visible === value) return;
    visible = value;
    if (!value) {
      pauseStatusQueries();
      emit();
      return;
    }
    if (!supported) {
      emit();
      return;
    }
    emit();
    // 首次可见即独立加载类目；与店铺状态轮询、停止标记和授权流程互不阻塞。
    void loadCategories().catch(() => undefined);
    if (stopped || statusInFlight) return;
    void checkStatus({ silent: true })
      .catch(() => undefined)
      .then(() => {
        schedulePoll();
      });
  }

  function stop(): void {
    if (disposed) return;
    stopped = true;
    pauseStatusQueries();
    notice = '已停止店铺状态检查；官方登录窗口与本机服务不受影响，点「刷新店铺状态」可重新检查。';
    emit();
  }

  async function refresh(): Promise<void> {
    if (disposed) return;
    if (!supported) throw new Error(SHOP_BROWSER_UNSUPPORTED_NOTICE);
    if (busy !== null) throw new Error('正在处理店铺操作，请等当前操作结束后再刷新状态。');
    if (statusInFlight) throw new Error('正在检查店铺状态，请稍候。');
    stopped = false;
    emit();
    try {
      await checkStatus({ silent: false });
    } finally {
      schedulePoll();
    }
  }

  async function open(): Promise<void> {
    if (!supported) throw new Error(SHOP_BROWSER_UNSUPPORTED_NOTICE);
    if (busy !== null) throw new Error('正在处理上一项店铺操作，请稍候。');
    pauseStatusQueries();
    const run = ++businessRevision;
    busy = 'open';
    error = '';
    notice = '已请求打开罗盘官方登录窗口；若浏览器拦截弹窗，请允许本站弹出窗口后重试。';
    emit();
    try {
      await request<unknown>(SHOP_BROWSER_OPEN_PATH, {
        method: 'POST',
        body: {},
        allowEmpty: true,
      });
      if (disposed || run !== businessRevision) return;
      stopped = false;
      notice = '罗盘官方窗口已打开/聚焦，请在该窗口完成店铺登录；登录后可点「刷新店铺状态」。';
    } catch (caught) {
      if (disposed || run !== businessRevision) return;
      const message = messageOf(caught);
      error = message;
      notice = `无法打开罗盘官方登录窗口：${message}`;
      throw caught;
    } finally {
      if (run === businessRevision) {
        busy = null;
        emit();
      }
    }
    if (!disposed && run === businessRevision) {
      await checkStatus({ silent: true }).catch(() => undefined);
      schedulePoll();
    }
  }

  async function confirm(): Promise<void> {
    if (!supported) throw new Error(SHOP_BROWSER_UNSUPPORTED_NOTICE);
    if (busy !== null) throw new Error('正在处理上一项店铺操作，请稍候。');
    if (stale) throw new Error('店铺状态已过期，请先刷新店铺状态，再确认授权。');
    const current = effectiveStatus();
    if (!current || current.state !== 'detected' || !current.shopName) {
      throw new Error('当前没有检测到可授权的店铺名称；请先在官方窗口完成登录并刷新。');
    }
    const shopName = current.shopName;
    pauseStatusQueries();
    const run = ++businessRevision;
    busy = 'confirm';
    error = '';
    notice = `正在授权店铺「${shopName}」…`;
    emit();
    try {
      await request<unknown>(SHOP_BROWSER_CONFIRM_PATH, {
        method: 'POST',
        body: { shopName },
        allowEmpty: true,
      });
      if (disposed || run !== businessRevision) return;
      // confirm 响应体未约定，不猜字段；以随后 status 为唯一依据。
      const next = parseShopBrowserStatus(await request<unknown>(SHOP_BROWSER_STATUS_PATH, {}));
      if (disposed || run !== businessRevision) return;
      if (next.state === 'authorized' && next.shopName === shopName) {
        snapshotStatus = next;
        stale = false;
        error = '';
        authorizedShop = next.shopName;
        observedLoss = false;
        notice = `已授权店铺「${shopName}」。`;
        return;
      }
      snapshotStatus = next;
      stale = false;
      authorizedShop = null;
      observedLoss = true;
      const actual = next.state === 'authorized' ? next.shopName : STATE_LABELS[next.state];
      const message = `已提交授权，但服务状态为「${actual}」，店铺「${shopName}」尚未确认授权；请核对官方窗口后重试。`;
      error = message;
      notice = message;
      throw new Error(message);
    } catch (caught) {
      if (disposed || run !== businessRevision) return;
      if (isAbortError(caught)) return;
      const message = messageOf(caught);
      if (error !== message) {
        error = message;
        notice = `授权未成功：${message} 请核对后重试。`;
      }
      throw caught;
    } finally {
      if (run === businessRevision) {
        busy = null;
        emit();
        schedulePoll();
      }
    }
  }

  function cancelCollect(): void {
    if (!collectAbort) return;
    cancelRequested = true;
    notice = '已取消前端等待；本机后台采集可能仍在进行，结果不会载入工作台。可稍后刷新店铺状态。';
    collectAbort.abort();
    emit();
  }

  function requireSameShop(next: ShopBrowserStatus, shopName: string, phase: string): void {
    if (next.state === 'authorized' && next.shopName === shopName) return;
    snapshotStatus = next;
    stale = false;
    authorizedShop = null;
    observedLoss = true;
    const actual = next.state === 'authorized' ? next.shopName : STATE_LABELS[next.state];
    throw new Error(
      next.state === 'authorized'
        ? `${phase}检测到店铺已切换为「${next.shopName}」，与已授权店铺「${shopName}」不一致；本次结果不载入，请重新确认授权后重试。`
        : `${phase}检测到店铺状态为「${actual}」，已不在已授权店铺「${shopName}」；本次结果不载入，请重新登录并确认授权后重试。`,
    );
  }

  async function runCollect(
    requestInput: ShopBrowserCollectRequest,
    signal?: AbortSignal,
    historyShop?: string,
  ): Promise<ShopBrowserCollected> {
    if (!supported) throw new Error(SHOP_BROWSER_UNSUPPORTED_NOTICE);
    const payload = validateShopBrowserCollectRequest(requestInput);
    if (busy !== null) throw new Error('正在处理上一项店铺操作，请稍候。');
    if (collectAbort) throw new Error('已有采集正在进行，请等待完成。');
    if (stale) throw new Error('店铺状态已过期，请先刷新店铺状态，确认当前店铺已授权后再采集。');
    const current = effectiveStatus();
    if (!current || current.state !== 'authorized' || !current.shopName) {
      throw new Error('当前店铺尚未完成授权确认，不能采集；请先检测并授权当前店铺。');
    }
    const selectedCategory = payload.category ?? '';
    const archiveOnly = historyShop !== undefined;
    if (archiveOnly && historyShop !== current.shopName) throw new Error('当前授权店铺与定时任务的店铺不同。');
    if (archiveOnly && !isSpecificScheduleCategory(selectedCategory)) throw new Error('定时任务必须指定一个行业类目。');
    if (selectedCategory && categories.some((item) =>
      item.label === selectedCategory && isCategoryCascadeIndustrySummary(item),
    )) {
      throw new Error('罗盘短视频榜不支持只按一级行业采集，请展开该行业并选择下一级类目。');
    }
    const shopName = current.shopName;
    pauseStatusQueries();
    const run = ++businessRevision;
    const abort = new AbortController();
    collectAbort = abort;
    cancelRequested = false;
    const combined = signal ? combineSignals(signal, abort.signal) : abort.signal;
    busy = archiveOnly ? 'history' : 'collect';
    if (!archiveOnly) {
      error = '';
      loaded = false;
      collectOutcome = 'idle';
      notice = `正在采集店铺「${shopName}」第 1–${payload.maxPages} 页短视频榜；采集从第一页开始，最长等待 30 分钟。`;
    }
    emit();
    // 留空即跟随官方窗口当前类目：不传 category、沿用原提交前/后类目核对。
    try {
      // 提交前再次核对：只对当前已授权店铺发起采集。
      const before = parseShopBrowserStatus(
        await request<unknown>(SHOP_BROWSER_STATUS_PATH, { signal: combined }),
      );
      if (disposed || run !== businessRevision) throw abandoned();
      requireSameShop(before, shopName, '提交前');
      snapshotStatus = before;
      let expectedCategory = '';
      if (!selectedCategory) {
        expectedCategory = before.category.trim();
        if (!expectedCategory) throw new Error('未读到官方窗口的当前行业类目，请在罗盘确认选择后再采集。');
      }
      const raw = await request<unknown>(SHOP_BROWSER_COLLECT_PATH, {
        method: 'POST',
        body: selectedCategory
          ? {
              windowKey: payload.windowKey,
              maxPages: payload.maxPages,
              category: selectedCategory,
            }
          : { windowKey: payload.windowKey, maxPages: payload.maxPages },
        signal: combined,
        timeoutMs: collectTimeoutMs,
      });
      if (disposed || run !== businessRevision) throw abandoned();
      // 采集结束后再次核对：期间切店/退出则不载入。
      const after = parseShopBrowserStatus(
        await request<unknown>(SHOP_BROWSER_STATUS_PATH, { signal: combined }),
      );
      if (disposed || run !== businessRevision) throw abandoned();
      requireSameShop(after, shopName, '采集结束后');
      snapshotStatus = after;
      if (archiveOnly && isCollectorWindow(after.windowKey) && after.windowKey !== payload.windowKey) {
        throw new Error('罗盘实际统计窗口与定时任务不一致，未写入历史。');
      }
      if (selectedCategory) {
        // 具体类目：status 与报告里的非空类目都必须与所选一致，缺失即无法核实，不用所选值补造。
        const reported = reportCategoryNames(raw);
        requireCollectedCategory(selectedCategory, [after.category, ...reported]);
        expectedCategory = after.category.trim() || reported[0] || '';
      } else {
        if (!after.category.trim()) throw new Error('采集结束时未读到官方窗口的类目，本次结果不载入。');
        requireMatchingCategory(expectedCategory, after.category);
      }
      const collected = normalizeCollected(raw, payload, expectedCategory || after.category, after.shopName);
      stale = false;
      authorizedShop = after.shopName;
      if (archiveOnly) return collected;
      error = '';
      collectOutcome = 'completed';
      // 只标记已取得结果：父页面真正 setData 完成前不得显示已载入。
      loaded = false;
      notice = `已取得店铺「${shopName}」第 1–${payload.maxPages} 页短视频榜结果，正在按原流程载入工作台…`;
      emit();
      // 采集阶段真实事实：已收到结果，但仍待父页面唯一 setData 链路载入。
      publishDataIngestion({
        branch: 'collect',
        phase: 'received',
        message: `已取得店铺「${shopName}」的采集结果，正在按原流程载入工作台。`,
      });
      return collected;
    } catch (caught) {
      if (archiveOnly || disposed || run !== businessRevision) throw caught;
      const userCancelled = cancelRequested;
      const aborted = combined.aborted || isAbortError(caught);
      loaded = false;
      if (userCancelled) {
        collectOutcome = 'cancelled';
        error = '';
        notice = '已取消前端等待；本机后台采集可能仍在进行，结果不会载入工作台。';
      } else if (aborted) {
        collectOutcome = 'failed';
        const message = abortReason(caught);
        error = message;
        notice = `采集结果未载入：${message} 工作台原数据已保留。`;
      } else {
        collectOutcome = 'failed';
        const message = messageOf(caught);
        error = message;
        notice = `采集未完成：${message} 工作台原数据已保留。`;
      }
      throw caught;
    } finally {
      // 只清理本次自己的句柄；迟到 finally 不得解锁或覆盖新操作。
      if (collectAbort === abort) collectAbort = null;
      if (run === businessRevision) {
        if (archiveOnly || collectOutcome !== 'completed') busy = null;
        emit();
      }
      schedulePoll();
    }
  }

  function markImported(): void {
    if (disposed) return;
    if (collectOutcome !== 'completed') return;
    busy = null;
    loaded = true;
    error = '';
    notice = '采集结果已载入工作台，可从首页的罗盘短视频榜查看本批数据。';
    emit();
    schedulePoll();
  }

  function failImport(message: string): void {
    if (disposed) return;
    if (collectOutcome === 'failed' || collectOutcome === 'cancelled') return;
    busy = null;
    loaded = false;
    collectOutcome = 'failed';
    const text = message.trim() || '工作台未能导入本次采集结果。';
    error = text;
    notice = `采集结果未载入：${text} 工作台原数据已保留。`;
    emit();
    schedulePoll();
  }

  function normalizeCollected(
    raw: unknown,
    payload: ShopBrowserCollectRequest,
    category: string,
    shopName: string,
  ): ShopBrowserCollected {
    if (!isPlain(raw)) throw new Error('本机服务未返回可用的采集结果。');
    if (raw.version !== 1) {
      throw new Error('采集结果版本不受支持（仅接受 version 1）；工作台原数据未更改。');
    }
    const metadata = raw.metadata;
    if (metadata !== undefined && metadata !== null && !isPlain(metadata)) {
      throw new Error('采集结果 metadata 必须是对象；工作台原数据未更改。');
    }
    if (isPlain(metadata) && metadata.complete === false) {
      throw new Error('本次采集未完整完成（metadata.complete=false）；工作台原数据已保留。');
    }
    const label = typeof raw.name === 'string' && raw.name.trim() ? raw.name : '';
    // 只做结构归一，不复用本机服务源码，也不补造类目/窗口/指标。
    const imported = parseCollectorImport(JSON.stringify(raw), label);
    const detail = (isPlain(metadata) ? metadata : {}) as CollectorMetadata;
    let resultCategory = category;
    if (Array.isArray(detail.reports)) {
      for (const report of detail.reports) {
        if (isPlain(report) && typeof report.categoryName === 'string' && report.categoryName.trim()) {
          requireMatchingCategory(resultCategory, report.categoryName);
          resultCategory = report.categoryName.trim();
        }
      }
    }
    const projected = projectCollectionMetadata(detail);
    return {
      name: imported.name,
      csv: imported.csv,
      collection: {
        source: 'compass',
        categoryKey: '',
        categoryLabel: resultCategory,
        windows: [payload.windowKey],
        date: projected.date || (typeof detail.date === 'string' ? detail.date : ''),
        finishedAt:
          projected.finishedAt ||
          (typeof detail.finishedAt === 'string' ? detail.finishedAt : ''),
        scopeNote: collectionScopeNote(detail),
        // 已核实店铺名优先；其余只保留真实白名单字段，不复制任意 metadata。
        metadata: { ...projected, shopName: projected.shopName || shopName },
      },
    };
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    queryRevision += 1;
    businessRevision += 1;
    clearPollTimer();
    statusAbort?.abort();
    statusAbort = null;
    statusInFlight = false;
    collectAbort?.abort();
    collectAbort = null;
    categoriesRevision += 1;
    categoriesAbort?.abort();
    categoriesAbort = null;
    categoriesLoading = false;
    busy = null;
    collectOutcome = 'idle';
  }

  return {
    setVisible,
    open,
    refresh,
    stop,
    confirm,
    retryCategories,
    runCollect,
    cancelCollect,
    isCollecting: () => busy === 'collect' || collectAbort !== null,
    markImported,
    failImport,
    getCollectOutcome: () => collectOutcome,
    getSnapshot: buildSnapshot,
    dispose,
  };
}
