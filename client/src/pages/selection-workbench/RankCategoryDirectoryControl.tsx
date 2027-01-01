import { Button } from '@client/src/components/ui/button';
import type { useRankCategoryDirectory } from './hooks/useRankCategoryDirectory';

export default function RankCategoryDirectoryControl({ controls }: { controls: ReturnType<typeof useRankCategoryDirectory> }) {
  const { directory, syncProgress, syncError, checkpointCount, canSync, syncDirectory, pauseSync } = controls;
  return (
    <div className="shop-browser-directory">
      <span role="status" className="subtle">
        {syncProgress
          ? '同步中 · 已核对 ' + syncProgress.processed + ' / ' + syncProgress.queued + ' 个已发现目录' + (syncProgress.retrying ? ' · 重试当前目录' : '')
          : checkpointCount > 0
            ? '已保存断点 · ' + checkpointCount + ' 个目录' + (directory ? ' · 原快照仍可用' : '')
            : directory ? (directory.builtIn ? '内置快照 · ' : '本地快照 · ') + directory.leafCount + ' 个末级类目' : '当前统计窗口尚无本地类目快照' + (canSync ? '' : ' · 授权店铺后可同步')}
      </span>
      {syncProgress ? (
        <Button type="button" variant="outline" className="rec-secondary" onClick={pauseSync}>暂停同步</Button>
      ) : (
        <Button type="button" variant="outline" className="rec-secondary" disabled={!canSync} onClick={() => void syncDirectory()}>
          {checkpointCount > 0 ? '继续同步罗盘目录' : directory ? '重新同步罗盘目录' : '同步罗盘目录'}
        </Button>
      )}
      {syncError && <p className="note" role="alert" data-error="true">{syncError}</p>}
    </div>
  );
}
