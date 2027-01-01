// Pure five-step ingestion model driven by real connection and import states.
import type { ShopBrowserSnapshot } from './collector/shop-browser-types.ts';
import type { DataIngestionSnapshot } from './data-ingestion-bridge.ts';

export type IngestionStepState =
  | 'pending'
  | 'active'
  | 'done'
  | 'failed'
  | 'cancelled';

export interface IngestionStep {
  key: string;
  label: string;
  state: IngestionStepState;
  detail: string;
  next: string;
}

const step = (
  key: string,
  label: string,
  state: IngestionStepState,
  detail: string,
  next: string,
): IngestionStep => ({ key, label, state, detail, next });

const shopNameOf = (shop: ShopBrowserSnapshot): string =>
  typeof shop.status?.shopName === 'string' ? shop.status.shopName.trim() : '';

export function shopAuthorized(shop: ShopBrowserSnapshot): boolean {
  return (
    shop.connected === true &&
    shop.supported === true &&
    shop.stale !== true &&
    shop.status?.state === 'authorized' &&
    !!shopNameOf(shop)
  );
}

function serviceStep(shop: ShopBrowserSnapshot): IngestionStep {
  if (shop.connected)
    return step(
      'service',
      '准备服务',
      'done',
      '已连接本机选品罗盘服务。',
      '下一步：连接官方工作台窗口。',
    );
  return step(
    'service',
    '准备服务',
    shop.checking ? 'active' : 'pending',
    shop.checking
      ? '正在检查本机服务…'
      : shop.error
        ? `本机服务未确认：${shop.error}`
        : '尚未确认本机服务已启动。',
    '下载并启动选品罗盘本机服务（v1.1.1），再点“检查连接”。',
  );
}

function connectStep(shop: ShopBrowserSnapshot): IngestionStep {
  if (shop.busy === 'open')
    return step(
      'connect',
      '连接工作台',
      'active',
      '正在打开官方工作台窗口…',
      '在打开的窗口中登录并停留，等待状态回传。',
    );
  if (!shop.connected)
    return step(
      'connect',
      '连接工作台',
      'pending',
      '本机服务未连接，工作台连接待核。',
      '先完成准备服务，再连接工作台。',
    );
  return step(
    'connect',
    '连接工作台',
    'done',
    shop.supported
      ? '已连接官方浏览器工作台。'
      : '已连接本机服务；当前服务未提供店铺浏览器（v1）能力。',
    shop.supported
      ? '下一步：检测店铺并确认授权。'
      : '更新本机服务到包含店铺浏览器的版本后再继续。',
  );
}

function authorizeStep(shop: ShopBrowserSnapshot): IngestionStep {
  if (!shop.connected)
    return step(
      'authorize',
      '授权店铺',
      'pending',
      '本机服务未连接，无法授权店铺。',
      '先完成准备服务与工作台连接。',
    );
  if (!shop.supported)
    return step(
      'authorize',
      '授权店铺',
      'pending',
      '当前服务未提供店铺浏览器（v1）能力，授权状态待核。',
      '更新本机服务后再检测店铺。',
    );
  if (shop.stale)
    return step(
      'authorize',
      '授权店铺',
      'pending',
      '店铺授权信息已过期，需重新确认。',
      '重新检测并确认当前店铺。',
    );
  if (shop.busy === 'confirm' || shop.status?.state === 'detected' || shop.status?.state === 'waiting')
    return step(
      'authorize',
      '授权店铺',
      'active',
      '正在等待确认当前店铺授权…',
      '在官方窗口确认店铺后回到此处。',
    );
  if (shopAuthorized(shop))
    return step(
      'authorize',
      '授权店铺',
      'done',
      `已授权店铺：${shopNameOf(shop)}`,
      '下一步：选择统计窗口后开始采集。',
    );
  return step(
    'authorize',
    '授权店铺',
    'pending',
    '尚未授权店铺。',
    '检测店铺并确认当前店铺授权。',
  );
}

function collectStep(
  shop: ShopBrowserSnapshot,
  importState: DataIngestionSnapshot,
  loaded: boolean,
): IngestionStep {
  const collectBranch = importState.branch === 'collect';
  if (shop.busy === 'collect')
    return step(
      'collect',
      '采集',
      'active',
      '正在等待本机服务返回采集结果；取消只停止前端等待。',
      '保持页面打开，等待采集返回。',
    );
  if (collectBranch && importState.phase === 'failed')
    return step(
      'collect',
      '采集',
      'failed',
      importState.message || '本次采集失败，工作台原数据保留。',
      '重试采集，或改用 CSV 独立导入。',
    );
  if (collectBranch && importState.phase === 'cancelled')
    return step(
      'collect',
      '采集',
      'cancelled',
      '已取消前端等待；本机任务不因此终止，工作台原数据保留。',
      '需要时重新采集。',
    );
  if (collectBranch && importState.phase === 'working')
    return step(
      'collect',
      '采集',
      'active',
      '已开始采集，等待本机返回结果。',
      '不要关闭页面，等待采集返回。',
    );
  if ((collectBranch && importState.phase === 'received') || loaded)
    return step(
      'collect',
      '采集',
      'done',
      loaded ? '采集结果已载入工作台。' : '已取得采集结果，尚未载入工作台。',
      loaded ? '下一步：设置筛选条件并生成推荐。' : '正在解析并载入工作台。',
    );
  if (!collectBranch)
    return step(
      'collect',
      '采集',
      'pending',
      '当前为 CSV 导入分支，不经本机采集。',
      '按 CSV 步骤导入数据。',
    );
  return step(
    'collect',
    '采集',
    'pending',
    '尚未开始采集。',
    shopAuthorized(shop) ? '选择统计窗口后开始采集。' : '先完成店铺授权。',
  );
}

