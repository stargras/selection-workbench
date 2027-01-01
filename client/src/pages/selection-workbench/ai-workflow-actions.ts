/**
 * One immutable AI snapshot for pool, inquiry and report.
 *
 * Every check runs against the latest real batch: import revision, full product
 * id, window and the current ban evidence. The AI row is the immutable source
 * of metrics; only manual fields (evidence, quote, review, saved decision) are
 * refreshed from the current batch. Nothing here writes or reads storage.
 */
import {
  productKey,
  type Candidate,
  type Conditions,
  type Criterion,
  type Direction,
  type PoolEntry,
} from './recommendation-model';
import type { AiPick, Decision } from './ai-judgment';

const text = (value: unknown): string =>
  value === null || value === undefined ? '' : String(value).trim();

export interface AiPoolEntry extends PoolEntry<Candidate> {
  /** The verified review carried to pool, inquiry and report. */
  aiDecision?: Decision;
  aiReason?: string;
  aiNextStep?: string;
}

export interface AiEntrySource {
  /** Batch the AI result belongs to (controller batch key). */
  expectedBatchKey: string;
  /** Latest published import revision of the live snapshot. */
  currentBatchKey: string;
  items: readonly Candidate[];
}

export interface AiEntryMetadata {
  criterion: Criterion;
  direction: Direction;
  selectedAt: string;
}

export function entriesForAiPicks(
  picks: readonly AiPick[],
  conditions: Conditions,
  source: AiEntrySource,
  metadata: AiEntryMetadata,
): AiPoolEntry[] {
  if (!source.expectedBatchKey || source.expectedBatchKey !== source.currentBatchKey) {
    throw new Error('采集批次已更新，请使用本批 AI 结果。');
  }
  const current = new Map(source.items.map((item) => [productKey(item.row), item]));
  const seen = new Set<string>();
  return picks.map((pick) => {
    const key = productKey(pick.item.row);
    const item = current.get(key);
    if (!key || !item || seen.has(key) || pick.window !== conditions.window) {
      throw new Error('所选 AI 商品与当前批次无法核对。');
    }
    const aiId = text(pick.item.row?.productId);
    const liveId = text(item.row?.productId);
    if (!aiId || !liveId || typeof pick.item.row?.productId !== 'string' ||
        typeof item.row?.productId !== 'string' || aiId !== liveId) {
      throw new Error('所选 AI 商品ID与当前批次不一致，请重新分析。');
    }
    if (item.customerEvidence?.banConfirmed && text(item.customerEvidence?.banBasis)) {
      throw new Error('所选商品已有禁选依据，请重新分析。');
    }
    seen.add(key);
    const entry: AiPoolEntry = {
      key,
      item: {
        ...structuredClone(pick.item),
        customerEvidence: item.customerEvidence,
        quoteSummary: item.quoteSummary,
        review: item.review,
        savedDecision: item.savedDecision,
      },
      conditions,
      criterion: metadata.criterion,
      direction: metadata.direction,
      selectedAt: metadata.selectedAt,
      included: true,
      note: '',
      aiJudgment: pick.analysis,
      aiDecision: pick.decision,
      aiReason: pick.reason,
      aiNextStep: pick.nextStep,
    };
    return structuredClone(entry);
  });
}

/**
 * Call once with the whole selection, then persist once. Existing entries win,
 * so an operator note is never overwritten by a repeated add.
 */
export function appendAiPoolEntries<Entry extends { key: string }>(
  existing: readonly Entry[],
  additions: readonly Entry[],
): Entry[] {
  const keys = new Set(existing.map((entry) => entry.key));
  const fresh = additions.filter((entry) => {
    if (!entry.key || keys.has(entry.key)) return false;
    keys.add(entry.key);
    return true;
  });
  return [...existing, ...fresh];
}
