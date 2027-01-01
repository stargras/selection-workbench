import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  captureRankCategorySnapshot, openRankCategoryCheckpoint, parseRankCategorySnapshot, RankCategoryCheckpointChanged,
  readRankCategorySnapshot, saveRankCategorySnapshot,
} from '../../client/src/pages/selection-workbench/collector/rank-category-snapshot.ts';

const columns = [
  { path: [], children: [{ name: '智能家居', hasChildren: true }, { name: '独立末级', hasChildren: false }] },
  { path: ['智能家居'], children: [{ name: '全部', hasChildren: false }, { name: '五金/工具', hasChildren: true }] },
  { path: ['智能家居', '五金/工具'], children: [{ name: '收纳', hasChildren: false }] },
];

const raw = { version: 1, source: 'compass-short-video', windowKey: 'realtime', capturedAt: '2026-12-22T00:00:00.000Z', columns };

test('快照保留多级顺序、特殊斜杠和原始提交标签，全部不是实际末级类目', () => {
  const directory = parseRankCategorySnapshot(raw, 'realtime');
  assert.deepEqual(directory.columns.get('[]'), columns[0].children);
  assert.deepEqual(directory.columns.get(JSON.stringify(columns[2].path)), columns[2].children);
  assert.equal(directory.leafCount, 2);
  assert.deepEqual([...directory.leafLabels], ['独立末级', '智能家居 / 全部', '智能家居 / 五金/工具 / 收纳']);
});

test('缺列、跨窗口、重复名称或无关路径不接受为固定快照', () => {
  assert.throws(() => parseRankCategorySnapshot(raw, 'week'));
  assert.throws(() => parseRankCategorySnapshot({ ...raw, columns: columns.slice(0, -1) }, 'realtime'));
  assert.throws(() => parseRankCategorySnapshot({ ...raw, columns: [...columns, columns[2]] }, 'realtime'));
  assert.throws(() => parseRankCategorySnapshot({ ...raw, columns: [{ path: [], children: [columns[0].children[0], columns[0].children[0]] }] }, 'realtime'));
});

test('显式同步逐列读取，不请求末级节点，取消读不到后续目录', async () => {
  const paths: string[][] = [];
  const controller = new AbortController();
  const result = await captureRankCategorySnapshot('realtime', async (windowKey, path) => {
    assert.equal(windowKey, 'realtime');
    paths.push(path);
    const column = columns.find((entry) => JSON.stringify(entry.path) === JSON.stringify(path));
    assert.ok(column);
    return column.children;
  }, controller.signal, () => {});
  assert.deepEqual(paths, columns.map((column) => column.path));
  assert.equal(parseRankCategorySnapshot(result, 'realtime').leafCount, 2);
  const stopping = new AbortController();
  let reads = 0;
  await assert.rejects(captureRankCategorySnapshot('realtime', async () => {
    reads += 1;
    stopping.abort();
    return columns[0].children;
  }, stopping.signal, () => {}), { name: 'AbortError' });
  assert.equal(reads, 1);
});

test('保存只写入通过完整性检查的同窗口版本，不可用存储不伪报同步成功', async (context) => {
  const stored = new Map<string, string>();
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  context.after(() => {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  } });
  const captured = await captureRankCategorySnapshot('realtime', async (windowKey, path) => {
    assert.equal(windowKey, 'realtime');
    return columns.find((entry) => JSON.stringify(entry.path) === JSON.stringify(path))!.children;
  }, new AbortController().signal, () => {});
  assert.equal(saveRankCategorySnapshot(captured).leafCount, 2);
  assert.equal(readRankCategorySnapshot('day'), null);
  assert.throws(() => saveRankCategorySnapshot({ ...captured, columns: [columns[0]] }));
  assert.equal(readRankCategorySnapshot('realtime')?.leafCount, 2);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: () => { throw new Error('quota'); },
  } });
  assert.throws(() => saveRankCategorySnapshot(captured), /无法保存/u);
  assert.equal(readRankCategorySnapshot('realtime')?.leafCount, 2);
});

test('打开或展开级联只查快照索引，不调用店铺目录读取接口', () => {
  const picker = readFileSync(new URL('../../client/src/pages/selection-workbench/ShopBrowserCategoryPicker.tsx', import.meta.url), 'utf8');
  assert.match(picker, /directory\?\.columns\.get/u);
  assert.doesNotMatch(picker, /shopBrowserBridge|readRankCategoryChildren/u);
});

