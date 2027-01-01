import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import type {
  ArchiveHistoryRequest,
  HistoryMetric,
  HistoryObservation,
  HistoryScope,
  HistoryValue,
} from '../../../shared/history.interface';
import { ARCHIVE_MAX_OBSERVATIONS } from './history-config';

export class HistoryScopeDto implements HistoryScope {
  @IsString() source!: string;
  @IsString() windowKey!: string;
  @IsString() windowLabel!: string;
  @IsString() windowBegin!: string;
  @IsString() windowEnd!: string;
  @IsString() category!: string;
  @IsString() boardScope!: string;
  @IsString() definition!: string;
  @IsString() currency!: string;
  @IsString() timeZone!: string;
  @IsIn(['verified', 'pending']) verification!: 'verified' | 'pending';
}

export class HistoryObservationDto implements HistoryObservation {
  @IsString() @Matches(/^\d{1,64}$/) productId!: string;
  @IsString() @MaxLength(400) name!: string;
  @IsString() @MaxLength(400) shopName!: string;
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) businessDate!: string;
  @IsOptional() @IsString() collectedAt!: string | null;
  @IsIn(['minute', 'date', 'unknown']) timePrecision!: 'minute' | 'date' | 'unknown';
  @ValidateNested() @Type(() => HistoryScopeDto) scope!: HistoryScopeDto;
  /** 八个指标固定键；缺省由服务端补空值，不推断。 */
  @IsObject() metrics!: Record<HistoryMetric, HistoryValue>;
  @IsOptional() @IsObject() rawFields!: Record<string, unknown>;
}

export class ArchiveHistoryRequestDto implements ArchiveHistoryRequest {
  @IsString() @MaxLength(300) fileName!: string;
  @IsString() @Matches(/^[0-9a-fA-F]{16,128}$/) fingerprint!: string;
  @IsInt() @Min(0) rawCount!: number;
  @IsIn(['current', 'history']) provenance!: 'current' | 'history';
  @IsIn(['business', 'synthetic', 'unknown']) sourceEvidence!:
    | 'business'
    | 'synthetic'
    | 'unknown';
  @IsString() @MaxLength(200) completeness!: string;
  @IsArray()
  @ArrayMaxSize(ARCHIVE_MAX_OBSERVATIONS)
  @ValidateNested({ each: true })
  @Type(() => HistoryObservationDto)
  observations!: HistoryObservationDto[];
}
