import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { CollectorWindow } from '../collector/collector-types';
import { shopBrowserBridge } from '../collector/shop-browser-bridge';
import type { ShopBrowserSnapshot } from '../collector/shop-browser-types';
import {
  captureRankCategorySnapshot, openRankCategoryCheckpoint, RankCategoryCheckpointChanged,
  readRankCategorySnapshot, saveRankCategorySnapshot, type RankCategorySyncProgress,
} from '../collector/rank-category-snapshot';

type DirectoryOptions = {
  active: boolean;
  windowKey: CollectorWindow;
  snapshot: ShopBrowserSnapshot;
  pendingSync: RefObject<AbortController | null>;
};

export function useRankCategoryDirectory({ active, windowKey, snapshot, pendingSync }: DirectoryOptions) {
  const status = snapshot.status;
  const shopName = status?.shopName.trim() ?? '';
  const canSync = active && snapshot.connected && snapshot.supported && !snapshot.stale &&
    !snapshot.busy && status?.state === 'authorized' && !!shopName;
  const ownedSync = useRef<AbortController | null>(null);
  const [directoryEpoch, setDirectoryEpoch] = useState(0);
  const [syncProgress, setSyncProgress] = useState<RankCategorySyncProgress | null>(null);
  const [syncError, setSyncError] = useState('');
  const [checkpointCount, setCheckpointCount] = useState(0);
  const directory = useMemo(() => readRankCategorySnapshot(windowKey), [active, windowKey, directoryEpoch]);

  useEffect(() => {
    setSyncError('');
    return () => ownedSync.current?.abort();
  }, [active, shopName, windowKey, snapshot.connected, status?.state]);

  useEffect(() => {
    let withdrawn = false;
    setCheckpointCount(0);
    if (active && shopName && status?.state === 'authorized') {
      void openRankCategoryCheckpoint(windowKey, shopName).then((checkpoint) => {
        if (!withdrawn) setCheckpointCount(checkpoint.read()?.columns.length ?? 0);
      }).catch(() => undefined);
    }
    return () => { withdrawn = true; };
  }, [active, directoryEpoch, shopName, status?.state, windowKey]);

  async function syncDirectory() {
    if (!canSync || pendingSync.current || shopBrowserBridge.getSnapshot().busy) return;
    const controller = new AbortController();
    ownedSync.current = controller;
    pendingSync.current = controller;
    setSyncError('');
    setSyncProgress({ processed: checkpointCount, queued: Math.max(1, checkpointCount) });
    let checkpoint: Awaited<ReturnType<typeof openRankCategoryCheckpoint>> | null = null;
    let resume: ReturnType<Awaited<ReturnType<typeof openRankCategoryCheckpoint>>['read']> = null;
    let startedAt: number | undefined;
    try {
      checkpoint = await openRankCategoryCheckpoint(windowKey, shopName);
      controller.signal.throwIfAborted();
      resume = checkpoint.read();
      if (resume || directory) shopBrowserBridge.clearRankCategoryCache(windowKey);
      startedAt = resume?.startedAt;
      const next = await captureRankCategorySnapshot(
        windowKey, shopBrowserBridge.readRankCategoryChildren, controller.signal, setSyncProgress,
        { resume, onColumn: (stage) => { checkpoint?.save(stage); startedAt = stage.startedAt; } },
      );
      controller.signal.throwIfAborted();
      saveRankCategorySnapshot(next);
      if (startedAt !== undefined) checkpoint.discard(startedAt);
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof RankCategoryCheckpointChanged && resume) checkpoint?.discard(resume.startedAt);
        setSyncError(error instanceof Error ? error.message : '同步失败，原目录未更改。');
      }
    } finally {
      if (pendingSync.current === controller) pendingSync.current = null;
      if (ownedSync.current === controller) {
        ownedSync.current = null;
        setSyncProgress(null);
        setDirectoryEpoch((epoch) => epoch + 1);
      }
    }
  }

  return {
    directory, syncProgress, syncError, checkpointCount, canSync,
    syncDirectory, pauseSync: () => ownedSync.current?.abort(),
  };
}
