import {Body,Controller,Get,Header,Param,Post,Query,UseGuards} from '@nestjs/common';
import {Throttle} from '@nestjs/throttler';
import {AuthGuard} from '../../common/auth/auth.guard';
import {PermissionGuard} from '../../common/permissions/permission.guard';
import {RequirePermissions} from '../../common/permissions/permission.decorator';
import {CurrentUser} from '../../common/auth/current-user.decorator';
import type {CurrentUser as Actor} from '../../common/auth/auth.types';
import {TransactionalAudit} from '../../common/audit/transactional-audit.decorator';
import {SelectionConfigService} from './selectionConfig.service';
import {ProductSelectionService} from './productSelection.service';
import {SelectionReviewData} from './selectionReviewData';

@Controller('song-thanh/selection/categories')
@UseGuards(AuthGuard,PermissionGuard)
@TransactionalAudit()
export class SelectionConfigController{
  constructor(private readonly service:SelectionConfigService,private readonly selection:ProductSelectionService,private readonly reviewData:SelectionReviewData){}
  @Get(':id/review-data') @RequirePermissions('product_category.read','selection_profile.read','product_group.read','product_variant.read')
  @Header('Cache-Control','no-store') @Throttle({default:{limit:15,ttl:60000}})
  readReviewData(@Param('id') id:string,@CurrentUser() actor:Actor,@Query() query:Record<string,unknown>){return this.reviewData.read(id,actor.id,query);}
  @Get(':id/configuration') @RequirePermissions('product_category.read','selection_profile.read')
  read(@Param('id') id:string,@CurrentUser() actor:Actor,@Query('page') page?:string){return this.service.read(id,actor.id,page===undefined?1:Number(page));}
  @Post(':id/revisions') @RequirePermissions('product_category.read','selection_profile.read','selection_profile.update')
  submit(@Param('id') id:string,@CurrentUser() actor:Actor,@Body() body:unknown){return this.service.submit(id,actor.id,body);}
  @Post(':id/preview') @RequirePermissions('product_category.read','selection_profile.read')
  @Header('Cache-Control','no-store') @Throttle({default:{limit:15,ttl:60000}})
  preview(@Param('id') id:string,@CurrentUser() actor:Actor,@Body() body:unknown){return this.selection.preview(id,actor.id,body);}
  @Post(':id/revisions/:revisionId/restore') @RequirePermissions('product_category.read','selection_profile.read','selection_profile.update')
  restore(@Param('id') id:string,@Param('revisionId') revisionId:string,@CurrentUser() actor:Actor,@Body() body:unknown){return this.service.restore(id,revisionId,actor.id,body);}
  @Post(':id/revisions/:revisionId/decision') @RequirePermissions('product_category.read','selection_profile.read','selection_profile.review')
  decide(@Param('id') id:string,@Param('revisionId') revisionId:string,@CurrentUser() actor:Actor,@Body() body:unknown){return this.service.decide(id,revisionId,actor.id,body);}
}
