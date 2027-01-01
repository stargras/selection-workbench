// Read-side history hooks for the recommendation cards.
//
// Every matched product id is queried (chunked, never only the first six), and
// the query key isolates product ids, comparable scopes, range, metric and
// window, so a stale response can never overwrite a newer selection.
//
// Scope rule: when the loaded batch has no verified comparable scope, the query
// sends `scopes: []` so the stored history of the same product ids and window is
// still viewable — each card then shows one stored scope at a time and marks it
// as not comparable with the current batch. Nothing is upgraded to verified here.
import { useMemo } from 'react';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import {
  chunkHistoryIds,
  isHistoryDate,
  scopeSignature,
  uniqueHistoryScopes,
  verifiedScopeSignatures,
} from '../history-trend-model';
import { historyApi, historyError } from '../history-api';
import type {
  HistoryBatch,
  HistoryFollowup,
  HistoryMetric,
  HistoryObservation,
  HistoryQueryResponse,
  HistoryRange,
  HistoryScope,
  ProductHistory,
  SaveHistoryFollowupRequest,
} from '@shared/history.interface';

export const HISTORY_QUERY_ROOT = ['selection-history', 'query'] as const;
export const HISTORY_BATCH_ROOT = ['selection-history', 'batches'] as const;
export const HISTORY_FOLLOWUP_ROOT = ['selection-history', 'followups'] as const;

export interface ProductHistoryArgs {
  /** Projected observations of the loaded batch; the only scope source. */
  observations: readonly HistoryObservation[];
  /** Deduplicated ids of every sorted (matched) product. */
  productIds: readonly string[];
  windowKey: string;
  metric: HistoryMetric;
  range: HistoryRange;
  start: string;
  end: string;
}

export interface ProductHistoryState {
  /** productId -> every stored scope of that product, newest response order kept. */
  historiesByProduct: Map<string, ProductHistory[]>;
  batches: HistoryBatch[];
  readAt: string;
  /** Current-batch scopes (all verification states). */
  scopes: HistoryScope[];
  /** Only scopes the server/input model marked verified. */
  verifiedScopes: HistoryScope[];
  verifiedSignatures: string[];
  scopeIssue: string;
  storedScopeCount: number;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  error: string;
  retry: () => void;
  followups: Map<string, HistoryFollowup>;
  followupLoading: boolean;
  followupError: string;
  followupRetry: () => void;
  saveFollowup: (request: SaveHistoryFollowupRequest) => void;
  isSavingFollowup: boolean;
  saveError: string;
  savedFollowup: HistoryFollowup | null;
  resetSaveState: () => void;
}

