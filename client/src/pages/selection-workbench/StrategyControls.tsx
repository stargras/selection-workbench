import { useState } from 'react';
import { BookmarkPlus, Check, Save } from 'lucide-react';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import { Label } from '@client/src/components/ui/label';
import type { Conditions } from './recommendation-model';
import type { SavedStrategy } from './strategy-model';

export interface StrategyControlsProps {
  conditions: Conditions;
  updateConditions: (patch: Partial<Conditions>) => void;
  strategies: readonly SavedStrategy[];
  selectedId: string;
  storageError: string;
  /** Inline threshold validation messages (same validator the engine uses). */
  errors: readonly string[];
  dirty: boolean;
  hasRun: boolean;
  notice: string;
  onSelect: (id: string) => void;
  /** Returns an error message, or '' when the rules were saved. */
  onSave: (name: string) => string;
  /** Returns an error message, or '' when the rules were updated. */
  onUpdate: (id: string) => string;
  onApply: () => void;
}

interface ThresholdField {
  key: 'minGmv' | 'minQty' | 'minClicks' | 'maxVideos';
  label: string;
  placeholder: string;
}

const THRESHOLDS: readonly ThresholdField[] = [
  {
    key: 'minGmv',
    label: '最低销售额（GMV，元）',
    placeholder: '不限',
  },
  {
    key: 'minQty',
    label: '最低销量（件）',
    placeholder: '不限',
  },
  {
    key: 'minClicks',
    label: '最低点击量（次）',
    placeholder: '不限',
  },
  {
    key: 'maxVideos',
    label: '带货视频数上限（条）',
    placeholder: '不限',
  },
];

export default function StrategyControls({
  conditions,
  updateConditions,
  strategies,
  selectedId,
  storageError,
  errors,
  dirty,
  hasRun,
  notice,
  onSelect,
  onSave,
  onUpdate,
  onApply,
}: StrategyControlsProps) {
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const selected =
    strategies.find((entry) => entry.id === selectedId) ?? null;

  const save = () => {
    const error = onSave(name);
    if (error) {
      setMessage(error);
      return;
    }
    setMessage(`已保存策略「${name.trim()}」`);
    setName('');
  };

  const update = () => {
    if (!selected) {
      setMessage('请先选择要更新的策略。');
      return;
    }
    const error = onUpdate(selected.id);
    if (error) {
      setMessage(error);
      return;
    }
    setMessage(`已更新策略「${selected.name}」· 未生效`);
  };

  return (
    <section className="rec-strategy" aria-labelledby="rec-strategy-title">
      <div className="rec-strategy-head">
        <h2 id="rec-strategy-title">选品策略与阈值</h2>
        <small>
          {hasRun ? (dirty ? '规则已修改 · 未生效' : '结果按当前规则') : '未生成'}
        </small>
      </div>
      <div className="rec-strategy-grid">
        {THRESHOLDS.map((field) => {
          const id = `rec-strategy-${field.key}`;
          return (
            <div className="rec-strategy-field" key={field.key}>
              <Label htmlFor={id}>{field.label}</Label>
              <Input
                id={id}
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                aria-label={field.label}
                placeholder={field.placeholder}
                value={conditions[field.key] ?? ''}
                onChange={(event) =>
                  updateConditions({ [field.key]: event.target.value })
                }
              />
            </div>
          );
        })}
      </div>
      <p className="rec-strategy-scope">
        留空不筛 · 0 有效 · 缺数在启用时剔除
      </p>
      {errors.length > 0 && (
        <p className="rec-strategy-error" role="alert">
          {errors.join(' ')}
        </p>
      )}
      {storageError && (
        <p className="rec-strategy-error" role="alert">
          {storageError}
        </p>
      )}
      <div className="rec-strategy-save">
        <div className="rec-strategy-name">
          <Label htmlFor="rec-strategy-name">策略名称</Label>
          <Input
            id="rec-strategy-name"
            type="text"
            aria-label="策略名称"
            placeholder="策略名称"
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <Button
          type="button"
          size="sm"
          className="rec-secondary"
          disabled={!name.trim()}
          onClick={save}
        >
          <BookmarkPlus aria-hidden="true" />
          保存为新策略
        </Button>
        <div className="rec-strategy-select">
          <Label htmlFor="rec-strategy-pick">已保存策略</Label>
          <select
            id="rec-strategy-pick"
            aria-label="已保存的策略"
            value={selectedId}
            onChange={(event) => {
              setMessage('');
              onSelect(event.target.value);
            }}
          >
            <option value="">未选择策略</option>
            {strategies.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </div>
        <Button
          type="button"
          size="sm"
          className="rec-secondary"
          disabled={!selected}
          onClick={update}
        >
          <Save aria-hidden="true" />
          更新策略
        </Button>
        <Button
          type="button"
          size="sm"
          className="rec-primary"
          disabled={!selected}
          onClick={() => {
            setMessage('');
            onApply();
          }}
        >
          <Check aria-hidden="true" />
          应用策略
        </Button>
      </div>
      {(notice || message) && (
        <p className="rec-strategy-notice" role="status" aria-live="polite">
          {message || notice}
        </p>
      )}
    </section>
  );
}
