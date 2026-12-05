import { Module } from '@nestjs/common';

import { ProductGroupModule } from '../product-group/product-group.module';
import { ProductVariantController } from './product-variant.controller';
import { ProductVariantRepository } from './product-variant.repository';
import { ProductVariantService } from './product-variant.service';
import { VariantAttributeSuggestionsController } from './variant-attribute-suggestions.controller';
import { VariantAttributeSuggestionsService } from './variant-attribute-suggestions.service';
import {VariantBulkAttributesController} from './variantBulkAttributes.controller';
import {VariantBulkAttributesService} from './variantBulkAttributes.service';

@Module({
  imports: [ProductGroupModule],
  controllers: [ProductVariantController, VariantAttributeSuggestionsController,VariantBulkAttributesController],
  providers: [
    VariantBulkAttributesService,
    ProductVariantRepository,
    ProductVariantService,
    VariantAttributeSuggestionsService
  ],
  exports: [ProductVariantService]
})
export class ProductVariantModule {}
