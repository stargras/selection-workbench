import { localJson } from '../../lib/local-api';
import {
  HISTORY_API,
  type ArchiveHistoryRequest,
  type ArchiveHistoryResponse,
  type HistoryQueryRequest,
  type HistoryQueryResponse,
  type HistoryBatchListResponse,
  type HistoryConfigurationResponse,
  type HistoryFollowupListResponse,
  type SaveHistoryFollowupRequest,
  type HistoryFollowup,
} from '@shared/history.interface';

async function request<T>(method: 'GET' | 'POST' | 'PUT', url: string,
  data?: unknown, params?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    for (const entry of Array.isArray(value) ? value : [value]) query.append(key, String(entry));
  }
  return localJson<T>(url + (query.size ? '?' + query : ''), { method, signal, body: data === undefined ? undefined : JSON.stringify(data) });
}
export const historyApi = {
  configuration: (): Promise<HistoryConfigurationResponse> => request('GET', HISTORY_API.configuration),
  archive: (body: ArchiveHistoryRequest, signal?: AbortSignal): Promise<ArchiveHistoryResponse> =>
    request('POST', HISTORY_API.archive, body, undefined, signal),
  query: (body: HistoryQueryRequest, signal?: AbortSignal): Promise<HistoryQueryResponse> =>
    request('POST', HISTORY_API.query, body, undefined, signal),
  batches: (cursor?: string): Promise<HistoryBatchListResponse> =>
    request('GET', HISTORY_API.batches, undefined, cursor ? { cursor } : undefined),
  confirmDay: (batchId: string): Promise<HistoryBatchListResponse> =>
    request('POST', HISTORY_API.confirm, { batchId }),
  followups: (productIds: string[]): Promise<HistoryFollowupListResponse> =>
    request('GET', HISTORY_API.followups, undefined, { productIds }),
  saveFollowup: (body: SaveHistoryFollowupRequest): Promise<HistoryFollowup> =>
    request('PUT', HISTORY_API.followups, body),
};
export function historyError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const response: unknown = error.response;
    if (typeof response === 'object' && response !== null && 'data' in response) {
      const data: unknown = response.data;
      if (typeof data === 'object' && data !== null && 'error' in data) {
        const detail: unknown = data.error;
        if (typeof detail === 'object' && detail !== null && 'message' in detail && typeof detail.message === 'string')
          return detail.message;
      }
    }
  }
  return error instanceof Error ? error.message : '历史读写失败，请重试；当前推荐数据保留。';
}
