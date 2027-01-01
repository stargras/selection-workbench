// Pure saved-strategy rules and the selection funnel.
// No DOM, storage, clock, or network access lives here.
import { parseFlagship } from './rule-mapper.ts';
import {
  METRIC_RULE_LABELS,
  WINDOW_OPTIONS,
  conditionErrors,
  defaultConditions,
  metricRuleVerdict,
  metricRules,
  priceFilterVerdict,
  priceRangeBounds,
  productKey,
  windowMetricsAvailable,
  type Candidate,
  type Conditions,
  type MetricRuleId,
  type MetricWindow,
} from './recommendation-model.ts';

export const STRATEGY_STORAGE_KEY = 'selection-workbench:saved-strategies:v1';

export interface SavedStrategy {
  id: string;
  name: string;
  conditions: Conditions;
}

const trimmed = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Rebuilds a Conditions object from known keys only. Unknown keys (tokens,
 * endpoints, accounts) are dropped, never spread, so nothing but rules persist.
 */
export function normalizeStrategyConditions(input: unknown): Conditions {
  const defaults = defaultConditions();
  if (!isRecord(input)) return defaults;
  const window = input.window;
  return {
    category: trimmed(input.category),
    min: trimmed(input.min),
    max: trimmed(input.max),
    minGmv: trimmed(input.minGmv),
    minQty: trimmed(input.minQty),
    minClicks: trimmed(input.minClicks),
    maxVideos: trimmed(input.maxVideos),
    priceBasis: input.priceBasis === 'estimated' ? 'estimated' : 'exact',
    includeBand:
      typeof input.includeBand === 'boolean'
        ? input.includeBand
        : defaults.includeBand,
    excludeFlagship: input.excludeFlagship === true,
    window: WINDOW_OPTIONS.some((option) => option.value === window)
      ? (window as MetricWindow)
      : defaults.window,
  };
}

export function validateStrategyConditions(conditions: Conditions): string[] {
  return conditionErrors(conditions);
}

const canonicalNumber = (value: string): string => {
  if (!value) return '';
  const number = Number(value);
  return Number.isFinite(number) && number >= 0
    ? String(number)
    : `invalid:${value}`;
};

/**
 * Fixed-order signature used to tell whether the applied rules still match the
 * edited draft. Number formatting and surrounding spaces are normalized.
 */
export function strategySignature(conditions: Conditions): string {
  const normalized = normalizeStrategyConditions(conditions);
  const min = canonicalNumber(normalized.min),
    max = canonicalNumber(normalized.max);
  const rangeInvalid =
    !!min &&
    !!max &&
    !min.startsWith('invalid:') &&
    !max.startsWith('invalid:') &&
    Number(min) > Number(max);
  return JSON.stringify([
    normalized.category,
    normalized.window,
    normalized.priceBasis,
    normalized.excludeFlagship ? 1 : 0,
    min,
    max,
    canonicalNumber(normalized.minGmv ?? ''),
    canonicalNumber(normalized.minQty ?? ''),
    canonicalNumber(normalized.minClicks ?? ''),
    canonicalNumber(normalized.maxVideos ?? ''),
    rangeInvalid ? 'invalid-range' : '',
  ]);
}

