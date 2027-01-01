import type { ServiceReportDetailRow } from './types.ts';
import { poolReportEvidenceIndex, poolReportEvidenceLabels } from './pool-report-evidence.ts';
import {
  POOL_AI_DISCLOSURE, POOL_AI_TITLE, POOL_AI_TOPICS, poolReportIdeaProducts, poolReportOmissionNote,
  type PoolReportAnalysis, type PoolReportRules,
} from './pool-report.ts';
import './pool-report.css';

export function PoolReportRuleBasis({ rules }: { rules: PoolReportRules }) {
  return (
    <details className="pool-report-basis" open>
      <summary>筛选与入选依据</summary>
      <p>{rules.scope}</p>
      <div className="pool-report-rule-items">
        {rules.items.map((item, index) => (
          <details key={index}>
            <summary>{item.name}</summary>
            <ul>{item.rules.map((rule, at) => <li key={at}>{rule}</li>)}</ul>
          </details>
        ))}
      </div>
    </details>
  );
}

interface PoolReportAiPanelProps {
  analysis: PoolReportAnalysis | null;
  details: readonly ServiceReportDetailRow[];
  running: boolean;
  message: string;
  onRetry: () => void;
  onStop: () => void;
}

export function PoolReportAiPanel({ analysis, details, running, message, onRetry, onStop }: PoolReportAiPanelProps) {
  const evidenceIndex = analysis ? poolReportEvidenceIndex(details) : new Map();
  return (
    <section className="pool-report-module pool-report-ai" aria-labelledby="pool-report-ai-title" aria-busy={running}>
      <header className="pool-report-module-head">
        <h3 id="pool-report-ai-title" tabIndex={-1}>二、{POOL_AI_TITLE}</h3>
        <p>{POOL_AI_DISCLOSURE}</p>
      </header>
      {!analysis ? (
        <div className="pool-report-ai-status">
          <p role="status">{running ? '正在生成并核对 AI 分析，规则报告可先阅读。' : message || 'AI 分析尚未生成。'}</p>
          <button type="button" className="rec-secondary" onClick={running ? onStop : onRetry}>
            {running ? '停止等待' : '重新生成 AI 分析'}
          </button>
        </div>
      ) : (
        <>
          <div className="pool-report-ai-summary"><h4>总体研判</h4><p>{analysis.summary}</p></div>
          {analysis.omitted ? <p role="status">{poolReportOmissionNote(analysis)}</p> : null}
          {POOL_AI_TOPICS.map(([key, label]) => (
            <section key={key} className="pool-report-ai-topic">
              <h4>{label}</h4>
              {!analysis.sections[key].length && <p>该主题暂无通过核验的观点。</p>}
              {analysis.sections[key].map((idea) => {
                const facts = poolReportEvidenceLabels(idea.evidence, evidenceIndex, idea.basis);
                return (
                  <article key={idea.title} className="pool-report-ai-idea">
                    <h5>{idea.title}</h5>
                    <p className="pool-report-related">关联商品：{poolReportIdeaProducts(idea, details)}</p>
                    {facts.length > 0 && (
                      <details className="pool-report-evidence" open>
                        <summary>原始证据</summary>
                        <ul>{facts.map((fact) => <li key={fact}>{fact}</li>)}</ul>
                      </details>
                    )}
                    <dl>
                      <div><dt>探索假设</dt><dd>{idea.hypothesis}</dd></div>
                      <div><dt>判断依据（待验证）</dt><dd>{idea.rationale}</dd></div>
                      <div><dt>执行动作</dt><dd>{idea.action}</dd></div>
                      <div><dt>继续／停止条件</dt><dd>{idea.signal}</dd></div>
                    </dl>
                  </article>
                );
              })}
            </section>
          ))}
        </>
      )}
    </section>
  );
}
