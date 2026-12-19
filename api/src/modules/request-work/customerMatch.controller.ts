import { RequirePermissions, RequireRequestAccess } from '../../common/permissions/permission.decorator';
import { PermissionGuard } from '../../common/permissions/permission.guard';
import {Body,Controller,Get,Param,ParseUUIDPipe,Post,Query,UseGuards} from '@nestjs/common';
import {AuthGuard} from '../../common/auth/auth.guard';
import {CurrentUser} from '../../common/auth/current-user.decorator';
import type {CurrentUser as Actor} from '../../common/auth/auth.types';
import {CustomerMatchService} from './customerMatch.service';
import {RequestWorkService} from './requestWork.service';
@Controller('song-thanh/request-work')
@UseGuards(AuthGuard, PermissionGuard)
@RequireRequestAccess()
export class CustomerMatchController{
  constructor(private readonly matching:CustomerMatchService,private readonly work:RequestWorkService){}
  @RequirePermissions('customer.read')
  @Get(':source/:id/customer-match') read(@Param('source') source:string,@Param('id',ParseUUIDPipe) id:string,@CurrentUser() actor:Actor,@Query('customer_id') selected?:string){return this.matching.read(this.work.source(source),id,actor.id,selected);}
  @RequirePermissions('customer.read','customer_match.resolve')
  @Post(':source/:id/customer-match/resolve') resolve(@Param('source') source:string,@Param('id',ParseUUIDPipe) id:string,@CurrentUser() actor:Actor,@Body() input:Record<string,unknown>){return this.matching.resolve(this.work.source(source),id,actor.id,input);}
}
