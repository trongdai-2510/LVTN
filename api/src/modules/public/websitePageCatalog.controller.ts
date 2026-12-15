import { Controller, Get, Header, Query } from '@nestjs/common';
import { WebsitePageCatalogService, WebsitePageCatalogQuery } from './websitePageCatalog.service';

@Controller('public/website-pages')
export class WebsitePageCatalogController {
  constructor(private readonly catalog: WebsitePageCatalogService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Query() query: WebsitePageCatalogQuery) {
    return this.catalog.list(query);
  }
}
