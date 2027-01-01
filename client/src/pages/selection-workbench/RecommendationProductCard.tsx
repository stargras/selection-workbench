import type { ReactNode } from 'react';
import { Check, ChevronRight, Plus, Store } from 'lucide-react';
import { UniversalLink } from '@client/src/lib/link';
import { getRankProductDisplay } from './rank-product';
import { RankPriceBand, RankProductId, RankProductThumb } from './RankProductDetails';
import type { Candidate, MetricWindow } from './recommendation-model';

type Props = {
  item: Candidate;
  window: MetricWindow;
  position: number;
  inPool: boolean;
  onDetails: () => void;
  addToPool?: { disabled: boolean; onClick: () => void };
  trend?: ReactNode;
  children?: ReactNode;
};

export default function RecommendationProductCard({ item, window, position, inPool, onDetails, addToPool, trend, children }: Props) {
  const display = getRankProductDisplay(item.row, window);
  const name = String(item.row.name);
  const product = (
    <>
      <div className="rec-product-head">
        <div className="rec-thumb">
          <RankProductThumb display={display} alt={name} />
          <span title="推荐序号">{String(position).padStart(2, '0')}</span>
        </div>
        <div>
          <p className="rec-product-category">{item.row.category || '类目待核'}</p>
          <h3 title={name}>{display.productPageUrl ? (
            <UniversalLink to={display.productPageUrl} target="_blank" rel="noopener noreferrer">{name}</UniversalLink>
          ) : name}</h3>
          <p className="rec-shop"><Store aria-hidden="true" />{display.shopName || '店铺未提供'}</p>
          <RankProductId display={display} />
        </div>
      </div>
      <div className="rec-product-metrics">
        <span>{display.rankText}<small>榜单排名</small></span>
        <span>{display.gmvText}<small>GMV</small></span>
        <span>{display.qtyText}<small>销量</small></span>
      </div>
      <RankPriceBand display={display} compact />
      <div className="rec-product-footer">
        <span className="rec-pending">{item.flagship == null ? '旗舰店状态待核' : item.flagship ? '已识别旗舰店' : '单品证据待核'}</span>
        <button type="button" onClick={onDetails}>查看单品<ChevronRight /></button>
        {addToPool && (
          <button
            type="button"
            className="rec-add-to-pool"
            aria-label={`${inPool ? '已在小盘' : '加入小盘'} ${name}`}
            aria-disabled={inPool || undefined}
            disabled={!inPool && addToPool.disabled}
            onClick={() => { if (!inPool) addToPool.onClick(); }}
          >
            {inPool ? <><Check />已在小盘</> : <><Plus />加入小盘</>}
          </button>
        )}
      </div>
      {inPool && !addToPool && <span className="rec-in-pool"><Check />已在小盘</span>}
    </>
  );
  return (
    <article className={trend ? "rec-product rec-market-product" : "rec-product"} aria-label={name}>
      {trend ? (
        <>
          <div className="rec-market-product-main">{product}</div>
          <div className="rec-market-product-trend">{trend}</div>
        </>
      ) : product}
      {children}
    </article>
  );
}
