import { Body, Controller, Get, Post, Put, Query } from '@nestjs/common';

import type {
  ArchiveHistoryResponse,
  HistoryBatchListResponse,
  HistoryConfigurationResponse,
  HistoryFollowup,
  HistoryFollowupListResponse,
  HistoryQueryResponse,
} from '../../../shared/history.interface';
import { ArchiveHistoryRequestDto } from './archive-history.dto';
import {
  ConfirmHistoryBatchDto,
  HistoryFollowupQueryDto,
  SaveHistoryFollowupDto,
} from './history-actions.dto';
import { HistoryBatchQueryDto, HistoryQueryRequestDto } from './history-query.dto';
import { SelectionHistoryService } from './selection-history.service';

@Controller('api/selection-history')
export class SelectionHistoryController {
  constructor(private readonly service: SelectionHistoryService) {}

  @Get('configuration')
  getConfiguration(): HistoryConfigurationResponse {
    return this.service.getConfiguration();
  }

  @Get('batches')
  listBatches(@Query() query: HistoryBatchQueryDto): Promise<HistoryBatchListResponse> {
    return this.service.listBatches(query);
  }

  @Post('archive')
  archive(@Body() body: ArchiveHistoryRequestDto): Promise<ArchiveHistoryResponse> {
    return this.service.archive(body);
  }

  @Post('query')
  query(@Body() body: HistoryQueryRequestDto): Promise<HistoryQueryResponse> {
    return this.service.query(body);
  }

  @Post('confirm-day')
  confirmDay(@Body() body: ConfirmHistoryBatchDto): Promise<HistoryBatchListResponse> {
    return this.service.confirmDay(body);
  }

  @Get('followups')
  listFollowups(@Query() query: HistoryFollowupQueryDto): Promise<HistoryFollowupListResponse> {
    return this.service.listFollowups(query.productIds);
  }

  @Put('followups')
  saveFollowup(@Body() body: SaveHistoryFollowupDto): Promise<HistoryFollowup> {
    return this.service.saveFollowup(body);
  }
}
