import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Put, Query, Sse, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../../common/auth/auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { CurrentUser as Actor } from '../../common/auth/auth.types';
import { OperationsInbox, type InboxFilter } from './operationsInbox';
import { OperationsStream } from './operationsStream';
import { OperationsConfig } from './operationsConfig';
import { workSources } from './operationsRules';
import type { WorkSource } from './operationsPolicy';
import { AppError } from '../../common/errors/app-error';
import { OperationsWork,type WorkFilter } from './operationsWork';
import {OperationsHistory} from './operationsHistory';

@Controller('song-thanh/operations')
@UseGuards(AuthGuard)
export class OperationsController {
  constructor(private readonly inbox:OperationsInbox,private readonly stream:OperationsStream,private readonly config:OperationsConfig,private readonly work:OperationsWork,private readonly history:OperationsHistory) {}
  @Get('history/:source/:id') historyList(@CurrentUser() actor:Actor,@Param('source') source:string,@Param('id',ParseUUIDPipe) id:string,@Query('before') before?:string){return this.history.read(actor.id,source,id,before);}
  @Get('work') workList(@CurrentUser() actor:Actor,@Query() query:WorkFilter){return this.work.list(actor.id,query);}
  @Get('work/:source/:id/guide') workGuide(@CurrentUser() actor:Actor,@Param('source') source:string,@Param('id',ParseUUIDPipe) id:string){return this.work.guide(actor.id,source,id);}
  @Get('overview') overview(@CurrentUser() actor:Actor,@Query() query:Record<string,unknown>){return this.work.overview(actor.id,query);}
  @Get('report') report(@CurrentUser() actor:Actor,@Query() query:Record<string,unknown>){return this.work.report(actor.id,query);}
  @Post('work/:source/:id/claim') claim(@CurrentUser() actor:Actor,@Param('source') source:string,@Param('id',ParseUUIDPipe) id:string,@Body() body:Record<string,unknown>){return this.work.claim(actor.id,source,id,body);}
  @Get('notifications') list(@CurrentUser() actor:Actor,@Query() query:InboxFilter){return this.inbox.list(actor.id,query);}
  @Put('notifications/:id') update(@CurrentUser() actor:Actor,@Param('id',ParseUUIDPipe) id:string,@Body() body:Record<string,unknown>){return this.inbox.update(actor.id,id,body);}
  @Post('notifications/read-all') readAll(@CurrentUser() actor:Actor,@Body() body:Record<string,unknown>){if(Object.keys(body).some(key=>key!=='source')||body.source!==undefined&&typeof body.source!=='string')throw new AppError({code:'VALIDATION_ERROR',message:'Phân hệ chưa hợp lệ.',statusCode:400});return this.inbox.markAllRead(actor.id,body.source as string|undefined);}
  @Get('preferences') preferences(@CurrentUser() actor:Actor){return this.inbox.preferences(actor.id);}
  @Put('preferences') savePreference(@CurrentUser() actor:Actor,@Body() body:{source_module:string;enabled:boolean;event_type?:string}){return this.inbox.preferences(actor.id,body);}
  @Sse('stream') events(@CurrentUser() actor:Actor,@Headers('authorization') header:string){return this.stream.open(actor.id,header.slice(7));}
  @Get('rules') rules(@CurrentUser() actor:Actor){return this.config.list(actor.id);}
  @Get('recipient-options') recipientOptions(@CurrentUser() actor:Actor,@Query('source') source:WorkSource,@Query('strategy') strategy:string,@Query('q') q?:string,@Query('after') after?:string){return this.config.recipientOptions(actor.id,source,strategy,q,after);}
  @Post('rules/notification') notificationRule(@CurrentUser() actor:Actor,@Body() body:Record<string,unknown>){return this.config.save(actor.id,'notification',body);}
  @Put('rules/notification/:id') updateNotificationRule(@CurrentUser() actor:Actor,@Param('id',ParseUUIDPipe) id:string,@Body() body:Record<string,unknown>){return this.config.save(actor.id,'notification',body,id);}
  @Post('rules/sla') slaRule(@CurrentUser() actor:Actor,@Body() body:Record<string,unknown>){return this.config.save(actor.id,'sla',body);}
  @Put('rules/sla/:id') updateSlaRule(@CurrentUser() actor:Actor,@Param('id',ParseUUIDPipe) id:string,@Body() body:Record<string,unknown>){return this.config.save(actor.id,'sla',body,id);}
  @Get('failures') failures(@CurrentUser() actor:Actor,@Query('source') source:WorkSource){if(!workSources.includes(source))throw new AppError({code:'VALIDATION_ERROR',message:'Chọn phân hệ để kiểm tra sự kiện lỗi.',statusCode:400});return this.config.failures(actor.id,source);}
  @Post('failures/:id/retry') retry(@CurrentUser() actor:Actor,@Param('id',ParseUUIDPipe) id:string){return this.config.retry(actor.id,id);}
}
