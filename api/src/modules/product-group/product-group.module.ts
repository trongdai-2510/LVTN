import { Module } from '@nestjs/common';

import { ProductGroupController } from './product-group.controller';
import { ProductGroupRepository } from './product-group.repository';
import { ProductGroupService } from './product-group.service';
import { ProductRevisionService } from './productRevision.service';

@Module({
  controllers: [ProductGroupController],
  providers: [ProductGroupRepository, ProductGroupService, ProductRevisionService],
  exports: [ProductGroupService, ProductGroupRepository, ProductRevisionService]
})
export class ProductGroupModule {}
