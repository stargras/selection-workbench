import type { FormEvent } from 'react';
import { Sparkles } from 'lucide-react';
import { Textarea } from '@client/src/components/ui/textarea';
import type { SelectionBatch } from './ai-workflow-adapter';

export interface AiWorkflowQueryProps {
  batch: SelectionBatch | null;
  query: string;
  hasResult: boolean;
  busy: boolean;
  inquiring: boolean;
  pickCount: number;
  onQueryChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCompare: () => void;
}

export default function AiWorkflowQuery({
  batch,
  query,
  hasResult,
  busy,
  inquiring,
  pickCount,
  onQueryChange,
  onSubmit,
  onCompare,
}: AiWorkflowQueryProps) {
  if (!batch?.ready) return null;
  const itemsLength = batch.items.length;
  return (
    <form className="ai-workflow-query" onSubmit={onSubmit}>
      <Textarea
        rows={3}
        maxLength={600}
        value={query}
        disabled={busy || inquiring}
        aria-label={hasResult ? '继续追问' : '输入选品问题'}
        placeholder={hasResult ? '继续追问' : '输入选品问题'}
        onChange={(event) => onQueryChange(event.target.value)}
      />
      <div className="ai-workflow-query-actions">
        {hasResult && pickCount > 1 && (
          <button
            type="button"
            className="rec-secondary"
            disabled={busy || inquiring}
            onClick={onCompare}
          >
            比较入选商品
          </button>
        )}
        <button
          type="submit"
          className="rec-primary"
          disabled={busy || inquiring || !itemsLength || !query.trim()}
        >
          <Sparkles />
          {hasResult ? '发送追问' : '发送问题'}
        </button>
      </div>
    </form>
  );
}
