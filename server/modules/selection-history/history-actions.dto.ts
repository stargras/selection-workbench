import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

import {
  FOLLOWUP_STATUSES,
  type ConfirmHistoryBatchRequest,
  type SaveHistoryFollowupRequest,
} from '../../../shared/history.interface';
import { QUERY_MAX_PRODUCTS } from './history-config';

export class ConfirmHistoryBatchDto implements ConfirmHistoryBatchRequest {
  @IsString() @Matches(/^[\w.:-]{4,120}$/) batchId!: string;
}

export class SaveHistoryFollowupDto implements SaveHistoryFollowupRequest {
  @IsString() @Matches(/^\d{1,64}$/) productId!: string;
  @IsString() @MaxLength(400) productName!: string;
  @IsString() @IsIn(FOLLOWUP_STATUSES) status!: '优先复看' | '排查内容供给' | '继续观察';
  @IsString() @MaxLength(1000) note!: string;
  @IsString() @MaxLength(200) owner!: string;
}

export class HistoryFollowupQueryDto {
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
}
