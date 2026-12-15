import { Module } from '@nestjs/common';
import { RecaptchaModule } from '../../common/recaptcha/recaptcha.module';

import { DashboardModule } from '../dashboard/dashboard.module';
import { RedirectModule } from '../redirect/redirect.module';
import { PublicController } from './public.controller';
import { PublicProductFileRepository } from './public-product-file.repository';
import { PublicRepository } from './public.repository';
import { PublicService } from './public.service';
import { WebsitePageCatalogService } from './websitePageCatalog.service';
import { WebsitePageCatalogController } from './websitePageCatalog.controller';
import { WebsiteManagementController } from './websiteManagement.controller';
import { WebsiteManagementService } from './websiteManagement.service';

@Module({
  imports: [DashboardModule, RedirectModule, RecaptchaModule],
  controllers: [PublicController, WebsitePageCatalogController, WebsiteManagementController],
  providers: [PublicRepository, PublicProductFileRepository, PublicService, WebsitePageCatalogService, WebsiteManagementService]
})
export class PublicModule {}
