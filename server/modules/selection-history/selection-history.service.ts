import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import {
  HISTORY_METRICS,
  isHistoryMetric,
  type ArchiveHistoryResponse,
  type HistoryBatch,
  type HistoryBatchListResponse,
  type HistoryConfigurationResponse,
  type HistoryFollowup,
  type HistoryFollowupListResponse,
  type HistoryObservation,
  type HistoryQueryResponse,
  type HistoryScope,
  type HistorySignal,
  type HistorySnapshot,
  type ProductHistory,
} from '../../../shared/history.interface';
import type { ArchiveHistoryRequestDto } from './archive-history.dto';
import type { ConfirmHistoryBatchDto, SaveHistoryFollowupDto } from './history-actions.dto';
import {
  BASE_MAX_PAGES,
  HISTORY_BASE,
  HISTORY_TABLES,
  type HistoryTableKey,
} from './history-config';
import {
  HistoryBaseRepository,
  dateRangeConditions,
  textCondition,
} from './history-base.repository';
import { historyRetentionStart, outOfHistoryRetentionDate } from './history-retention';
import {
  buildBatch,
  buildSnapshot,
  mapBatchRow,
  mapSnapshotRow,
  normalizeObservation,
  toBatchFields,
  toFollowupFields,
  toSignalFields,
  toSnapshotFields,
  type BaseFields,
  type MappedBatchRow,
} from './history-mapper';
import {
  archiveStatusText,
  batchIdOfGroup,
  buildProductHistory,
  dayEndStatusText,
  enumerateDates,
  followupStableId,
  groupObservations,
  sanitizeRawFields,
  scopeKeyOf,
  sevenDayDates,
  shanghaiDayStartMs,
  snapshotStableId,
  todayInShanghai,
  type ObservationGroup,
} from './history-model';
import type { HistoryBatchQueryDto, HistoryQueryRequestDto } from './history-query.dto';

const MAX_HISTORY_CELLS = 2000;

/** 异口径证据索引键：商品 + 统计窗口 + 业务日期。 */
const evidenceKey = (
  productId: string,
  windowKey: string,
  date: string,
): string => [productId, windowKey, date].join('\u0001');

@Injectable()
export class SelectionHistoryService {
  private readonly logger = new Logger(SelectionHistoryService.name);

  constructor(private readonly repository: HistoryBaseRepository) {}

  getConfiguration(): HistoryConfigurationResponse {
    const keys = Object.keys(HISTORY_TABLES) as HistoryTableKey[];
    return {
      baseName: HISTORY_BASE.name,
      baseUrl: HISTORY_BASE.url,
      timeZone: HISTORY_BASE.timeZone,
      schemaVersion: HISTORY_BASE.schemaVersion,
      tables: keys.map((key) => ({
        name: HISTORY_TABLES[key].label,
        tableId: HISTORY_TABLES[key].tableId,
        readable: Boolean(HISTORY_TABLES[key].instanceId),
        writeable: Boolean(HISTORY_TABLES[key].instanceId),
      })),
    };
  }

  async listBatches(query: HistoryBatchQueryDto): Promise<HistoryBatchListResponse> {
    const page = await this.repository.listBatchPage(query.cursor, query.pageSize ?? 20);
    return {
      items: page.items,
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
    };
  }

