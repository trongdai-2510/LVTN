import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, Query, UseGuards } from '@nestjs/common';

import { AuthGuard } from '../../common/auth/auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { CurrentUser as CurrentUserContext } from '../../common/auth/auth.types';
import { RequirePermissions } from '../../common/permissions/permission.decorator';
import { PermissionGuard } from '../../common/permissions/permission.guard';
import { WorkflowApprovalGuard } from '../../common/workflow/workflow-approval.guard';
import {
  BulkUpdateProductGroupsDto,
  CreateProductGroupDto,
  CreateProductHighlightSpecDto,
  ProductGroupListQueryDto,
  ProductGroupVersionDto,
  ProductRevisionDecisionDto,
  ProductRevisionResolutionDto,
  PendingProductRevisionsQueryDto,
  ProductHighlightSpecQueryDto,
  ProductHighlightSpecSuggestionsQueryDto,
  ReorderProductHighlightSpecsDto,
  ReplaceProductGalleryDto,
  UpdateProductGroupDto,
  UpdateProductHighlightSpecDto
} from './product-group.dto';
import { ProductGroupService } from './product-group.service';
import { ProductRevisionService } from './productRevision.service';
import {ProductChildVersionDto} from './productChildRevision.dto';

@Controller('song-thanh/product-groups')
@UseGuards(AuthGuard, PermissionGuard, WorkflowApprovalGuard)
export class ProductGroupController {
  constructor(private readonly productGroupService: ProductGroupService, private readonly revisions: ProductRevisionService) {}

  @Get('revisions/pending')
  @RequirePermissions('product_group.read', 'product_group.update')
  pendingRevisions(@Query() query: PendingProductRevisionsQueryDto, @CurrentUser() user: CurrentUserContext) {
    return this.revisions.pending(user.id, query);
  }

  @Get(':id/revisions')
  @RequirePermissions('product_group.read')
  revisionsList(@Param('id') id: string,@CurrentUser() user:CurrentUserContext) { return this.revisions.list(id,user.id); }

  @Get(':id/revisions/:revisionId/resolution')
  @RequirePermissions('product_group.read','product_group.update')
  resolutionPreview(@Param('id') id:string,@Param('revisionId') revisionId:string,@CurrentUser() user:CurrentUserContext){return this.revisions.resolutionPreview(id,revisionId,user.id);}

  @Post(':id/revisions/:revisionId/resolve')
  @RequirePermissions('product_group.read','product_group.update')
  resolveRevision(@Param('id') id:string,@Param('revisionId') revisionId:string,@Body() body:ProductRevisionResolutionDto,@CurrentUser() user:CurrentUserContext){return this.revisions.resolve(id,revisionId,user.id,body.decision,body.expected_fingerprint);}

  @Post(':id/revisions/:revisionId/decision')
  @RequirePermissions('product_group.read', 'product_group.update')
  decideRevision(@Param('id') id: string, @Param('revisionId') revisionId: string, @Body() body: ProductRevisionDecisionDto, @CurrentUser() user: CurrentUserContext) {
    return this.revisions.decide(id, revisionId, user.id, body.decision, body.reason);
  }

  @Get()
  @RequirePermissions('product_group.read')
  listProductGroups(@Query() query: ProductGroupListQueryDto) {
    return this.productGroupService.listProductGroups(query);
  }

  @Post()
  @RequirePermissions('product_group.create')
  createProductGroup(@Body() body: CreateProductGroupDto) {
    return this.productGroupService.createProductGroup(body);
  }

  @Get(':id')
  @RequirePermissions('product_group.read')
  getProductGroupDetail(@Param('id') id: string) {
    return this.productGroupService.getProductGroupDetail(id);
  }

  @Put(':id')
  @RequirePermissions('product_group.update')
  updateProductGroup(@Param('id') id: string, @Body() body: UpdateProductGroupDto, @CurrentUser() currentUser: CurrentUserContext | null) {
    return this.productGroupService.updateProductGroup(id, body, currentUser);
  }

  @Post('bulk-status')
  @RequirePermissions('product_group.update')
  bulkUpdateProductGroups(@Body() body: BulkUpdateProductGroupsDto) {
    return this.productGroupService.bulkUpdateProductGroups(body);
  }

  @Get(':id/highlight-specs')
  @RequirePermissions('product_group.read')
  listProductHighlightSpecs(
    @Param('id') id: string,
    @Query() query: ProductHighlightSpecQueryDto,
    @CurrentUser() user:CurrentUserContext
  ) {
    return this.productGroupService.listProductHighlightSpecs(id, query,user.id);
  }

  @Get(':id/highlight-spec-suggestions')
  @RequirePermissions('product_group.read')
  listProductHighlightSpecSuggestions(
    @Param('id') id: string,
    @Query() query: ProductHighlightSpecSuggestionsQueryDto,
    @CurrentUser() user:CurrentUserContext
  ) {
    return this.productGroupService.listProductHighlightSpecSuggestions(id, query,user.id);
  }

  @Post(':id/highlight-specs')
  @RequirePermissions('product_group.update')
  createProductHighlightSpec(
    @Param('id') id: string,
    @Body() body: CreateProductHighlightSpecDto,
    @CurrentUser() currentUser: CurrentUserContext | null
  ) {
    return this.productGroupService.createProductHighlightSpec(id, body, currentUser);
  }

  @Put(':id/highlight-specs/:highlightId')
  @RequirePermissions('product_group.update')
  updateProductHighlightSpec(
    @Param('id') id: string,
    @Param('highlightId') highlightId: string,
    @Body() body: UpdateProductHighlightSpecDto,
    @CurrentUser() currentUser: CurrentUserContext | null
  ) {
    return this.productGroupService.updateProductHighlightSpec(id, highlightId, body, currentUser);
  }

  @Post(':id/highlight-specs/reorder')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('product_group.update')
  reorderProductHighlightSpecs(
    @Param('id') id: string,
    @Body() body: ReorderProductHighlightSpecsDto,
    @CurrentUser() currentUser: CurrentUserContext | null
  ) {
    return this.productGroupService.reorderProductHighlightSpecs(id, body, currentUser);
  }

  @Post(':id/highlight-specs/:highlightId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('product_group.update')
  archiveProductHighlightSpec(
    @Param('id') id: string,
    @Param('highlightId') highlightId: string,
    @CurrentUser() currentUser: CurrentUserContext | null,
    @Body() body:ProductChildVersionDto
  ) {
    return this.productGroupService.archiveProductHighlightSpec(id, highlightId, currentUser,body);
  }

  @Get(':id/images')
  @RequirePermissions('product_group.read')
  listProductImages(@Param('id') id: string,@CurrentUser() user:CurrentUserContext) {
    return this.productGroupService.listProductImages(id,user.id);
  }

  @Put(':id/images')
  @RequirePermissions('product_group.update')
  replaceProductImages(@Param('id') id: string, @Body() body: ReplaceProductGalleryDto, @CurrentUser() currentUser: CurrentUserContext | null) {
    return this.productGroupService.replaceProductImages(id, body, currentUser);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('product_group.archive')
  archiveProductGroup(@Param('id') id: string, @Body() body: ProductGroupVersionDto) {
    return this.productGroupService.archiveProductGroup(id, body);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('product_group.restore')
  restoreProductGroup(@Param('id') id: string, @Body() body: ProductGroupVersionDto) {
    return this.productGroupService.restoreProductGroup(id, body);
  }
}
