import type { ReactNode, Ref } from 'react';
import { RotateCcw, Sparkles } from 'lucide-react';
import AiWorkflowQuery from './AiWorkflowQuery';
import AiWorkflowResults from './AiWorkflowResults';
import CategoryPeriodPanel from './CategoryPeriodPanel';
import type { AiPick } from './ai-selection';
import { useAiWorkflow, type AiWorkflowHost } from './hooks/useAiWorkflow';
import './ai-workflow.css';

export interface AiWorkflowPanelProps extends AiWorkflowHost {
  sectionRef?: Ref<HTMLElement>;
  poolKeys: Set<string>;
  openData: () => void;
  openPool: () => void;
  /** Reuses the current eight-metric trend component and its cloud history cache. */
  renderTrend: (pick: AiPick) => ReactNode;
  /** Existing ranking/metric controls; display only, never starts a new AI turn. */
  trendControls?: ReactNode;
  /** Manual filters stay folded below the AI result. */
  manualControls?: ReactNode;
}

export default function AiWorkflowPanel(props: AiWorkflowPanelProps) {
  const workflow = useAiWorkflow(props);
  const { state, batch, result, busy, inquiring } = workflow;
  const stopped = state.status === 'error' || state.status === 'cancelled';

  return (
    <>
      <section ref={props.sectionRef} className="ai-workflow" tabIndex={-1} aria-labelledby="ai-workflow-title" aria-busy={busy}>
        <header className="ai-workflow-heading">
          <div>
            <h2 id="ai-workflow-title">
              <Sparkles aria-hidden="true" />
              AI 选品
            </h2>
            {batch && (
              <span className="ai-workflow-batch">
                {batch.context.category} · {batch.context.businessDate} · {batch.items.length} 款
              </span>
            )}
          </div>
          <div className="ai-workflow-toolbar">
            {result && (
              <button
                className="rec-secondary"
                type="button"
                disabled={busy || inquiring}
                onClick={() => workflow.reanalyze()}
              >
                <RotateCcw />
                重新分析
              </button>
            )}
            {batch && (
              <button className="rec-secondary" type="button" onClick={props.openData}>
                重新采集
              </button>
            )}
          </div>
        </header>

        {busy && (
          <div className="ai-workflow-status" role="status" aria-live="polite">
            <span>{state.progress || '正在分析本批商品…'}</span>
            <button className="rec-secondary" type="button" onClick={() => workflow.cancel()}>
              停止分析
            </button>
          </div>
        )}
        {!busy && stopped && (
          <div className="ai-workflow-status">
            <span role={state.error ? 'alert' : 'status'}>{state.error || '分析已停止'}</span>
            <button className="rec-secondary" type="button" onClick={() => workflow.retry()}>
              重试
            </button>
          </div>
        )}
        {state.error && !stopped && (
          <p className="ai-workflow-error" role="alert">
            {state.error}
          </p>
        )}
        {workflow.actionError && (
          <p className="ai-workflow-error" role="alert">
            {workflow.actionError}
          </p>
        )}

        {!batch && (
          <div className="ai-workflow-empty">
            <span>未载入商品</span>
            <button className="rec-secondary" type="button" onClick={props.openData}>
              载入导出数据
            </button>
          </div>
        )}

        <AiWorkflowResults
          workflow={workflow}
          batch={batch}
          poolKeys={props.poolKeys}
          openPool={props.openPool}
          renderTrend={props.renderTrend}
          trendControls={props.trendControls}
        />

        <AiWorkflowQuery
          batch={batch}
          query={workflow.query}
          hasResult={!!result}
          busy={busy}
          inquiring={inquiring}
          pickCount={workflow.picks.length}
          onQueryChange={workflow.setQuery}
          onSubmit={workflow.submit}
          onCompare={workflow.compare}
        />
      </section>

      <CategoryPeriodPanel/>
      {props.manualControls && (
        <details className="ai-workflow-manual">
          <summary>手动筛选</summary>
          {props.manualControls}
        </details>
      )}
    </>
  );
}