  async archive(request: ArchiveHistoryRequestDto): Promise<ArchiveHistoryResponse> {
    if (request.sourceEvidence === 'synthetic') {
      throw new BadRequestException('合成或虚构证据不得写入业务历史');
    }
    const observations = this.normalizeObservations(request.observations);
    const { groups, invalid } = groupObservations(observations);
    if (invalid.length > 0) {
      throw new BadRequestException(`观测记录不合法：${invalid.slice(0, 3).join('；')}`);
    }
    if (groups.length === 0) {
      throw new BadRequestException('没有可归档的观测记录');
    }

    const now = new Date();
    const outside = outOfHistoryRetentionDate(groups.map((group) => group.businessDate), now);
    if (outside) {
      throw new BadRequestException(
        `业务日期 ${outside} 不在近 7 日保留窗口（北京时间 ${historyRetentionStart(now)} 至 ${todayInShanghai(now)}），本批未写入历史。`,
      );
    }
    const receivedAt = now.toISOString();
    const batchIds: string[] = [];
    let addedSnapshots = 0;
    let duplicateSnapshots = 0;

    for (const group of groups) {
      let batchId: string = batchIdOfGroup(request.fingerprint, group, groups.length);
      let batch: HistoryBatch = buildBatch(
        {
          batchId,
          group,
          fileName: request.fileName,
          fingerprint: request.fingerprint,
          rawCount: request.rawCount,
          completeness: request.completeness,
          notes: `业务内容指纹=${request.fingerprint}`,
        },
        receivedAt,
      );
      const existing = await this.resolveExistingBatch(batchId, batch);
      if (existing) {
        batchId = existing.batch.batchId;
        batch = { ...batch, batchId };
      }
      batchIds.push(batchId);
      const groupSnapshots = group.observations.map((observation) => {
        const snapshot = buildSnapshot(batch, observation);
        return {
          ...snapshot,
          snapshotId: snapshotStableId(batchId, observation.productId, group.scopeKey),
        };
      });

      if (existing && existing.batch.archiveStatus === 'complete') {
        duplicateSnapshots += group.observations.length;
        continue;
      }
      const existingSnapshotIds = await this.repository.listSnapshotIdsByBatch(batchId);
      const missing = groupSnapshots.filter(
        (snapshot) => !existingSnapshotIds.has(snapshot.snapshotId),
      );
      duplicateSnapshots += groupSnapshots.length - missing.length;

      const recordId = await this.ensureBatchRecord(batch, existing?.recordId ?? '');
      try {
        if (missing.length > 0) {
          await this.repository.addRecords(
            'snapshots',
            missing.map((snapshot) => toSnapshotFields(snapshot)),
            `snapshots:${batchId}`,
          );
          addedSnapshots += missing.length;
        }
        await this.repository.updateRecords('batches', [
          { id: recordId, record: { 归档状态: archiveStatusText('complete') } },
        ]);
      } catch (error) {
        await this.markBatchFailed(recordId);
        this.logger.error('历史归档失败', {
          batchId,
          missing: missing.length,
          error: error instanceof Error ? error.message : 'unknown',
        });
        throw error instanceof BadGatewayException
          ? error
          : new BadGatewayException('历史归档失败，可重试；当前推荐数据未被覆盖');
      }
    }

    await this.persistSignals(groups);
    return { batchIds, addedSnapshots, duplicateSnapshots, status: 'complete' };
  }

  async query(request: HistoryQueryRequestDto): Promise<HistoryQueryResponse>;
  async query(request: HistoryQueryRequestDto, mode: 'sole-product-scope'): Promise<HistoryQueryResponse | null>;
  async query(request: HistoryQueryRequestDto, mode?: 'sole-product-scope'): Promise<HistoryQueryResponse | null> {
    const dates = this.resolveWindowDates(request);
    if (dates.length === 0) throw new BadRequestException('历史时间范围无效');
    const startMs = shanghaiDayStartMs(dates[0]);
    const endMs = shanghaiDayStartMs(dates[dates.length - 1]);
    const productIds = [...new Set(request.productIds)];
    if (productIds.length === 0) throw new BadRequestException('缺少商品 ID');
    if (mode && productIds.length !== 1) throw new BadRequestException('此视图只允许一个商品 ID');

    const requestedScopes = request.scopes ?? [];
    const scopeKeys = new Set(requestedScopes.map((scope) => scopeKeyOf(scope)));
    const batches = (await this.repository.listBatches(startMs, endMs))
      .map((row) => row.batch)
      .filter((batch) => scopeKeys.size === 0 || scopeKeys.has(batch.scopeKey));
    const confirmedBatchIds = new Set(
      batches.filter((batch) => batch.dayEndStatus === 'confirmed').map((batch) => batch.batchId),
    );
    const collectedByScope = new Map<string, string[]>();
    for (const batch of batches) {
      const list = collectedByScope.get(batch.scopeKey) ?? [];
      if (!list.includes(batch.businessDate)) list.push(batch.businessDate);
      collectedByScope.set(batch.scopeKey, list);
    }

    const snapshots = await this.readSnapshots(startMs, endMs, productIds);
    const readable = snapshots.filter(
      (snapshot) =>
        (scopeKeys.size === 0 || scopeKeys.has(snapshot.scopeKey)) &&
        productIds.includes(snapshot.productId),
    );

    const observedKeys = mode ? new Set(readable.map(snapshot => snapshot.scopeKey)) : null;
    const scopes = this.resolveScopes(request, batches).filter(entry =>
      !observedKeys || (entry.scope.windowKey === request.windowKey && observedKeys.has(entry.scopeKey)));
    if (mode && scopes.length > 1) return null;
    if (mode && scopes.length === 0) return { histories: [], batches: [], readAt: new Date().toISOString() };
    if (scopes.length === 0) {
      throw new BadRequestException('未找到可比口径，请先归档历史');
    }
    if (scopes.length * productIds.length > MAX_HISTORY_CELLS) {
      throw new BadRequestException('单次查询组合过多，请缩小商品 ID 或口径范围');
    }

    // 异口径存在证据只用来说明「有观测但口径不同」，不进曲线、不算同口径覆盖。
    const otherScopeIndex = this.indexOtherScopeEvidence(snapshots);
    const today = todayInShanghai();
    const histories: ProductHistory[] = [];
    for (const entry of scopes) {
      for (const productId of productIds) {
        histories.push(
          buildProductHistory({
            productId,
            scope: entry.scope,
            scopeKey: entry.scopeKey,
            metric: request.metric,
            range: request.range,
            dates,
            collectedDates: (collectedByScope.get(entry.scopeKey) ?? []).sort(),
            snapshots: readable,
            confirmedBatchIds,
            today,
            otherScopeEvidence: this.otherScopeOf(
              otherScopeIndex,
              productId,
              entry.scope,
              entry.scopeKey,
              dates,
            ),
          }),
        );
      }
    }
    return { histories, batches, readAt: new Date().toISOString() };
  }

