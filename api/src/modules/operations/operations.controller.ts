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

import { PersonalAccount, RequireAnyPermission, RequirePermissions, RequireRequestAccess, RequireSource } from '../../common/permissions/permission.decorator';
import { PermissionGuard } from '../../common/permissions/permission.guard';
import { sourceReadPermissions } from './operationsPolicy';

const sources = Object.fromEntries(workSources.map(source => [source, sourceReadPermissions(source)]));
const workAccess = () => RequireAnyPermission('contact.read', 'quote.read', 'import.read',
  'product_group.read', 'page_content.read', 'project.read', 'service.read');

@Controller('song-thanh/operations')
@UseGuards(AuthGuard, PermissionGuard)
export class OperationsController {
  constructor(private readonly inbox:OperationsInbox,private readonly stream:OperationsStream,private readonly config:OperationsConfig,private readonly work:OperationsWork,private readonly history:OperationsHistory) {}
  @RequireSource({...sources, account: ['admin_user.read']}, true)
  @Get('history/:source/:id') historyList(@CurrentUser() actor:Actor,@Param('source') source:string,@Param('id',ParseUUIDPipe) id:string,@Query('before') before?:string){return this.history.read(actor.id,source,id,before);}
  @workAccess()
  @Get('work') workList(@CurrentUser() actor:Actor,@Query() query:WorkFilter){return this.work.list(actor.id,query);}
  @RequireSource(sources)
  @Get('work/:source/:id/guide') workGuide(@CurrentUser() actor:Actor,@Param('source') source:string,@Param('id',ParseUUIDPipe) id:string){return this.work.guide(actor.id,source,id);}
  @workAccess()
  @Get('overview') overview(@CurrentUser() actor:Actor,@Query() query:Record<string,unknown>){return this.work.overview(actor.id,query);}
  @workAccess()
  @Get('report') report(@CurrentUser() actor:Actor,@Query() query:Record<string,unknown>){return this.work.report(actor.id,query);}
  @RequireRequestAccess('claim')
  @Post('work/:source/:id/claim') claim(@CurrentUser() actor:Actor,@Param('source') source:string,@Param('id',ParseUUIDPipe) id:string,@Body() body:Record<string,unknown>){return this.work.claim(actor.id,source,id,body);}
  @PersonalAccount()
  @Get('notifications') list(@CurrentUser() actor:Actor,@Query() query:InboxFilter){return this.inbox.list(actor.id,query);}
  @PersonalAccount()
  @Put('notifications/:id') update(@CurrentUser() actor:Actor,@Param('id',ParseUUIDPipe) id:string,@Body() body:Record<string,unknown>){return this.inbox.update(actor.id,id,body);}
  @PersonalAccount()
  @Post('notifications/read-all') readAll(@CurrentUser() actor:Actor,@Body() body:Record<string,unknown>){if(Object.keys(body).some(key=>key!=='source')||body.source!==undefined&&typeof body.source!=='string')throw new AppError({code:'VALIDATION_ERROR',message:'Phân hệ chưa hợp lệ.',statusCode:400});return this.inbox.markAllRead(actor.id,body.source as string|undefined);}
  @PersonalAccount()
  @Get('preferences') preferences(@CurrentUser() actor:Actor){return this.inbox.preferences(actor.id);}
  @PersonalAccount()
  @Put('preferences') savePreference(@CurrentUser() actor:Actor,@Body() body:{source_module:string;enabled:boolean;event_type?:string}){return this.inbox.preferences(actor.id,body);}
  @PersonalAccount()
  @Sse('stream') events(@CurrentUser() actor:Actor,@Headers('authorization') header:string){return this.stream.open(actor.id,header.slice(7));}
  @RequirePermissions('operations.manage_rules')
  @Get('rules') rules(@CurrentUser() actor:Actor){return this.config.list(actor.id);}
  @RequirePermissions('operations.manage_rules')
  @Get('recipient-options') recipientOptions(@CurrentUser() actor:Actor,@Query('source') source:WorkSource,@Query('strategy') strategy:string,@Query('q') q?:string,@Query('after') after?:string){return this.config.recipientOptions(actor.id,source,strategy,q,after);}
  @RequirePermissions('operations.manage_rules')
  @Post('rules/notification') notificationRule(@CurrentUser() actor:Actor,@Body() body:Record<string,unknown>){return this.config.save(actor.id,'notification',body);}
  @RequirePermissions('operations.manage_rules')
  @Put('rules/notification/:id') updateNotificationRule(@CurrentUser() actor:Actor,@Param('id',ParseUUIDPipe) id:string,@Body() body:Record<string,unknown>){return this.config.save(actor.id,'notification',body,id);}
  @RequirePermissions('operations.manage_rules')
  @Post('rules/sla') slaRule(@CurrentUser() actor:Actor,@Body() body:Record<string,unknown>){return this.config.save(actor.id,'sla',body);}
  @RequirePermissions('operations.manage_rules')
  @Put('rules/sla/:id') updateSlaRule(@CurrentUser() actor:Actor,@Param('id',ParseUUIDPipe) id:string,@Body() body:Record<string,unknown>){return this.config.save(actor.id,'sla',body,id);}
  @RequirePermissions('operations.manage_rules')
  @Get('failures') failures(@CurrentUser() actor:Actor,@Query('source') source:WorkSource){if(!workSources.includes(source))throw new AppError({code:'VALIDATION_ERROR',message:'Chọn phân hệ để kiểm tra sự kiện lỗi.',statusCode:400});return this.config.failures(actor.id,source);}
  @RequirePermissions('operations.manage_rules')
  @Post('failures/:id/retry') retry(@CurrentUser() actor:Actor,@Param('id',ParseUUIDPipe) id:string){return this.config.retry(actor.id,id);}
}
