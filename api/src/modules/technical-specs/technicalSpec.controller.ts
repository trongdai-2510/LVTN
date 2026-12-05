import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { AuthGuard } from '../../common/auth/auth.guard';
import { PermissionGuard } from '../../common/permissions/permission.guard';
import { RequirePermissions } from '../../common/permissions/permission.decorator';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { CurrentUser as Actor } from '../../common/auth/auth.types';
import { canonicalSpecCatalog, canonicalSpecKeys, type SpecKey } from './canonicalSpecs';
import { TechnicalSpecService } from './technicalSpec.service';
import { technicalReadPermissions } from './technicalSpec.policy';
import type { SpecSourceKind } from './technicalFacts';
import { TechnicalSpecRuleService } from './technicalSpecRule.service';

class TechnicalReviewDto {
  @IsIn(['variant_attribute', 'variant_spec', 'product_spec']) source_kind!: SpecSourceKind;
  @IsUUID() source_id!: string;
  @IsString() @Matches(/^[a-f0-9]{64}$/) expected_review_key!: string;
  @IsIn(['verified', 'rejected']) decision!: 'verified' | 'rejected';
  @IsUUID() request_key!: string;
  @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}
class CreateSpecRuleDto {
  @IsIn(['variant_attribute', 'variant_spec', 'product_spec']) source_kind!: SpecSourceKind;
  @IsUUID() source_id!: string;
  @IsIn([...canonicalSpecKeys]) key!: SpecKey;
  @IsOptional() @IsString() @MaxLength(24) unit?: string;
  @IsIn(['category', 'brand', 'brand_category']) scope_kind!: 'category' | 'brand' | 'brand_category';
  @IsOptional() @IsUUID() family_id?: string;
}
class DecideSpecRuleDto {
  @IsIn(['approved', 'rejected']) decision!: 'approved' | 'rejected';
  @IsIn(['variant_attribute', 'variant_spec', 'product_spec']) source_kind!: SpecSourceKind;
  @IsUUID() source_id!: string;
  @IsString() @Matches(/^[a-f0-9]{64}$/) expected_review_key!: string;
  @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}
class SpecRuleActivityDto {
  @IsBoolean() is_active!: boolean;
  @IsString() @Matches(/^\d{1,19}$/) expected_epoch!: string;
}
class SpecRuleSampleDto {
  @IsIn(['variant_attribute', 'variant_spec', 'product_spec']) source_kind!: SpecSourceKind;
  @IsUUID() source_id!: string;
}
@Controller('song-thanh/technical-specs')
@UseGuards(AuthGuard, PermissionGuard)
@RequirePermissions(...technicalReadPermissions)
export class TechnicalSpecController {
  constructor(private readonly service: TechnicalSpecService, private readonly rules: TechnicalSpecRuleService) {}
  @Get('catalog') catalog() { return { items: canonicalSpecCatalog() }; }
  @Get('variants/:id') read(@Param('id') id: string, @CurrentUser() actor: Actor) { return this.service.read(id, actor.id); }
  @Post('variants/:id/reviews')
  @RequirePermissions(...technicalReadPermissions, 'product_variant.update', 'technical_spec.verify')
  review(@Param('id') id: string, @CurrentUser() actor: Actor, @Body() body: TechnicalReviewDto) { return this.service.review(id, actor.id, body); }
  @Get('variants/:id/alias-rules') listRules(@Param('id') id: string, @CurrentUser() actor: Actor) { return this.rules.list(id, actor.id); }
  @Post('variants/:id/alias-rules') @RequirePermissions(...technicalReadPermissions, 'product_variant.update')
  createRule(@Param('id') id: string, @CurrentUser() actor: Actor, @Body() body: CreateSpecRuleDto) { return this.rules.create(id, actor.id, body); }
  @Post('variants/:id/alias-rules/:ruleId/decision') @RequirePermissions(...technicalReadPermissions, 'product_variant.update', 'spec_alias.review')
  decideRule(@Param('id') id: string, @Param('ruleId') ruleId: string, @CurrentUser() actor: Actor, @Body() body: DecideSpecRuleDto) { return this.rules.decide(id, ruleId, actor.id, body); }
  @Get('variants/:id/alias-rules/:ruleId/preview')
  previewRule(@Param('id') id: string, @Param('ruleId') ruleId: string, @CurrentUser() actor: Actor, @Query() query: SpecRuleSampleDto) { return this.rules.preview(id, ruleId, actor.id, query.source_kind, query.source_id); }
  @Post('alias-rules/:ruleId/activity') @RequirePermissions(...technicalReadPermissions, 'product_variant.update', 'spec_alias.review')
  setRuleActive(@Param('ruleId') id: string, @CurrentUser() actor: Actor, @Body() body: SpecRuleActivityDto) { return this.rules.setActive(id, actor.id, body.is_active, body.expected_epoch); }
}
