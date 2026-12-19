import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';

import { AuthGuard } from '../../common/auth/auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { CurrentUser as CurrentUserContext } from '../../common/auth/auth.types';
import { RequireAnyPermission, RequirePermissions } from '../../common/permissions/permission.decorator';
import { PermissionGuard } from '../../common/permissions/permission.guard';
import { AddMediaItemDto, ApplyMediaBatchDto, ConfirmMediaItemDto, CreateMediaBatchDto } from './mediaIntakeDto';
import { MediaIntakeService } from './mediaIntakeService';
import { MediaAiQueue } from './mediaAiQueue';
import { IsUUID } from 'class-validator';

class MediaAiJobDto { @IsUUID() request_key!: string; }

@Controller('song-thanh/media-batches')
@UseGuards(AuthGuard, PermissionGuard)
export class MediaIntakeController {
  constructor(private readonly service: MediaIntakeService, private readonly queue: MediaAiQueue) {}

  @Post(':id/items/:itemId/analysis-jobs')
  @RequirePermissions('ai.use', 'product_group.read', 'product_variant.read', 'file.read')
  createAnalysis(@Param('id') id: string, @Param('itemId') itemId: string, @Body() body: MediaAiJobDto, @CurrentUser() user: CurrentUserContext) {
    return this.queue.create(id, itemId, user.id, body.request_key);
  }

  @Get(':id/analysis-jobs')
  @RequirePermissions('ai.use', 'product_group.read', 'product_variant.read', 'file.read')
  listAnalysis(@Param('id') id: string, @CurrentUser() user: CurrentUserContext) { return this.queue.list(id, user.id); }

  @Post('analysis-jobs/:jobId/cancel')
  @RequirePermissions('ai.use', 'product_group.read', 'product_variant.read', 'file.read')
  cancelAnalysis(@Param('jobId') id: string, @CurrentUser() user: CurrentUserContext) { return this.queue.cancel(id, user.id); }

  @Post('analysis-jobs/:jobId/retry')
  @RequirePermissions('ai.use', 'product_group.read', 'product_variant.read', 'file.read')
  retryAnalysis(@Param('jobId') id: string, @CurrentUser() user: CurrentUserContext) { return this.queue.retry(id, user.id); }

  @Get(':id/items/:itemId/analysis-history')
  @RequirePermissions('ai.use', 'product_group.read', 'product_variant.read', 'file.read')
  history(@Param('id') id: string, @Param('itemId') itemId: string, @CurrentUser() user: CurrentUserContext) { return this.queue.revisions(id, itemId, user.id); }

  @Get()
  @RequirePermissions('product_group.read', 'product_variant.read', 'file.read')
  listBatches(@CurrentUser() user: CurrentUserContext | null) {
    return this.service.listBatches(user);
  }

  @Post()
  @RequirePermissions('product_group.read', 'product_variant.read', 'file.read', 'file.create')
  createBatch(@Body() body: CreateMediaBatchDto, @CurrentUser() user: CurrentUserContext | null) {
    return this.service.createBatch(body, user);
  }

  @Get(':id')
  @RequirePermissions('product_group.read', 'product_variant.read', 'file.read')
  getBatch(@Param('id') id: string, @CurrentUser() user: CurrentUserContext | null) {
    return this.service.getBatch(id, user);
  }

  @Post(':id/items')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('product_group.read', 'product_variant.read', 'file.read', 'file.create')
  addItem(@Param('id') id: string, @Body() body: AddMediaItemDto, @CurrentUser() user: CurrentUserContext | null) {
    return this.service.addItem(id, body, user);
  }

  @RequireAnyPermission('product_group.update', 'technical_document.create')
  @Post(':id/analyze')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('product_group.read', 'product_variant.read', 'file.read')
  analyzeBatch(@Param('id') id: string, @CurrentUser() user: CurrentUserContext | null) {
    return this.service.analyzeBatch(id, user);
  }

  @Get('ai/status')
  @RequirePermissions('product_group.read', 'product_variant.read', 'file.read')
  localAiStatus() {
    return this.service.localAiStatus();
  }

  @RequireAnyPermission('product_group.update', 'technical_document.create')
  @Post(':id/items/:itemId/confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('product_group.read', 'product_variant.read', 'file.read')
  confirmItem(@Param('id') id: string, @Param('itemId') itemId: string, @Body() body: ConfirmMediaItemDto, @CurrentUser() user: CurrentUserContext | null) {
    return this.service.confirmItem(id, itemId, body.decision, user);
  }

  @RequireAnyPermission('product_group.update', 'technical_document.create')
  @Post(':id/apply')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('product_group.read', 'product_variant.read', 'file.read')
  applyBatch(@Param('id') id: string, @CurrentUser() user: CurrentUserContext | null, @Body() body: ApplyMediaBatchDto) {
    return this.service.applyBatch(id, user, body);
  }
}