function loadStep(
  importState: DataIngestionSnapshot,
  loaded: boolean,
): IngestionStep {
  const collectBranch = importState.branch === 'collect';
  if (loaded)
    return step(
      'load',
      '载入完成',
      'done',
      '数据已载入工作台，可作为当前生成快照。',
      '下一步：设置筛选条件并生成推荐。',
    );
  if (!collectBranch)
    return step(
      'load',
      '载入完成',
      'pending',
      'CSV 导入分支；载入状态请查看 CSV 步骤。',
      '按 CSV 步骤导入数据。',
    );
  if (importState.phase === 'received')
    return step(
      'load',
      '载入完成',
      'active',
      '采集已返回，正在载入工作台…',
      '等待载入完成后本步才完成。',
    );
  if (importState.phase === 'failed')
    return step(
      'load',
      '载入完成',
      'pending',
      '采集失败，未发生载入；工作台原数据保留。',
      '再次采集成功并载入后本步才完成。',
    );
  if (importState.phase === 'cancelled')
    return step(
      'load',
      '载入完成',
      'pending',
      '已取消，未发生载入；工作台原数据保留。',
      '重新采集并载入后本步才完成。',
    );
  return step(
    'load',
    '载入完成',
    'pending',
    '等待采集返回后载入工作台。',
    '采集返回不等于载入成功，需等本步完成。',
  );
}

export function buildIngestionSteps(
  shop: ShopBrowserSnapshot,
  importState: DataIngestionSnapshot,
): IngestionStep[] {
  const loaded =
    shop.loaded === true ||
    (importState.branch === 'collect' && importState.phase === 'loaded');
  return [
    serviceStep(shop),
    connectStep(shop),
    authorizeStep(shop),
    collectStep(shop, importState, loaded),
    loadStep(importState, loaded),
  ];
}

export const CSV_INGESTION_STEP_KEYS = [
  'csv-file',
  'csv-parse',
  'csv-load',
] as const;
export type CsvIngestionStepKey = (typeof CSV_INGESTION_STEP_KEYS)[number];

/** CSV keeps its own branch: it never completes the five collect steps. */
export function buildCsvIngestionSteps(
  importState: DataIngestionSnapshot,
): IngestionStep[] {
  const csv = importState.branch === 'csv';
  const phase = csv ? importState.phase : 'idle';
  const failure = importState.message || 'CSV 导入失败，工作台原数据保留。';
  return [
    step(
      'csv-file',
      '选择 CSV 文件',
      phase === 'failed'
        ? 'failed'
        : phase === 'cancelled'
          ? 'cancelled'
          : phase === 'working'
            ? 'active'
            : phase === 'received' || phase === 'awaiting-confirmation' || phase === 'loaded'
              ? 'done'
              : 'pending',
      phase === 'failed'
        ? failure
        : phase === 'cancelled'
          ? '已取消本次 CSV 导入，工作台原数据保留。'
          : phase === 'working'
            ? '正在读取 CSV 文件…'
            : phase === 'received' || phase === 'awaiting-confirmation' || phase === 'loaded'
              ? 'CSV 文件已读取。'
              : '尚未选择 CSV 文件。',
      '选择本机 CSV 文件开始导入。',
    ),
    step(
      'csv-parse',
      '解析数据',
      phase === 'failed'
        ? 'failed'
        : phase === 'cancelled'
          ? 'cancelled'
          : phase === 'working'
            ? 'active'
            : phase === 'received' || phase === 'awaiting-confirmation' || phase === 'loaded'
              ? 'done'
              : 'pending',
      phase === 'failed'
        ? failure
        : phase === 'cancelled'
          ? '已取消，未继续解析。'
          : phase === 'working'
            ? '正在解析 CSV 行与窗口字段…'
            : phase === 'received' || phase === 'awaiting-confirmation' || phase === 'loaded'
              ? '解析完成。'
              : '等待选择文件。',
      '解析完成后再写入工作台。',
    ),
    step(
      'csv-load',
      '载入工作台',
      phase === 'loaded'
        ? 'done'
        : phase === 'failed'
          ? 'failed'
          : phase === 'cancelled'
            ? 'cancelled'
            : phase === 'received'
              ? 'active'
              : 'pending',
      phase === 'loaded'
        ? 'CSV 数据已载入工作台，可作为当前生成快照。'
        : phase === 'failed'
          ? failure
          : phase === 'cancelled'
            ? '已取消，未载入工作台。'
            : phase === 'awaiting-confirmation'
              ? importState.message || '解析完成，等待确认载入；工作台原数据不变。'
              : phase === 'received'
                ? '解析完成，正在写入工作台…'
                : '等待解析完成。',
      phase === 'loaded'
        ? '下一步：设置筛选条件并生成推荐。'
        : phase === 'awaiting-confirmation'
          ? '下一步：核对预览后点击“确认载入”。'
          : '载入成功后才算完成本次导入。',
    ),
  ];
}
