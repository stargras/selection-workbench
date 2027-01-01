import type { ArchiveHistoryRequest, ArchiveHistoryResponse } from '@shared/history.interface';
import { parseCollectionResult } from './data-source';
import { buildHistoryArchive } from './history-input-model';
import type { CollectionSchedule, ScheduleResult } from './collector/collection-schedule';
import { collectedCategoryKey } from './collector/shop-browser-categories';
import type { ShopBrowserCollected, ShopBrowserCollectRequest } from './collector/shop-browser-types';

type Collect = (request: ShopBrowserCollectRequest, shopName: string, signal: AbortSignal) => Promise<ShopBrowserCollected>;
type Archive = (body: ArchiveHistoryRequest, signal: AbortSignal) => Promise<ArchiveHistoryResponse>;

export async function collectScheduledHistory(
  schedule: CollectionSchedule,
  signal: AbortSignal,
  collect: Collect,
  archive: Archive,
  onFailure: (error: unknown) => void,
): Promise<ScheduleResult> {
  let data: ReturnType<typeof parseCollectionResult>;
  try {
    const { windowKey, category, maxPages, shopName } = schedule;
    const collected = await collect({ windowKey, category, maxPages }, shopName, signal);
    signal.throwIfAborted();
    data = parseCollectionResult(collected);
    if (!data.collection || data.collection.shopName !== shopName || !data.rows.length) {
      throw new Error('采集结果缺少可核对的店铺或商品。');
    }
  } catch (error) {
    signal.throwIfAborted();
    onFailure(error);
    return { status: 'collectionFailed' };
  }

  try {
    const request = await buildHistoryArchive(data, 'current');
    const categoryKey = (value: string) => collectedCategoryKey(value).replace(/\s*\/\s*/gu, '/');
    if (request.observations.some((observation) =>
      !observation.businessDate || observation.scope.windowKey !== schedule.windowKey ||
      categoryKey(observation.scope.category) !== categoryKey(schedule.category),
    )) {
      throw new Error('采集结果的统计日期、窗口或行业类目无法核实，未写入历史。');
    }
    signal.throwIfAborted();
    const receipt = await archive(request, signal);
    signal.throwIfAborted();
    if (receipt?.status !== 'complete' || !Array.isArray(receipt.batchIds) || !receipt.batchIds.length ||
        !Number.isSafeInteger(receipt.addedSnapshots) || receipt.addedSnapshots < 0 ||
        !Number.isSafeInteger(receipt.duplicateSnapshots) || receipt.duplicateSnapshots < 0 ||
        receipt.addedSnapshots + receipt.duplicateSnapshots === 0) {
      throw new Error('未收到有效的历史入库回执。');
    }
    return { status: 'archived', added: receipt.addedSnapshots, duplicate: receipt.duplicateSnapshots };
  } catch (error) {
    signal.throwIfAborted();
    onFailure(error);
    return { status: 'archiveFailed' };
  }
}
