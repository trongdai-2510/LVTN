import {Body,Controller,Get,HttpCode,Param,Post,UseGuards} from '@nestjs/common';
import {AuthGuard} from '../../common/auth/auth.guard';
import {CurrentUser} from '../../common/auth/current-user.decorator';
import type {CurrentUser as Actor} from '../../common/auth/auth.types';
import {RequirePermissions} from '../../common/permissions/permission.decorator';
import {PermissionGuard} from '../../common/permissions/permission.guard';
import {TransactionalAudit} from '../../common/audit/transactional-audit.decorator';
import {VariantBulkAttributesService} from './variantBulkAttributes.service';

@Controller('song-thanh/variant-attribute-bulk')
@UseGuards(AuthGuard,PermissionGuard)
@RequirePermissions('product_variant.read','product_variant.update')
@TransactionalAudit()
export class VariantBulkAttributesController{
  constructor(private readonly service:VariantBulkAttributesService){}
  @Post('preview') @HttpCode(200)
  preview(@CurrentUser() actor:Actor,@Body() body:unknown){return this.service.preview(actor.id,body);}
  @Get(':id')
  read(@CurrentUser() actor:Actor,@Param('id') id:string){return this.service.read(actor.id,id);}
  @Post(':id/apply') @HttpCode(200)
  apply(@CurrentUser() actor:Actor,@Param('id') id:string,@Body() body:unknown){return this.service.apply(actor.id,id,body);}
}
