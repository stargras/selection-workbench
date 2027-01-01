import { useMemo, useRef, useState } from 'react';
import type { Conditions } from '../recommendation-model';
import {
  STRATEGY_STORAGE_KEY,
  normalizeStrategyConditions,
  parseSavedStrategies,
  serializeSavedStrategies,
  validateStrategyConditions,
  type SavedStrategy,
} from '../strategy-model';

/** Only the chosen strategy id is remembered; never rules or any data. */
export const SELECTED_STRATEGY_KEY =
  'selection-workbench:saved-strategies:selected:v1';

const BLOCKED_MESSAGE =
  '已保存的策略记录格式不符合要求，原记录未覆盖；请先导出或清理当前浏览器存储后再保存。';

interface SelectedRecord {
  id?: unknown;
}

function readStrategies(): { strategies: SavedStrategy[]; error: string } {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STRATEGY_STORAGE_KEY);
  } catch {
    return {
      strategies: [],
      error:
        '浏览器存储不可用，已保存的策略无法读取；本次仍可使用规则，但刷新后不会保留。',
    };
  }
  if (!raw) return { strategies: [], error: '' };
  const strategies = parseSavedStrategies(raw);
  if (strategies.length) return { strategies, error: '' };
  let emptyList = false;
  try {
    const value: unknown = JSON.parse(raw);
    emptyList = Array.isArray(value) && value.length === 0;
  } catch {
    emptyList = false;
  }
  return emptyList
    ? { strategies: [], error: '' }
    : { strategies: [], error: BLOCKED_MESSAGE };
}

function readSelectedId(strategies: readonly SavedStrategy[]): string {
  try {
    const raw = localStorage.getItem(SELECTED_STRATEGY_KEY);
    if (!raw) return '';
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return '';
    const id = (value as SelectedRecord).id;
    if (typeof id !== 'string') return '';
    const trimmed = id.trim();
    return strategies.some((entry) => entry.id === trimmed) ? trimmed : '';
  } catch {
    return '';
  }
}

export interface SavedStrategiesState {
  strategies: SavedStrategy[];
  selectedId: string;
  selected: SavedStrategy | null;
  /** A previous selection was restored; rules still need explicit applying. */
  restoredSelection: boolean;
  storageError: string;
  select: (id: string) => void;
  save: (name: string, conditions: Conditions) => string;
  update: (id: string, conditions: Conditions) => string;
}

export function useSavedStrategies(): SavedStrategiesState {
  const initial = useMemo(readStrategies, []);
  const [strategies, setStrategies] = useState<SavedStrategy[]>(
    initial.strategies,
  );
  const [selectedId, setSelectedId] = useState<string>(() =>
    readSelectedId(initial.strategies),
  );
  const [storageError, setStorageError] = useState(initial.error);
  // A malformed record must stay untouched: block writes instead of overwriting.
  const blocked = useRef(initial.error === BLOCKED_MESSAGE);

  function persist(next: SavedStrategy[]): string {
    if (blocked.current) return BLOCKED_MESSAGE;
    try {
      localStorage.setItem(
        STRATEGY_STORAGE_KEY,
        serializeSavedStrategies(next),
      );
    } catch {
      const message = '策略未能写入当前浏览器存储，请检查浏览器设置后重试。';
      setStorageError(message);
      return message;
    }
    setStorageError('');
    setStrategies(next);
    return '';
  }

  function select(id: string): void {
    const target = strategies.find((entry) => entry.id === id);
    if (!target) {
      setSelectedId('');
      return;
    }
    setSelectedId(id);
    try {
      localStorage.setItem(SELECTED_STRATEGY_KEY, JSON.stringify({ id }));
    } catch {
      setStorageError('已选择策略，但未能在当前浏览器记住该选择。');
    }
  }

  function save(name: string, conditions: Conditions): string {
    const label = name.trim();
    if (!label) return '请先填写策略名称。';
    const invalid = validateStrategyConditions(conditions);
    if (invalid.length) return invalid.join(' ');
    if (strategies.some((entry) => entry.name === label))
      return '已有同名策略。请选择该策略后使用“更新策略”，同名不会自动覆盖。';
    const entry: SavedStrategy = {
      id: `strategy-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      name: label,
      conditions: normalizeStrategyConditions(conditions),
    };
    const writeError = persist([...strategies, entry]);
    if (writeError) return writeError;
    setSelectedId(entry.id);
    try {
      localStorage.setItem(SELECTED_STRATEGY_KEY, JSON.stringify({ id: entry.id }));
    } catch {
      /* Selection memory is optional; the saved rules are already written. */
    }
    return '';
  }

  function update(id: string, conditions: Conditions): string {
    const target = strategies.find((entry) => entry.id === id);
    if (!target) return '请选择要更新的策略。';
    const invalid = validateStrategyConditions(conditions);
    if (invalid.length) return invalid.join(' ');
    return persist(
      strategies.map((entry) =>
        entry.id === id
          ? {
              ...entry,
              conditions: normalizeStrategyConditions(conditions),
            }
          : entry,
      ),
    );
  }

  return {
    strategies,
    selectedId,
    selected: strategies.find((entry) => entry.id === selectedId) ?? null,
    restoredSelection: !!selectedId,
    storageError,
    select,
    save,
    update,
  };
}

export default useSavedStrategies;