test('罗盘后台页窗口不一致时重读同一列；已完成的列不重跑', async () => {
  const calls: string[] = [];
  const events: Array<{ processed: number; retrying?: boolean }> = [];
  const transient = '罗盘目录窗口的店铺或统计窗口不一致，请确认后重试。';
  const capture = await captureRankCategorySnapshot('realtime', async (key, path) => {
    assert.equal(key, 'realtime');
    const id = JSON.stringify(path);
    calls.push(id);
    const column = columns.find((entry) => JSON.stringify(entry.path) === id)!;
    if (path.length === 1 && calls.filter((entry) => entry === id).length === 1) throw new Error(transient);
    return column.children;
  }, new AbortController().signal, (event) => events.push(event));
  assert.deepEqual(calls, [[], columns[1].path, columns[1].path, columns[2].path].map((path) => JSON.stringify(path)));
  assert.equal(events.find((event) => event.retrying)?.processed, 1);
  assert.equal(parseRankCategorySnapshot(capture, 'realtime').leafCount, 2);
  let attempts = 0;
  await assert.rejects(captureRankCategorySnapshot('realtime', async () => {
    attempts += 1;
    throw new Error(transient);
  }, new AbortController().signal, () => {}), { message: transient });
  assert.equal(attempts, 3);
});

test('近七天已排队的父节点偶尔不出现时只重读当前路径，不把缺项当成末级', async () => {
  const calls: string[][] = [];
  const saved: number[] = [];
  const capture = await captureRankCategorySnapshot('week', async (windowKey, path) => {
    assert.equal(windowKey, 'week');
    calls.push([...path]);
    if (path.length === 0) return [{ name: '一级目录', hasChildren: true }];
    if (path.length === 1) return [{ name: '钟表配饰', hasChildren: true }];
    if (calls.length < 5) throw new Error('罗盘当前没有「钟表配饰」的下级目录，请重新选择。');
    return [{ name: '腕表', hasChildren: false }];
  }, new AbortController().signal, () => {}, { onColumn: (stage) => saved.push(stage.columns.length) });
  assert.deepEqual(calls, [[], ['一级目录'], ...Array.from({ length: 3 }, () => ['一级目录', '钟表配饰'])]);
  assert.deepEqual(saved, [1, 2, 3]);
  assert.deepEqual([...parseRankCategorySnapshot(capture, 'week').leafLabels], ['一级目录 / 钟表配饰 / 腕表']);
});

test('持续缺项最多读取三次；无关节点报错不重试，均保留原断点', async () => {
  for (const [name, expectedReads] of [['钟表配饰', 3], ['其他目录', 1]] as const) {
    const message = `罗盘当前没有「${name}」的下级目录，请重新选择。`;
    let reads = 0;
    const saved: number[] = [];
    await assert.rejects(captureRankCategorySnapshot('week', async (_key, path) => {
      if (path.length === 0) return [{ name: '钟表配饰', hasChildren: true }];
      reads++;
      throw new Error(message);
    }, new AbortController().signal, () => {}, { onColumn: (stage) => saved.push(stage.columns.length) }), { message });
    assert.equal(reads, expectedReads);
    assert.deepEqual(saved, [1]);
  }
});

test('授权丢失或同步取消不重试，不得到部分快照', async () => {
  let attempts = 0;
  const signal = new AbortController();
  await assert.rejects(captureRankCategorySnapshot('realtime', async () => {
    attempts += 1;
    throw new Error('请先连接并确认当前罗盘店铺，再读取官方类目。');
  }, signal.signal, () => {}), /请先连接并确认/u);
  assert.equal(attempts, 1);
  await assert.rejects(captureRankCategorySnapshot('realtime', async () => {
    attempts += 1;
    throw new Error('罗盘目录窗口的店铺或统计窗口不一致，请确认后重试。');
  }, signal.signal, ({ retrying }) => { if (retrying) signal.abort(); }), { name: 'AbortError' });
  assert.equal(attempts, 2);
});

