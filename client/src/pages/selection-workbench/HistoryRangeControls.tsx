import { useState } from 'react';
import { CalendarDays, RefreshCw, RotateCcw } from 'lucide-react';
import { Button } from '@client/src/components/ui/button';
import { Calendar } from '@client/src/components/ui/calendar';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@client/src/components/ui/popover';
import type { HistoryRange } from '@shared/history.interface';
import {
  defaultHistoryRange,
  historyRangeIssues,
  normalizeHistoryRange,
  rangeSummary,
  shanghaiToday,
  type HistoryRangeValue,
} from './history-trend-model';

const RANGE_OPTIONS: ReadonlyArray<{ value: HistoryRange; label: string }> = [
  { value: 'intraday', label: '日内' },
  { value: 'seven-days', label: '近7日' },
  { value: 'custom', label: '自选日期' },
];

export interface HistoryRangeControlsProps {
  value: HistoryRangeValue;
  onChange: (next: HistoryRangeValue) => void;
  /** Read status of the current history query (coverage/matched counts). */
  status?: string;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
}

interface DateFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
}

function DateField({ id, label, value, onChange }: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const today = shanghaiToday();
  const selected = value ? new Date(`${value}T00:00:00+08:00`) : undefined;
  return (
    <div className="history-range-field">
      <label htmlFor={id}>{label}</label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            size="sm"
            className="history-date-trigger"
          >
            <CalendarDays aria-hidden="true" />
            {value || '选择日期'}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected}
            disabled={(day: Date) => shanghaiToday(day) > today}
            onSelect={(next: Date | undefined) => {
              if (!next) return;
              onChange(shanghaiToday(next));
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

export default function HistoryRangeControls({
  value,
  onChange,
  status,
  loading,
  error,
  onRetry,
}: HistoryRangeControlsProps) {
  const issues = historyRangeIssues(value);
  return (
    <section className="history-trend history-range" aria-label="历史趋势时间范围">
      <div className="history-range-head">
        <h3>历史趋势范围</h3>
      </div>
      <div className="history-range-tabs" role="group" aria-label="历史范围">
        {RANGE_OPTIONS.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant={value.range === option.value ? 'default' : 'outline'}
            aria-pressed={value.range === option.value}
            onClick={() =>
              onChange(normalizeHistoryRange({ ...value, range: option.value }))
            }
          >
            {option.label}
          </Button>
        ))}
      </div>
      <div className="history-range-dates">
        {value.range === 'custom' && (
          <DateField
            id="history-start-date"
            label="起始日期"
            value={value.start}
            onChange={(next) =>
              onChange({ ...value, range: 'custom', start: next })
            }
          />
        )}
        <DateField
          id="history-end-date"
          label="截止日期"
          value={value.end}
          onChange={(next) => onChange(normalizeHistoryRange({ ...value, end: next }))}
        />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="重置为近7日"
          onClick={() => onChange(defaultHistoryRange())}
        >
          <RotateCcw aria-hidden="true" />
          重置
        </Button>
      </div>
      <p className="history-range-summary">{rangeSummary(value)}</p>
      {issues.length > 0 && (
        <p className="history-range-issue" role="alert">
          {issues.join(' ')}
        </p>
      )}
      {error && (
        <div className="history-range-issue" role="alert">
          <span>{error}</span>
          {onRetry && (
            <Button type="button" size="sm" variant="outline" onClick={onRetry}>
              <RefreshCw aria-hidden="true" />
              重试
            </Button>
          )}
        </div>
      )}
      {status && (
        <p className="history-hint" role="status" aria-live="polite">
          {status}
          {loading ? ' · 读取中' : ''}
        </p>
      )}
    </section>
  );
}
