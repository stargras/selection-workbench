import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';

import {
  HISTORY_METRICS,
  HISTORY_RANGES,
  type HistoryQueryRequest,
} from '../../../shared/history.interface';
import { QUERY_MAX_PRODUCTS } from './history-config';
import { HistoryScopeDto } from './archive-history.dto';

export class HistoryQueryRequestDto implements HistoryQueryRequest {
  @IsArray()
  @ArrayMaxSize(QUERY_MAX_PRODUCTS)
  @IsString({ each: true })
  @Matches(/^\d{1,64}$/, { each: true })
  @Transform(({ value }) => {
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
      return value.split(',').map((item) => item.trim()).filter((item) => item !== '');
    }
    return [value];
  })
  productIds!: string[];

  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) start!: string;
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) end!: string;
  @IsString() @IsIn(HISTORY_RANGES) range!: 'intraday' | 'seven-days' | 'custom';
  @IsString() @IsIn(HISTORY_METRICS)
  metric!: 'newOnRank' | 'gmv' | 'qty' | 'price' | 'rank' | 'rankChange' | 'clicks' | 'videos';
  @IsString() windowKey!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(16)
  @ValidateNested({ each: true })
  @Type(() => HistoryScopeDto)
  scopes!: HistoryScopeDto[];
}

export class HistoryBatchQueryDto {
  @IsOptional() @IsString() cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsIn([10, 20, 50, 100])
  pageSize?: number;
}
