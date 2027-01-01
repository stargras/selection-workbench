import type { CollectorWindow } from './collector-types';
import realtimeRankSnapshot from './compass-short-video-realtime';
import { parseRankCategoryChildren, type RankCategoryOption } from './shop-browser-categories';

const SOURCE = 'compass-short-video';
const MAX_ROWS = 20000;
const MAX_DEPTH = 8;
const storageKey = (windowKey: CollectorWindow) => 'workbench.rank-category-snapshot.v1.' + windowKey;

type SnapshotColumn = { path: string[]; children: RankCategoryOption[] };

type RankCategorySnapshot = {
  version: 1;
  source: typeof SOURCE;
  windowKey: CollectorWindow;
  capturedAt: string;
  columns: SnapshotColumn[];
};

export interface RankCategoryDirectory {
  readonly columns: ReadonlyMap<string, readonly RankCategoryOption[]>;
  readonly capturedAt: string;
  readonly builtIn?: true;
  readonly leafCount: number;
  readonly leafLabels: ReadonlySet<string>;
}

export interface RankCategorySyncProgress {
  processed: number;
  queued: number;
  retrying?: boolean;
}

const invalid = () => new Error('罗盘类目快照不完整或与当前统计窗口不一致。');

function verifyColumn(windowKey: CollectorWindow, path: string[], children: unknown) {
  return parseRankCategoryChildren({ version: 1, source: SOURCE, windowKey, path, children }, windowKey, path);
}

function appendChildren(queue: string[][], path: string[], children: readonly RankCategoryOption[]) {
  for (const child of children) {
    if (!child.hasChildren) continue;
    const next = [...path, child.name];
    if (next.length > MAX_DEPTH || next.join(' / ').length > 100 || queue.length >= MAX_ROWS) throw invalid();
    queue.push(next);
  }
}

function inspectCapturedColumns(raw: unknown, windowKey: CollectorWindow) {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_ROWS) throw invalid();
  const queue: string[][] = [[]];
  const columns: SnapshotColumn[] = [];
  let rowCount = 0;
  for (const [index, rawColumn] of raw.entries()) {
    const path = queue[index];
    if (!path || !rawColumn || typeof rawColumn !== 'object' ||
        JSON.stringify(rawColumn.path) !== JSON.stringify(path)) throw invalid();
    const children = verifyColumn(windowKey, path, rawColumn.children);
    rowCount += children.length;
    if ((!index && !children.length) || rowCount > MAX_ROWS) throw invalid();
    appendChildren(queue, path, children);
    columns.push({ path, children });
  }
  return { columns, queue, rowCount };
}

export function parseRankCategorySnapshot(raw: unknown, windowKey: CollectorWindow): RankCategoryDirectory {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid();
  const value = raw as Record<string, unknown>;
  if (value.version !== 1 || value.source !== SOURCE || value.windowKey !== windowKey ||
      typeof value.capturedAt !== 'string' || !Number.isFinite(Date.parse(value.capturedAt))) throw invalid();
  const indexed = inspectCapturedColumns(value.columns, windowKey);
  if (indexed.columns.length !== indexed.queue.length) throw invalid();
  const columns = new Map<string, RankCategoryOption[]>();
  const leafLabels = new Set<string>();
  let leafCount = 0;
  for (const { path, children } of indexed.columns) {
    columns.set(JSON.stringify(path), children);
    for (const child of children) {
      if (!child.hasChildren) {
        leafLabels.add([...path, child.name].join(' / '));
        if (child.name !== '全部') leafCount += 1;
      }
    }
  }
  if (!leafLabels.size) throw invalid();
  return { columns, leafCount, leafLabels, capturedAt: value.capturedAt };
}

type RankCategoryReader = (
  windowKey: CollectorWindow, path: string[], signal: AbortSignal,
) => Promise<RankCategoryOption[]>;

function waitForDirectoryRetry(delay: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, delay);
    signal.addEventListener('abort', abort, { once: true });
  });
}