export function useProductHistory(args: ProductHistoryArgs): ProductHistoryState {
  const queryClient = useQueryClient();
  const { observations, productIds, windowKey, metric, range, start, end } = args;

  const scopes = useMemo<HistoryScope[]>(
    () => uniqueHistoryScopes(observations, windowKey),
    [observations, windowKey],
  );
  const verifiedSignatures = useMemo<string[]>(
    () => verifiedScopeSignatures(scopes),
    [scopes],
  );
  const verifiedScopes = useMemo<HistoryScope[]>(
    () =>
      scopes.filter(
        (scope) => verifiedSignatures.includes(scopeSignature(scope)),
      ),
    [scopes, verifiedSignatures],
  );
  // No verified current scope -> ask for every stored scope of this window
  // instead of filtering by a key that can never match the archived records.
  const requestScopes = verifiedScopes;
  const scopeKeys = useMemo<string>(
    () => requestScopes.map(scopeSignature).join('|'),
    [requestScopes],
  );
  const chunks = useMemo<string[][]>(
    () => chunkHistoryIds(productIds, 100),
    [productIds],
  );
  const rangeReady = isHistoryDate(start) && isHistoryDate(end) && start <= end;
  const scopeIssue = useMemo<string>(() => {
    if (!observations.length) {
      return '本批历史口径尚未就绪（未识别到可归档的快照字段）：下面只展示该商品已存的历史口径，不能与当前档位直接比较。';
    }
    if (!verifiedSignatures.length) {
      return '当前批次口径待核：下面展示的是该商品已存的历史口径，可逐条查看，但不能与当前档位直接比较，也不合并不同口径。';
    }
    return '';
  }, [observations.length, verifiedSignatures.length]);

  const historyQueries = useQueries({
    queries: chunks.map((ids: string[]) => ({
      queryKey: [
        'selection-history',
        'query',
        ids,
        scopeKeys,
        range,
        start,
        end,
        metric,
        windowKey,
      ] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        historyApi.query(
          {
            productIds: ids,
            start,
            end,
            range,
            metric,
            windowKey,
            scopes: requestScopes,
          },
          signal,
        ),
      enabled: rangeReady && ids.length > 0,
      retry: false,
      staleTime: 30_000,
      gcTime: 300_000,
    })),
  });

  const followupQueries = useQueries({
    queries: chunks.map((ids: string[]) => ({
      queryKey: ['selection-history', 'followups', ids] as const,
      queryFn: () => historyApi.followups(ids),
      enabled: ids.length > 0,
      retry: false,
      staleTime: 30_000,
      gcTime: 300_000,
    })),
  });

  const historiesByProduct = new Map<string, ProductHistory[]>();
  const batchMap = new Map<string, HistoryBatch>();
  const storedScopeKeys = new Set<string>();
  let readAt = '';
  let reading = false;
  let readFailed = false;
  let readErrorMessage = '';
  for (const result of historyQueries) {
    if (result.isFetching) reading = true;
    if (result.isError) {
      readFailed = true;
      readErrorMessage = readErrorMessage || historyError(result.error);
    }
    const data = result.data as HistoryQueryResponse | undefined;
    if (!data) continue;
    for (const history of data.histories) {
      storedScopeKeys.add(history.scopeKey);
      const list = historiesByProduct.get(history.productId) ?? [];
      // Every scope stays a separate entry; a covered product is never merged
      // or overwritten by another scope from the same response.
      if (!list.some((entry) => entry.scopeKey === history.scopeKey)) {
        list.push(history);
      }
      historiesByProduct.set(history.productId, list);
    }
    for (const batch of data.batches) batchMap.set(batch.batchId, batch);
    if (data.readAt) readAt = data.readAt;
  }
  const isLoading = historyQueries.some((result) => result.isLoading);

  const followups = new Map<string, HistoryFollowup>();
  let followupFailed = false;
  let followupErrorMessage = '';
  let followupLoading = false;
  for (const result of followupQueries) {
    if (result.isFetching) followupLoading = true;
    if (result.isError) {
      followupFailed = true;
      followupErrorMessage = followupErrorMessage || historyError(result.error);
    }
    const data = result.data;
    if (!data) continue;
    for (const followup of data.items) followups.set(followup.productId, followup);
  }

  const mutation = useMutation({
    mutationFn: (body: SaveHistoryFollowupRequest) => historyApi.saveFollowup(body),
    retry: false,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['selection-history', 'followups'] });
    },
  });

  return {
    historiesByProduct,
    batches: [...batchMap.values()],
    readAt,
    scopes,
    verifiedScopes,
    verifiedSignatures,
    scopeIssue,
    storedScopeCount: storedScopeKeys.size,
    isLoading,
    isFetching: reading,
    isError: readFailed,
    error: readErrorMessage,
    retry: () => {
      for (const result of historyQueries) void result.refetch();
    },
    followups,
    followupLoading,
    followupError: followupFailed ? followupErrorMessage : '',
    followupRetry: () => {
      for (const result of followupQueries) void result.refetch();
    },
    saveFollowup: (request: SaveHistoryFollowupRequest) => {
      mutation.mutate(request);
    },
    isSavingFollowup: mutation.isPending,
    saveError: mutation.isError ? historyError(mutation.error) : '',
    savedFollowup: mutation.data ?? null,
    resetSaveState: () => {
      mutation.reset();
    },
  };
}
