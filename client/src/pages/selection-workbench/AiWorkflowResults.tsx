import type { ReactNode } from 'react';
import { Check, Copy, FileText, FolderCheck, Plus } from 'lucide-react';
import { Checkbox } from '@client/src/components/ui/checkbox';
import { Skeleton } from '@client/src/components/ui/skeleton';
import { lensLabels } from './ai-judgment';
import type { AiPick } from './ai-selection';
import RecommendationProductCard from './RecommendationProductCard';
import { productKey } from './recommendation-model';
import type { SelectionBatch } from './ai-workflow-adapter';
import { selectionItemId } from './ai-workflow-model';
import type { AiWorkflowHandle, DecisionTab } from './hooks/useAiWorkflow';

const TABS: readonly DecisionTab[] = ['全部', '优先跟进', '继续观察', '暂缓'];

export interface AiWorkflowResultsProps {
  workflow: AiWorkflowHandle;
  batch: SelectionBatch | null;
  poolKeys: Set<string>;
  openPool: () => void;
  renderTrend: (pick: AiPick) => ReactNode;
  trendControls?: ReactNode;
}

function CardsSkeleton() {
  return (
    <div className="ai-workflow-cards" aria-hidden="true">
      {[0, 1].map((index: number) => (
        <div key={index} className="ai-workflow-card">
          <div className="ai-workflow-card-heading">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-12" />
          </div>
          <div className="ai-workflow-skeleton">
            <div className="ai-workflow-skeleton-head">
              <Skeleton className="h-16 w-16 rounded-md" />
              <div>
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-3 w-32" />
              </div>
            </div>
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function AiWorkflowResults({
  workflow,
  batch,
  poolKeys,
  openPool,
  renderTrend,
  trendControls,
}: AiWorkflowResultsProps) {
  const { result, picks, chosen, busy, selected, state } = workflow;

  if (!result) {
    if (!busy) return null;
    return (
      <div className="ai-workflow-waiting">
        <CardsSkeleton />
      </div>
    );
  }

  const visible = workflow.visiblePicks.map((pick: AiPick, index: number) => ({ pick, index }));
  const calls = state.totalModelCalls;

  return (
    <>
      <div className="ai-workflow-result-heading">
        <strong>AI 入选 {picks.length} 款</strong>
        <div className="ai-workflow-actions">
          {calls > 0 && (
            <span className="ai-workflow-calls">
              模型调用 {calls} 次
              {workflow.inquiryModelCalls > 0 ? ` · 询价调用 ${workflow.inquiryModelCalls} 次` : ''}
            </span>
          )}
          <button
            type="button"
            className="rec-secondary"
            disabled={!picks.length || busy}
            onClick={() => workflow.selectAll()}
          >
            全选
          </button>
          <button
            type="button"
            className="rec-secondary"
            disabled={!selected.size || busy}
            onClick={() => workflow.clearSelection()}
          >
            清空选择
          </button>
        </div>
      </div>

      {picks.length > 0 && (
        <div className="ai-workflow-result-controls">
          <div className="ai-workflow-decision-tabs" role="tablist" aria-label="AI 跟进分类">
            {TABS.map((tab: DecisionTab) => (
              <button
                key={tab}
                id={'ai-tab-' + tab}
                type="button"
                role="tab"
                aria-selected={workflow.decisionTab === tab}
                aria-controls="ai-result-cards"
                onClick={() => workflow.setDecisionTab(tab)}
              >
                {tab}
                <span>
                  {tab === '全部'
                    ? picks.length
                    : picks.filter((pick: AiPick) => pick.decision === tab).length}
                </span>
              </button>
            ))}
          </div>
          {trendControls}
        </div>
      )}

      {result.message && (
        <p className="ai-workflow-message" role="status">
          {result.message}
        </p>
      )}
      {result.historyNotice && (
        <p className="ai-workflow-message" role="status">
          {result.historyNotice}
        </p>
      )}
      {result.history && (
        <details className="ai-workflow-evidence">
          <summary>历史表现</summary>
          <p>
            {result.history.period.begin} 至 {result.history.period.end} ·{' '}
            {result.history.metric === 'gmv' ? '支付金额' : '成交件数'}
          </p>
          {result.history.groups.map((group) => (
            <div key={group.source + '/' + group.zone}>
              <strong>
                {group.source} · {group.zone}
              </strong>
              {group.categories.map((category) => (
                <p key={category.category}>
                  {category.category} · {category.lo.toLocaleString()}–{category.hi.toLocaleString()}
                  {result.history?.metric === 'gmv' ? ' 元' : ' 件'} · {category.count} 款 ·{' '}
                  {category.days} 天
                </p>
              ))}
            </div>
          ))}
          {result.history.observations?.map((observation) => (
            <p key={[observation.id, observation.scopeKey, observation.date].join('|')}>
              {observation.date} · {observation.id} · {observation.valueText} · {observation.status}
            </p>
          ))}
        </details>
      )}

      {!picks.length && result.directions.length > 0 && (
        <ul className="ai-workflow-directions">
          {result.directions.map((direction: string) => (
            <li key={direction}>{direction}</li>
          ))}
        </ul>
      )}

      {!picks.length && (
        <p className="ai-workflow-empty">
          暂无入选商品
          {batch && (
            <button type="button" className="rec-secondary" onClick={openPool}>
              <FolderCheck />
              选品池
            </button>
          )}
        </p>
      )}

      <div
        id="ai-result-cards"
        role="tabpanel"
        aria-labelledby={'ai-tab-' + workflow.decisionTab}
        className="ai-workflow-cards"
      >
        {visible.map(({ pick, index }) => {
          const key = productKey(pick.item.row);
          const saved = poolKeys.has(key);
          const review = result.trendReviews[selectionItemId(pick.item)];
          const draft = workflow.inquiries[key];
          const selectId = 'ai-pick-' + key;
          return (
            <div key={key} className="ai-workflow-card" data-decision={pick.decision}>
              <div className="ai-workflow-card-heading">
                <div className="ai-workflow-pick">
                  <Checkbox
                    id={selectId}
                    checked={selected.has(key)}
                    disabled={busy}
                    aria-label={'选择 ' + String(pick.item.row.name)}
                    onCheckedChange={() => workflow.toggle(key)}
                  />
                  <label htmlFor={selectId}>纳入选品</label>
                </div>
                <strong className="ai-workflow-decision">{pick.decision}</strong>
              </div>
              <RecommendationProductCard
                item={pick.item}
                window={pick.window}
                position={index + 1}
                inPool={saved}
                onDetails={() => workflow.openDetails(pick)}
              >
                <div className="ai-workflow-judgment">
                  <div className="ai-workflow-score">
                    <details>
                      <summary>
                        推荐指数 <strong>{pick.index.total}</strong>
                        <span>/100</span>
                      </summary>
                      <dl>
                        {pick.index.parts.map((part) => (
                          <div key={part.label}>
                            <dt>
                              {part.label} · {part.points}/{part.max}
                            </dt>
                            <dd>{part.detail}</dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                    {pick.alternative && <span>相近备选</span>}
                  </div>
                  {renderTrend(pick)}
                  <p>{pick.reason}</p>
                  <p className="ai-workflow-next">
                    <strong>待验证</strong>
                    {pick.nextStep}
                  </p>
                  {pick.alternative && (
                    <details className="ai-workflow-evidence">
                      <summary>需求差异</summary>
                      <p>{pick.alternative.overlap}</p>
                      <p>{pick.alternative.gap}</p>
                    </details>
                  )}
                  <details className="ai-workflow-evidence">
                    <summary>判断依据</summary>
                    {pick.perspectives.length > 0 && (
                      <dl className="ai-workflow-lenses">
                        {pick.perspectives.map((view) => (
                          <div key={view.lens}>
                            <dt>{lensLabels[view.lens]}</dt>
                            <dd>
                              <p>{view.finding}</p>
                              <p>{view.verify}</p>
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    <ul>
                      {pick.evidence.map((line: string, index: number) => (
                        <li key={index}>{line}</li>
                      ))}
                    </ul>
                    {review && <span>已结合历史复核</span>}
                  </details>
                  <div className="ai-workflow-actions">
                    <button
                      type="button"
                      className="rec-secondary"
                      disabled={saved || busy}
                      onClick={() => workflow.addToPool([pick])}
                    >
                      {saved ? <Check /> : <Plus />}
                      {saved ? '已在选品池' : '加入选品池'}
                    </button>
                    <button
                      type="button"
                      className="rec-secondary"
                      disabled={busy || workflow.inquiring}
                      onClick={() => workflow.draftInquiry(pick)}
                    >
                      {workflow.inquiryId === key ? '起草中…' : draft ? '重新起草询价' : '生成询价'}
                    </button>
                  </div>
                  {draft && (
                    <div className="ai-workflow-inquiry">
                      <p>{draft}</p>
                      <button
                        type="button"
                        className="rec-secondary"
                        onClick={() => workflow.copy(draft, key)}
                      >
                        <Copy />
                        {workflow.copied === key ? '已复制' : '复制询价'}
                      </button>
                    </div>
                  )}
                </div>
              </RecommendationProductCard>
            </div>
          );
        })}
      </div>

      {picks.length > 0 && (
        <div className="ai-workflow-selection-bar">
          <strong>已选 {chosen.length} 款</strong>
          <div className="ai-workflow-actions">
            <button type="button" className="rec-secondary" onClick={openPool} disabled={busy}>
              <FolderCheck />
              选品池
            </button>
            <button
              type="button"
              className="rec-secondary"
              disabled={
                !chosen.length ||
                busy ||
                chosen.every((pick: AiPick) => poolKeys.has(productKey(pick.item.row)))
              }
              onClick={() => workflow.addToPool(chosen)}
            >
              <Plus />
              加入选品池
            </button>
            <button
              type="button"
              className="rec-primary"
              disabled={!chosen.length || busy}
              onClick={() => workflow.makeReport(chosen)}
            >
              <FileText />
              生成选品报告
            </button>
          </div>
        </div>
      )}

      {state.turns.length > 1 && (
        <details className="ai-workflow-past">
          <summary>前序问答（{state.turns.length - 1}）</summary>
          {state.turns.slice(0, -1).map((turn, index: number) => (
            <div key={index}>
              <strong>{turn.query}</strong>
              <p>
                {turn.result.message ||
                  turn.result.picks.map((pick: AiPick) => String(pick.item.row.name)).join('、')}
              </p>
            </div>
          ))}
        </details>
      )}
    </>
  );
}
