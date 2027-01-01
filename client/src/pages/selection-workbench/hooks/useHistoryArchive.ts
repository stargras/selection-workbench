// History read/write hooks. Reads stay retryable on demand; every write keeps
// `retry: false` so a failed archive is never silently re-sent.
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type {
  ArchiveHistoryRequest,
  ArchiveHistoryResponse,
  HistoryBatchListResponse,
} from '@shared/history.interface';
import { historyApi } from '../history-api';
import {
  applyHistoryOverrides,
  buildHistoryArchive,
  type HistoryArchiveOverride,
} from '../history-input-model';

export const historyKeys = {
  all: ['selection-history'] as const,
  configuration: ['selection-history', 'configuration'] as const,
  batches: ['selection-history', 'batches'] as const,
};

export function useHistoryConfiguration(enabled = true) {
  return useQuery({
    queryKey: historyKeys.configuration,
    queryFn: () => historyApi.configuration(),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

/** Cursor pages are looped by the caller; the first page is never all history. */
export function useHistoryBatches() {
  return useInfiniteQuery({
    queryKey: historyKeys.batches,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => historyApi.batches(pageParam ?? undefined),
    getNextPageParam: (last: HistoryBatchListResponse): string | undefined =>
      last.hasMore && last.nextCursor ? last.nextCursor : undefined,
    retry: false,
    staleTime: 15_000,
  });
}

export function useConfirmHistoryDay() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (batchId: string) => historyApi.confirmDay(batchId),
    retry: false,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: historyKeys.all });
    },
  });
}

export interface HistoryArchiveInput {
  data: unknown;
  provenance: 'current' | 'history';
  override?: HistoryArchiveOverride;
}

export interface HistoryArchiveOutcome {
  request: ArchiveHistoryRequest;
  response: ArchiveHistoryResponse;
}

/**
 * The stable key comes from the business content, so re-archiving the same
 * batch (a retry, or the same file twice) cannot double count.
 */
export function useHistoryArchive() {
  const queryClient = useQueryClient();
  return useMutation<HistoryArchiveOutcome, unknown, HistoryArchiveInput>({
    mutationFn: async (input: HistoryArchiveInput) => {
      const built = await buildHistoryArchive(input.data, input.provenance);
      const request = input.override
        ? await applyHistoryOverrides(built, input.override)
        : built;
      const response = await historyApi.archive(request);
      return { request, response };
    },
    retry: false,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: historyKeys.all });
    },
  });
}