async function readDirectoryColumn(
  windowKey: CollectorWindow, path: string[], read: RankCategoryReader, signal: AbortSignal, onRetry: () => void,
): Promise<RankCategoryOption[]> {
  for (let attempt = 0; ; attempt += 1) {
    signal.throwIfAborted();
    try {
      return await read(windowKey, path, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (attempt >= 2 || !(error instanceof Error)) throw error;
      const message = error.message;
      const pathPending = path.some((name, index) =>
        message === `罗盘当前没有「${name}」的下级目录，请重新选择。` ||
        message === `罗盘目录等待超时：未核实「${path.slice(0, index + 1).join(' / ')}」为可展开类目。`);
      if (!pathPending && message !== `罗盘目录等待超时：「${path.join(' / ') || '一级目录'}」尚无稳定的可用列表。` &&
          message !== '罗盘目录窗口的店铺或统计窗口不一致，请确认后重试。' &&
          message !== '罗盘目录窗口尚未就绪，请确认所选时间的短视频榜加载完成后重试。' &&
          message !== '后台页未能加载短视频榜或所选统计窗口。请确认罗盘仍已登录，短视频榜可以打开。') throw error;
      onRetry();
      await waitForDirectoryRetry(250 * (attempt + 1), signal);
    }
  }
}

const CHECKPOINT_TTL = 24 * 60 * 60 * 1000;
const CHECKPOINT_SALT = 'workbench.rank-category-checkpoint-salt.v1';
const checkpointError = () => new Error('无法保存同步断点，请检查工作台的本地存储权限。');

type RankCategoryCheckpoint = { startedAt: number; columns: SnapshotColumn[] };

type RankCategoryCaptureOptions = {
  resume?: RankCategoryCheckpoint | null;
  onColumn?: (checkpoint: RankCategoryCheckpoint) => void;
};

export class RankCategoryCheckpointChanged extends Error {
  constructor() {
    super('罗盘一级目录已变更，不能沿用断点。请重新同步，原快照未更改。');
  }
}

export async function openRankCategoryCheckpoint(windowKey: CollectorWindow, shopName: string) {
  let scope: string;
  try {
    let salt = localStorage.getItem(CHECKPOINT_SALT);
    if (!salt) {
      salt = crypto.randomUUID();
      localStorage.setItem(CHECKPOINT_SALT, salt);
    }
    const material = new TextEncoder().encode(JSON.stringify([SOURCE, salt, windowKey, shopName]));
    const digest = await crypto.subtle.digest('SHA-256', material);
    scope = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    throw checkpointError();
  }
  const key = 'workbench.rank-category-checkpoint.v1.' + windowKey + '.' + scope;

  function read(now = Date.now()): RankCategoryCheckpoint | null {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const state = JSON.parse(raw);
      if (state?.version !== 1 || state.source !== SOURCE || state.scope !== scope || state.windowKey !== windowKey ||
          !Number.isSafeInteger(state.startedAt) || state.startedAt > now || now - state.startedAt >= CHECKPOINT_TTL) return null;
      return { startedAt: state.startedAt, columns: inspectCapturedColumns(state.columns, windowKey).columns };
    } catch {
      return null;
    }
  }

  return {
    read,
    save(checkpoint: RankCategoryCheckpoint): void {
      try {
        localStorage.setItem(key, JSON.stringify({ version: 1, source: SOURCE, windowKey, scope, ...checkpoint }));
      } catch {
        throw checkpointError();
      }
    },
    discard(startedAt: number): void {
      try {
        const current = read();
        if (current?.startedAt === startedAt) localStorage.removeItem(key);
      } catch {
        return;
      }
    },
  };
}

export async function captureRankCategorySnapshot(
  windowKey: CollectorWindow,
  read: RankCategoryReader,
  signal: AbortSignal,
  onProgress: (progress: RankCategorySyncProgress) => void,
  options: RankCategoryCaptureOptions = {},
): Promise<RankCategorySnapshot> {
  const startedAt = options.resume?.startedAt ?? Date.now();
  const state = options.resume
    ? inspectCapturedColumns(options.resume.columns, windowKey)
    : { columns: [] as SnapshotColumn[], queue: [[]] as string[][], rowCount: 0 };
  const { queue, columns } = state;
  const progress = () => ({ processed: columns.length, queued: queue.length });
  const load = (path: string[]) => readDirectoryColumn(windowKey, path, read, signal, () => {
    onProgress({ ...progress(), retrying: true });
  });
  if (options.resume) {
    onProgress(progress());
    const officialRoot = verifyColumn(windowKey, [], await load([]));
    signal.throwIfAborted();
    if (JSON.stringify(officialRoot) !== JSON.stringify(columns[0].children)) throw new RankCategoryCheckpointChanged();
  }
  let rowCount = state.rowCount;
  for (let index = columns.length; index < queue.length; index += 1) {
    signal.throwIfAborted();
    const path = queue[index];
    const children = verifyColumn(windowKey, path, await load(path));
    signal.throwIfAborted();
    rowCount += children.length;
    if ((!index && !children.length) || rowCount > MAX_ROWS) throw invalid();
    columns.push({ path, children });
    appendChildren(queue, path, children);
    options.onColumn?.({ startedAt, columns });
    onProgress(progress());
  }
  return { version: 1, source: SOURCE, windowKey, capturedAt: new Date().toISOString(), columns };
}

const bundledRealtimeDirectory: RankCategoryDirectory = {
  ...parseRankCategorySnapshot(realtimeRankSnapshot, 'realtime'),
  builtIn: true,
};

export function readRankCategorySnapshot(windowKey: CollectorWindow): RankCategoryDirectory | null {
  const fallback = windowKey === 'realtime' ? bundledRealtimeDirectory : null;
  try {
    const raw = localStorage.getItem(storageKey(windowKey));
    return raw ? parseRankCategorySnapshot(JSON.parse(raw), windowKey) : fallback;
  } catch {
    return fallback;
  }
}

export function saveRankCategorySnapshot(snapshot: RankCategorySnapshot): RankCategoryDirectory {
  const directory = parseRankCategorySnapshot(snapshot, snapshot.windowKey);
  try {
    localStorage.setItem(storageKey(snapshot.windowKey), JSON.stringify(snapshot));
  } catch {
    throw new Error('无法保存本地类目快照，原版本未更改。');
  }
  return directory;
}