  async confirmDay(request: ConfirmHistoryBatchDto): Promise<HistoryBatchListResponse> {
    const selected = await this.repository.findBatch(request.batchId);
    if (!selected) throw new NotFoundException('批次不存在');
    const dayMs = shanghaiDayStartMs(selected.batch.businessDate);
    const sameDay = await this.readDayBatches(dayMs, selected.batch);
    const updates: Array<{ id: string; record: BaseFields }> = [];
    for (const batch of sameDay) {
      if (batch.batchId === request.batchId) {
        if (batch.dayEndStatus !== 'confirmed') {
          updates.push({
            id: batch.recordId,
            record: { 日终确认状态: dayEndStatusText('confirmed') },
          });
        }
        continue;
      }
      if (batch.dayEndStatus !== 'not-representative') {
        updates.push({
          id: batch.recordId,
          record: { 日终确认状态: dayEndStatusText('not-representative') },
        });
      }
    }
    if (updates.length > 0) {
      await this.repository.updateRecords('batches', updates);
    }
    const refreshed = await this.readDayBatches(dayMs, selected.batch);
    return { items: refreshed, hasMore: false };
  }

  async listFollowups(productIds: string[]): Promise<HistoryFollowupListResponse> {
    const unique = [...new Set(productIds)];
    const items: HistoryFollowup[] = [];
    for (let index = 0; index < unique.length; index += 5) {
      const chunk = unique.slice(index, index + 5);
      const found = await Promise.all(chunk.map((id) => this.repository.findFollowup(id)));
      for (const followup of found) {
        if (followup) items.push(followup);
      }
    }
    return { items };
  }

  async saveFollowup(request: SaveHistoryFollowupDto): Promise<HistoryFollowup> {
    const existing = await this.repository.findFollowupRow(request.productId);
    if (existing) {
      const changed: BaseFields = {};
      if (existing.followup.productName !== request.productName) changed['商品名称'] = request.productName;
      if (existing.followup.status !== request.status) changed['跟进状态'] = request.status;
      if (existing.followup.note !== request.note) changed['备注'] = request.note;
      if (existing.followup.owner !== request.owner) changed['负责人'] = request.owner;
      if (Object.keys(changed).length > 0) {
        await this.repository.updateRecords('followups', [
          { id: existing.recordId, record: changed },
        ]);
      }
      return {
        ...existing.followup,
        productName: request.productName,
        status: request.status,
        note: request.note,
        owner: request.owner,
        updatedAt: new Date().toISOString(),
      };
    }
    const followup: HistoryFollowup = {
      followupId: followupStableId(request.productId),
      productId: request.productId,
      productName: request.productName,
      status: request.status,
      note: request.note,
      owner: request.owner,
      updatedAt: null,
    };
    await this.repository.addRecords(
      'followups',
      [toFollowupFields(followup)],
      `followup:${followup.followupId}`,
    );
    return followup;
  }