/** Accepts raw JSON text or already parsed value; malformed input yields []. */
export function parseSavedStrategies(value: unknown): SavedStrategy[] {
  let raw = value;
  if (typeof value === 'string') {
    try {
      raw = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  const strategies: SavedStrategy[] = [],
    seen = new Set<string>();
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const id = trimmed(entry.id),
      name = trimmed(entry.name);
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    strategies.push({
      id,
      name,
      conditions: normalizeStrategyConditions(entry.conditions),
    });
  }
  return strategies;
}

export function serializeSavedStrategies(
  strategies: readonly SavedStrategy[],
): string {
  return JSON.stringify(
    strategies.map((entry) => ({
      id: trimmed(entry.id),
      name: trimmed(entry.name),
      conditions: normalizeStrategyConditions(entry.conditions),
    })),
  );
}

export type StrategyStepId = 'category' | 'flagship' | 'price' | MetricRuleId;
export interface StrategyStep {
  id: StrategyStepId;
  label: string;
  before: number;
  excluded: number;
  after: number;
  missing: number;
}

export interface StrategyEvaluation<T extends Candidate> {
  rawRows: number;
  rawUnique: number;
  duplicateCount: number;
  windowExcluded: number;
  windowValidCount: number;
  steps: StrategyStep[];
  matched: T[];
  errors: string[];
}

function step(
  id: StrategyStepId,
  label: string,
  before: number,
  after: number,
  missing = 0,
): StrategyStep {
  return { id, label, before, excluded: before - after, after, missing };
}

/**
 * Funnel: raw rows -> unique products -> window-valid -> each enabled rule in
 * fixed order. Every product is counted at its first failing rule only, so
 * rawUnique = windowExcluded + sum(steps.excluded) + matched always holds.
 */
export function evaluateStrategy<T extends Candidate>(
  items: readonly T[],
  conditions: Conditions,
): StrategyEvaluation<T> {
  const seen = new Set<string>();
  const unique: T[] = [];
  let duplicateCount = 0;
  for (const item of items) {
    const key = productKey(item.row);
    if (seen.has(key)) {
      duplicateCount++;
      continue;
    }
    seen.add(key);
    unique.push(item);
  }
  const window = conditions.window;
  let remaining = unique.filter((item) =>
    windowMetricsAvailable(item.row, window),
  );
  const windowExcluded = unique.length - remaining.length;
  const evaluation: StrategyEvaluation<T> = {
    rawRows: items.length,
    rawUnique: unique.length,
    duplicateCount,
    windowExcluded,
    windowValidCount: remaining.length,
    steps: [],
    matched: [],
    errors: [],
  };
  const errors = conditionErrors(conditions);
  if (errors.length) {
    evaluation.errors = errors;
    return evaluation;
  }
  const steps: StrategyStep[] = [];
  const category = trimmed(conditions.category);
  if (category) {
    const before = remaining.length;
    remaining = remaining.filter(
      (item) => trimmed(item.row?.category) === category,
    );
    steps.push(step('category', '本批商品类目', before, remaining.length));
  }
  if (conditions.excludeFlagship) {
    const before = remaining.length;
    let missing = 0;
    remaining = remaining.filter((item) => {
      const flagship =
        typeof item.flagship === 'boolean'
          ? item.flagship
          : parseFlagship(item.row?.flagshipRaw);
      if (flagship === null) {
        missing++;
        return true;
      }
      return flagship !== true;
    });
    steps.push(
      step('flagship', '排除旗舰店（未知保留）', before, remaining.length, missing),
    );
  }
  const bounds = priceRangeBounds(conditions);
  if (bounds.min !== null || bounds.max !== null) {
    const before = remaining.length;
    let missing = 0;
    remaining = remaining.filter((item) => {
      const verdict = priceFilterVerdict(
        item.row,
        conditions,
        bounds.min,
        bounds.max,
      );
      if (verdict === 'missing') missing++;
      return verdict === 'pass';
    });
    steps.push(
      step('price', '商品价格范围', before, remaining.length, missing),
    );
  }
  for (const rule of metricRules(conditions).rules) {
    const before = remaining.length;
    let missing = 0;
    remaining = remaining.filter((item) => {
      const verdict = metricRuleVerdict(item.row, rule, window);
      if (verdict === 'missing') {
        missing++;
        return false;
      }
      return verdict === 'pass';
    });
    steps.push(
      step(rule.id, METRIC_RULE_LABELS[rule.id], before, remaining.length, missing),
    );
  }
  evaluation.steps = steps;
  evaluation.matched = remaining;
  return evaluation;
}
