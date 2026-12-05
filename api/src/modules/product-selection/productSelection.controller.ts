import {Body,Controller,Header,Post} from '@nestjs/common';
import {Throttle} from '@nestjs/throttler';
import {ProductComparisonService} from './productComparison.service';
@Controller('public/product-comparison')
export class ProductComparisonController {
  constructor(private readonly comparison:ProductComparisonService){}
  @Post('resolve')
  @Header('Cache-Control','no-store')
  @Throttle({default:{limit:60,ttl:60000}})
  resolve(@Body() body:unknown){return this.comparison.resolve(body);}
}
