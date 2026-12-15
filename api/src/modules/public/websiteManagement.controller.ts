import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../../common/auth/auth.guard';
import { PermissionGuard } from '../../common/permissions/permission.guard';
import { RequirePermissions } from '../../common/permissions/permission.decorator';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { CurrentUser as User } from '../../common/auth/auth.types';
import { WebsiteManagementService, WebsiteManagementQuery } from './websiteManagement.service';

@Controller('song-thanh/website-pages')
@UseGuards(AuthGuard, PermissionGuard)
export class WebsiteManagementController {
  constructor(private readonly management: WebsiteManagementService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions('page_content.read')
  list(@Query() query: WebsiteManagementQuery, @CurrentUser() user: User | null) {
    return this.management.list(query, user?.permissions ?? []);
  }
}
