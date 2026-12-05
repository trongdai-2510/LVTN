import {Body,Controller,Get,Header,Param,Post} from '@nestjs/common';
import {Throttle} from '@nestjs/throttler';
import {ProductSelectionService} from './productSelection.service';
@Controller('public/product-selection')
export class PublicSelectionController{
  constructor(private readonly selection:ProductSelectionService){}
  @Get('categories/:id/profile')
  @Header('Cache-Control','no-store')
  @Throttle({default:{limit:60,ttl:60000}})
  profile(@Param('id')id:string){return this.selection.profile(id);}
  @Post('match')
  @Header('Cache-Control','no-store')
  @Throttle({default:{limit:15,ttl:60000}})
  match(@Body()body:unknown){return this.selection.match(body);}
}