test('历史窗口后台页或目录列加载慢可以续读；明确换店不能重试', async () => {
  for (const message of [
    '后台页未能加载短视频榜或所选统计窗口。请确认罗盘仍已登录，短视频榜可以打开。',
    '罗盘目录窗口尚未就绪，请确认所选时间的短视频榜加载完成后重试。',
    '罗盘目录等待超时：「一级目录」尚无稳定的可用列表。',
  ]) {
    let attempts = 0;
    const capture = await captureRankCategorySnapshot('week', async () => {
      if (!attempts++) throw new Error(message);
      return [{ name: '腕表', hasChildren: false }];
    }, new AbortController().signal, () => {});
    assert.equal(attempts, 2);
    assert.equal(parseRankCategorySnapshot(capture, 'week').leafCount, 1);
  }
  let retries = 0;
  await assert.rejects(captureRankCategorySnapshot('month', async () => {
    throw new Error('读取类目时罗盘店铺或统计窗口已变化，请确认后重试。');
  }, new AbortController().signal, event => { if (event.retrying) retries++; }), /已变化/u);
  assert.equal(retries, 0);
});

test('中断保存逐列断点，刷新后复核根目录并只抓未完成的列', async (context) => {
  const stored = new Map<string, string>();
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  context.after(() => {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  } });
  const shop = '断点测试店铺';
  const checkpoint = await openRankCategoryCheckpoint('realtime', shop);
  const cancel = new AbortController();
  const requested: string[] = [];
  const read = async (key: string, path: string[]) => {
    assert.equal(key, 'realtime');
    const identity = JSON.stringify(path);
    requested.push(identity);
    return columns.find((column) => JSON.stringify(column.path) === identity)!.children;
  };
  await assert.rejects(captureRankCategorySnapshot('realtime', read, cancel.signal, () => {}, {
    onColumn: (state) => {
      checkpoint.save(state);
      if (state.columns.length === 2) cancel.abort();
    },
  }), { name: 'AbortError' });
  assert.deepEqual(requested, columns.slice(0, 2).map(({ path }) => JSON.stringify(path)));
  assert.equal(readRankCategorySnapshot('realtime')?.builtIn, true);
  const replacementView = await openRankCategoryCheckpoint('realtime', shop);
  const resume = replacementView.read();
  assert.ok(resume);
  assert.equal(resume.columns.length, 2);
  assert.equal((await openRankCategoryCheckpoint('realtime', '另外一家店')).read(), null);
  assert.equal((await openRankCategoryCheckpoint('week', shop)).read(), null);
  assert.equal(replacementView.read(Date.now() + 25 * 60 * 60 * 1000), null);
  assert.ok([...stored.entries()].flat().every((text) => !text.includes(shop)));
  requested.length = 0;
  const scanned = await captureRankCategorySnapshot('realtime', read, new AbortController().signal, () => {}, {
    resume,
    onColumn: (state) => replacementView.save(state),
  });
  assert.deepEqual(requested, ['[]', JSON.stringify(columns[2].path)]);
  assert.equal(saveRankCategorySnapshot(scanned).leafCount, 2);
  replacementView.discard(resume.startedAt);
  assert.equal(replacementView.read(), null);
  assert.equal(readRankCategorySnapshot('realtime')?.leafCount, 2);
});

test('新授权目录根节点变化，不能合并旧断点，也不再提交未验证路径', async () => {
  const requested: string[][] = [];
  await assert.rejects(captureRankCategorySnapshot('realtime', async (_, path) => {
    requested.push(path);
    return [{ name: '目录已变化', hasChildren: false }];
  }, new AbortController().signal, () => {}, {
    resume: { startedAt: Date.now(), columns: columns.slice(0, 2) },
    onColumn: () => assert.fail('目录变化后不得写入断点或当前快照'),
  }), RankCategoryCheckpointChanged);
  assert.deepEqual(requested, [[]]);
});

test('空白浏览器只回退到同统计窗口经校验的内置快照', (context) => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  context.after(() => {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
  const directory = readRankCategorySnapshot('realtime');
  assert.equal(directory?.builtIn, true);
  assert.equal(directory?.leafCount, 2892);
  assert.equal(directory?.columns.size, 295);
  for (const windowKey of ['day', 'week', 'month'] as const) assert.equal(readRankCategorySnapshot(windowKey), null);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => '{invalid' } });
  assert.equal(readRankCategorySnapshot('realtime')?.builtIn, true);
});
