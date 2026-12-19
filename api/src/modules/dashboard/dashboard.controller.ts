import { Controller, Get, Query, UseGuards } from '@nestjs/common';

import { AuthGuard } from '../../common/auth/auth.guard';
import { RequireAnyPermission, RequirePermissions } from '../../common/permissions/permission.decorator';
import { PermissionGuard } from '../../common/permissions/permission.guard';
import { DashboardAnalyticsQueryDto } from './dashboard.dto';
import { DashboardService } from './dashboard.service';
import {CurrentUser} from '../../common/auth/current-user.decorator';
import type {CurrentUser as Actor} from '../../common/auth/auth.types';

@Controller('song-thanh/dashboard')
@UseGuards(AuthGuard, PermissionGuard)
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}
  @Get('requests-report')
  @RequireAnyPermission('contact.read', 'quote.read')
  requestReport(@CurrentUser() actor:Actor,@Query() query:Record<string,unknown>){return this.dashboardService.requestReport(actor.id,query);}
  @Get('products-report')
  @RequirePermissions('product_group.read')
  productReport(@CurrentUser() actor:Actor,@Query() query:Record<string,unknown>){return this.dashboardService.productReport(actor.id,query);}

  @Get('analytics')
  @RequirePermissions('product_group.read')
  getAnalytics(@Query() query: DashboardAnalyticsQueryDto) {
    return this.dashboardService.getAnalytics(query);
  }
}
