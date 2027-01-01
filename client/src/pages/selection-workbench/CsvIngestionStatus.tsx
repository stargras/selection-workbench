import { useSyncExternalStore } from 'react';

import { dataIngestionBridge } from './data-ingestion-bridge';
import {
  buildCsvIngestionSteps,
  type IngestionStepState,
} from './data-ingestion-model';

const CSV_SHORT_STATES: Record<string, Record<IngestionStepState, string>> = {
  'csv-file': { pending: '未选择', active: '读取中', done: '已读取', failed: '失败', cancelled: '已取消' },
  'csv-parse': { pending: '未解析', active: '解析中', done: '已解析', failed: '失败', cancelled: '已取消' },
  'csv-load': { pending: '未载入', active: '载入中', done: '已载入', failed: '失败', cancelled: '已取消' },
};

const badgeText = (key: string, state: IngestionStepState): string =>
  CSV_SHORT_STATES[key]?.[state] ?? '';

// CSV 独立导入分支：只读 branch=csv 的真实阶段，不推进店铺五步。
const CsvIngestionStatus = () => {
  const ingestion = useSyncExternalStore(
    dataIngestionBridge.subscribe,
    dataIngestionBridge.getSnapshot,
    dataIngestionBridge.getSnapshot,
  );
  if (ingestion.branch !== 'csv') return null;
  const steps = buildCsvIngestionSteps(ingestion);
  const failed =
    ingestion.phase === 'failed' || ingestion.phase === 'cancelled';

  return (
    <section
      className="csv-ingestion"
      aria-labelledby="csv-ingestion-title"
      data-phase={ingestion.phase}
    >
      <div className="data-ingestion-head">
        <h3 id="csv-ingestion-title">CSV导入</h3>
      </div>
      <ol className="data-ingestion-steps">
        {steps.map((step) => (
          <li
            key={step.key}
            className="data-ingestion-step"
            data-state={step.state}
            data-step={step.key}
          >
            <div className="data-ingestion-step-head">
              <span className="data-ingestion-label">{step.label}</span>
              <span className="data-ingestion-badge" data-state={step.state}>
                {step.key === 'csv-load' && ingestion.phase === 'awaiting-confirmation'
                  ? '待确认'
                  : badgeText(step.key, step.state)}
              </span>
            </div>
          </li>
        ))}
      </ol>
      {failed && ingestion.message ? (
        <p
          className="note"
          role="status"
          aria-live="polite"
          data-error="true"
        >
          {ingestion.message}
        </p>
      ) : null}
    </section>
  );
};

export default CsvIngestionStatus;