  private normalizeObservations(inputs: HistoryObservation[]): HistoryObservation[] {
    const rejected = new Set<string>();
    const normalized: HistoryObservation[] = [];
    for (const input of inputs) {
      for (const key of Object.keys(input.metrics ?? {})) {
        if (!isHistoryMetric(key)) throw new BadRequestException(`未知指标：${key}`);
      }
      const sanitized = sanitizeRawFields(input.rawFields);
      sanitized.rejected.forEach((key) => rejected.add(key));
      normalized.push(normalizeObservation({ ...input, rawFields: sanitized.fields }));
    }
    if (rejected.size > 0) {
      throw new BadRequestException(
        `原始业务字段不在白名单内：${[...rejected].slice(0, 5).join('、')}`,
      );
    }
    return normalized;
  }

  /** 兼容既有数据：批次 ID 命中或同指纹同日同口径的旧批次都视为已存在。 */
  private async resolveExistingBatch(
    batchId: string,
    batch: HistoryBatch,
  ): Promise<MappedBatchRow | null> {
    const byId = await this.repository.findBatch(batchId);
    if (byId) return byId;
    if (!batch.fingerprint) return null;
    const byFingerprint = await this.repository.findByField(
      'batches',
      '文件指纹',
      batch.fingerprint,
    );
    if (!byFingerprint) return null;
    const mapped = mapBatchRow(byFingerprint.id, byFingerprint.record);
    if (
      mapped.batch.businessDate === batch.businessDate &&
      mapped.batch.scopeKey === batch.scopeKey
    ) {
      return mapped;
    }
    return null;
  }

  private async ensureBatchRecord(batch: HistoryBatch, recordId: string): Promise<string> {    if (recordId) return recordId;
    await this.repository.addRecords('batches', [toBatchFields(batch)], `batch:${batch.batchId}`);
    const created = await this.repository.findBatch(batch.batchId);
    if (!created) throw new BadGatewayException('历史批次写入后未能回读到记录');
    return created.recordId;
  }

