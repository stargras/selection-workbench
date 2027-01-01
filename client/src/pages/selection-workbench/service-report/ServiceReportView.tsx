import type { FC } from 'react';
import type { ServiceReport } from './types.ts';
import ReportHeader from './ReportHeader.tsx';
import ReportSummary from './ReportSummary.tsx';
import ReportSections from './ReportSections.tsx';
import './service-report.css';

export interface ServiceReportViewProps {
  report: ServiceReport;
  /** Parent-owned download of the same frozen snapshot; this view never builds a file. */
  onDownloadDetails: () => void;
}

/**
 * 服务商格式 detailed selection report reader: collapsible summary + chapter
 * directory on the left, report head and the eight chapters on the right.
 * Pure render of the injected frozen snapshot — no fetch, storage, plugin or
 * route changes.
 */
export const ServiceReportView: FC<ServiceReportViewProps> = ({
  report,
  onDownloadDetails,
}) => (
  <div className="srv-report">
    <div className="srv-layout">
      <aside className="srv-aside" aria-label="报告摘要与章节导航">
        <ReportSummary summary={report.summary} limits={report.limits} />
      </aside>
      <div className="srv-main">
        <ReportHeader header={report.header} />
        {report.details.some(detail => detail.aiJudgment) && (
          <details className="srv-ai-speech"><summary>加入小盘时保存的运营判断</summary>
            {report.details.filter(detail=>detail.aiJudgment).map(detail=><section key={detail.key}><h3>{detail.name}</h3><p>{detail.aiJudgment}</p></section>)}
          </details>
        )}
        {report.details.some(detail => detail.aiSpeech) && (
          <details className="srv-ai-speech">
            <summary>加入小盘时保存的 AI 推荐话术</summary>
            {report.details.filter(detail => detail.aiSpeech).map(detail =>
              <section key={detail.key}><h3>{detail.name}</h3><p>{detail.aiSpeech}</p></section>)}
          </details>
        )}
        <ReportSections report={report} onDownloadDetails={onDownloadDetails} />
      </div>
    </div>
  </div>
);

export default ServiceReportView;
