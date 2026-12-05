import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../../common/auth/auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { CurrentUser as Actor } from '../../common/auth/auth.types';
import { RequestInteractionDto } from './requestWork.dto';
import { RequestWorkService } from './requestWork.service';

@Controller('song-thanh/request-work')
@UseGuards(AuthGuard)
export class RequestWorkController {
  constructor(private readonly service: RequestWorkService) {}
  @Get(':source/:id/timeline')
  timeline(@Param('source') source: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: Actor, @Query('before') before?: string) { return this.service.timeline(this.service.source(source), id, actor.id, before); }
  @Post(':source/:id/interactions')
  record(@Param('source') source: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: Actor, @Body() input: RequestInteractionDto) { return this.service.record(this.service.source(source), id, actor.id, { ...input }); }
}