  private async markBatchFailed(recordId: string): Promise<void> {
    try {
      await this.repository.updateRecords('batches', [
        { id: recordId, record: { 归档状态: archiveStatusText('failed') } },
      ]);
    } catch (error) {
      this.logger.warn('标记批次失败状态未成功', {
        recordId,
        error: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  /** 同商品 + 同统计窗口 + 同日期索引其他口径的观测标签（口径键 -> 标签去重）。 */
  private indexOtherScopeEvidence(
    snapshots: readonly HistorySnapshot[],
  ): Map<string, Array<{ scopeKey: string; label: string }>> {
    const index = new Map<string, Array<{ scopeKey: string; label: string }>>();
    for (const snapshot of snapshots) {
      if (!snapshot.productId || !snapshot.businessDate) continue;
      const key = evidenceKey(snapshot.productId, snapshot.scope.windowKey, snapshot.businessDate);
      const label =
        [snapshot.scope.category, snapshot.scope.boardScope]
          .filter((part) => !!part)
          .join(' · ') || '其他口径';
      const list = index.get(key) ?? [];
      if (!list.some((item) => item.scopeKey === snapshot.scopeKey)) {
        list.push({ scopeKey: snapshot.scopeKey, label });
      }
      index.set(key, list);
    }
    return index;
  }

  /** 只取其他口径的存在证据；本口径自身的观测不进这份说明。 */
  private otherScopeOf(
    index: Map<string, Array<{ scopeKey: string; label: string }>>,
    productId: string,
    scope: HistoryScope,
    scopeKey: string,
    dates: readonly string[],
  ): Record<string, string> {
    const evidence: Record<string, string> = {};
    for (const date of dates) {
      const list = index.get(evidenceKey(productId, scope.windowKey, date)) ?? [];
      const other = list.find((item) => item.scopeKey !== scopeKey);
      if (other) evidence[date] = other.label;
    }
    return evidence;
  }

  private resolveWindowDates(request: HistoryQueryRequestDto): string[] {
    if (request.range === 'seven-days') return sevenDayDates(request.end);
    if (request.range === 'custom') return enumerateDates(request.start, request.end);
    return [request.end];
  }

  private resolveScopes(
    request: HistoryQueryRequestDto,
    batches: readonly HistoryBatch[],
  ): Array<{ scope: HistoryScope; scopeKey: string }> {
    if (request.scopes && request.scopes.length > 0) {
      return request.scopes.map((scope) => ({ scope, scopeKey: scopeKeyOf(scope) }));
    }
    const seen = new Set<string>();
    const result: Array<{ scope: HistoryScope; scopeKey: string }> = [];
    for (const batch of batches) {
      if (seen.has(batch.scopeKey)) continue;
      if (batch.scope.windowKey && batch.scope.windowKey !== request.windowKey) continue;
      seen.add(batch.scopeKey);
      result.push({ scope: batch.scope, scopeKey: batch.scopeKey });
    }
    return result;
  }

  private async readSnapshots(
    startMs: number,
    endMs: number,
    productIds: readonly string[],
  ): Promise<HistorySnapshot[]> {
    const conditions = dateRangeConditions('业务日期', startMs, endMs);
    if (productIds.length === 1) {
      conditions.push(textCondition('商品ID', productIds[0]));
    }
    const rows = await this.repository.readAll(
      'snapshots',
      { conjunction: 'and', conditions },
      undefined,
      BASE_MAX_PAGES,
    );
    return rows.map((row) => mapSnapshotRow(row.id, row.record));
  }

  private async readDayBatches(dayMs: number, selected: HistoryBatch): Promise<HistoryBatch[]> {
    const rows = await this.repository.listBatches(dayMs, dayMs);
    return rows
      .map((row) => row.batch)
      .filter(
        (batch) =>
          batch.businessDate === selected.businessDate && batch.scopeKey === selected.scopeKey,
      )
      .sort((left, right) => left.batchId.localeCompare(right.batchId));
  }

  /**
   * 信号只用真实 Base 已存快照：归档后按目标商品 + 口径读回该业务日
   * 截至七个自然日的历史（完整分页），不拿本次单日 payload 虚构多日。
   * 信号写入失败不回滚已入库快照，但必须以可重试错误上报：
   * 前端才能保留当前数据并显示失败；重试按稳定键读回，不会重复写入。
   */
  private async persistSignals(groups: readonly ObservationGroup[]): Promise<void> {
    for (const group of groups) {
      try {
        await this.persistSignalsForGroup(group);
      } catch (error) {
        this.logger.warn('历史信号保存失败，快照已入库', {
          scopeKey: group.scopeKey,
          businessDate: group.businessDate,
          error: error instanceof Error ? error.message : 'unknown',
        });
        throw new BadGatewayException('商品快照已入库，变化信号保存失败，可重试');
      }
    }
  }

  private async persistSignalsForGroup(group: ObservationGroup): Promise<void> {
    const productIds = [...new Set(group.observations.map((item) => item.productId))];
    if (productIds.length === 0) return;
    const dates = sevenDayDates(group.businessDate);
    if (dates.length === 0) return;
    const startMs = shanghaiDayStartMs(dates[0]);
    const endMs = shanghaiDayStartMs(group.businessDate);
    const batches = (await this.repository.listBatches(startMs, endMs))
      .map((row) => row.batch)
      .filter((batch) => batch.scopeKey === group.scopeKey);
    if (batches.length === 0) return;
    const collectedDates = [...new Set(batches.map((batch) => batch.businessDate))].sort();
    const confirmedBatchIds = new Set(
      batches.filter((batch) => batch.dayEndStatus === 'confirmed').map((batch) => batch.batchId),
    );
    const stored = await this.repository.listSnapshotsForScope(group.scopeKey, startMs, endMs);
    if (stored.length === 0) return;
    const byProduct = new Map<string, HistorySnapshot[]>();
    for (const snapshot of stored) {
      if (!productIds.includes(snapshot.productId)) continue;
      const list = byProduct.get(snapshot.productId) ?? [];
      list.push(snapshot);
      byProduct.set(snapshot.productId, list);
    }
    if (byProduct.size === 0) return;
    const existingSignalIds = await this.repository.listSignalIdsByScope(group.scopeKey);
    const today = todayInShanghai();
    const pending: HistorySignal[] = [];
    for (const [productId, snapshots] of byProduct) {
      for (const metric of HISTORY_METRICS) {
        const history = buildProductHistory({
          productId,
          scope: group.scope,
          scopeKey: group.scopeKey,
          metric,
          range: 'seven-days',
          dates,
          collectedDates,
          snapshots,
          confirmedBatchIds,
          today,
        });
        const signal = history.signal;
        if (!signal.startSnapshotId || !signal.endSnapshotId) continue;
        if (signal.startSnapshotId === signal.endSnapshotId) continue;
        if (existingSignalIds.has(signal.signalId)) continue;
        pending.push(signal);
      }
    }
    if (pending.length === 0) return;
    await this.repository.addRecords(
      'signals',
      pending.map((signal) => toSignalFields(signal)),
      `signals:${group.scopeKey}:${group.businessDate}`,
    );
  }
}
