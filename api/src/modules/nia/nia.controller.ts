import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsInt, Min, Max, IsObject, IsOptional, IsString, IsUUID, MaxLength,ValidateNested } from 'class-validator';
import {Type} from 'class-transformer';
import { AuthGuard } from '../../common/auth/auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { CurrentUser as Actor } from '../../common/auth/auth.types';
import { RequirePermissions } from '../../common/permissions/permission.decorator';
import { PermissionGuard } from '../../common/permissions/permission.guard';
import { AiGateway } from './ai.provider';
import { NiaActions, type ActionSpec } from './nia.actions';
import { NiaPolicy } from './nia.policy';
import { NiaService } from './nia.service';
import { NiaTools } from './nia.tools';

class CreateConversationDto { @IsOptional() @IsString() @MaxLength(160) title?: string; }
class MediaReplyDto {
  @IsUUID() workflow_id!:string;
  @IsUUID() item_id!:string;
  @IsString() @MaxLength(1000) answer!:string;
  @IsOptional() @IsUUID() product_group_id?:string;
  @IsOptional() @IsUUID() product_variant_id?:string|null;
}
class MessageDto {
  @IsString() @MaxLength(4000) question!: string;
  @IsUUID() request_key!: string;
  @IsOptional() @IsIn(['quick','extended']) profile?: 'quick' | 'extended';
  @IsOptional() @IsObject() context?: Record<string, unknown>;
  @IsOptional() @ValidateNested() @Type(()=>MediaReplyDto) media_reply?:MediaReplyDto;
}
class ToolDto { @IsString() @MaxLength(80) name!: string; @IsObject() arguments!: Record<string, unknown>; }
class ProposalDto {
  @IsUUID() request_key!: string;
  @IsIn(['contact', 'quote', 'product', 'media','variant','import','content']) resource!: ActionSpec['resource'];
  @IsUUID() target_id!: string;
  @IsIn(['status', 'assignment', 'note', 'description', 'analysis','attribute','conflict','apply','draft','link']) operation!: ActionSpec['operation'];
  @IsOptional() value!: ActionSpec['value'];
}
class MemoryDto { @IsUUID() workflow_id!: string; @IsString() @MaxLength(160) title!: string; @IsString() @MaxLength(2000) body!: string; @IsOptional() @IsInt() @Min(1) @Max(90) days?: number; }
class MemoryVersionDto { @IsInt() @Min(1) version!: number; }
class FeedbackDto { @IsIn(['helpful', 'incorrect']) rating!: string; @IsOptional() @IsString() @MaxLength(1000) comment?: string; }

@Controller('song-thanh/nia')
@UseGuards(AuthGuard, PermissionGuard)
@RequirePermissions('ai.use')
@Throttle({ default: { limit: 60, ttl: 60000 } })
export class NiaController {
  constructor(private readonly service: NiaService, private readonly tools: NiaTools, private readonly policy: NiaPolicy, private readonly actions: NiaActions, private readonly ai: AiGateway) {}
  @Get('health') health() { return this.ai.health(); }
  @Get('tools') async catalog(@CurrentUser() user: Actor) { return { items: this.tools.catalog(await this.policy.actor(user.id)) }; }
  @Get('memories') memories(@CurrentUser() user: Actor) { return this.service.memories(user.id); }
  @Post('memories') saveMemory(@CurrentUser() user: Actor, @Body() body: MemoryDto) { return this.service.saveMemory(user.id,body.workflow_id,body.title,body.body,body.days); }
  @Post('memories/:id/revoke') revokeMemory(@Param('id') id: string, @CurrentUser() user: Actor, @Body() body: MemoryVersionDto) { return this.service.revokeMemory(id,user.id,body.version); }
  @Get('usage') usage(@CurrentUser() user: Actor) { return this.service.usage(user.id); }
  @Get('conversations') list(@CurrentUser() user: Actor) { return this.service.list(user.id); }
  @Post('conversations') create(@CurrentUser() user: Actor, @Body() body: CreateConversationDto) { return this.service.create(user.id, body.title); }
  @Get('conversations/:id') detail(@Param('id') id: string, @CurrentUser() user: Actor) { return this.service.detail(id, user.id); }
  @Post('conversations/:id/messages') @Throttle({ default: { limit: 12, ttl: 60000 } })
  send(@Param('id') id: string, @CurrentUser() user: Actor, @Body() body: MessageDto) { return this.service.send(id, user.id, body.question, body.request_key, body.context, body.profile,body.media_reply); }
  @Post('workflows/:id/resume') resume(@Param('id') id: string, @CurrentUser() user: Actor) { return this.service.resume(id,user.id); }
  @Post('conversations/:id/pause') pause(@Param('id') id: string, @CurrentUser() user: Actor) { return this.service.pause(id,user.id); }
  @Post('conversations/:id/cancel') cancel(@Param('id') id: string, @CurrentUser() user: Actor) { return this.service.cancel(id, user.id); }
  @Post('conversations/:id/tools') async runTool(@Param('id') id: string, @CurrentUser() user: Actor, @Body() body: ToolDto) {
    return this.service.runTool(id, user.id, body.name, body.arguments);
  }
  @Post('conversations/:id/proposals') prepare(@Param('id') id: string, @CurrentUser() user: Actor, @Body() body: ProposalDto) {
    const { request_key, ...spec } = body;
    return this.actions.prepare(id, user.id, spec, request_key);
  }
  @Post('actions/:id/confirm') confirm(@Param('id') id: string, @CurrentUser() user: Actor) { return this.actions.confirm(id, user.id); }
  @Post('actions/:id/cancel') cancelAction(@Param('id') id: string, @CurrentUser() user: Actor) { return this.actions.cancel(id, user.id); }
  @Post('workflows/:id/feedback') feedback(@Param('id') id: string, @CurrentUser() user: Actor, @Body() body: FeedbackDto) { return this.service.feedback(id, user.id, body.rating, body.comment); }
}
