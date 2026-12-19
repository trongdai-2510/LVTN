import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query, UseGuards } from '@nestjs/common';

import { AuthGuard } from '../../common/auth/auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { CurrentUser as CurrentUserContext } from '../../common/auth/auth.types';
import { RequirePermissions, SuperAdminOnly } from '../../common/permissions/permission.decorator';
import { PermissionGuard } from '../../common/permissions/permission.guard';
import { CreateCustomerDto, CustomerListQueryDto, CustomerVersionDto, UpdateCustomerDto } from './customer.dto';
import { CustomerService } from './customer.service';
import {TransactionalAudit} from '../../common/audit/transactional-audit.decorator';

@Controller('song-thanh/customers')
@UseGuards(AuthGuard, PermissionGuard)
@TransactionalAudit()
export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

  @Get()
  @RequirePermissions('customer.read')
  listCustomers(@Query() query: CustomerListQueryDto, @CurrentUser() user: CurrentUserContext) {
    return this.customerService.listCustomers(query, user);
  }

  @Post()
  @RequirePermissions('customer.create')
  createCustomer(@Body() body: CreateCustomerDto, @CurrentUser() user: CurrentUserContext) {
    return this.customerService.createCustomer(body, user);
  }

  @Get(':id')
  @RequirePermissions('customer.read')
  getCustomerDetail(@Param('id') id: string, @CurrentUser() user: CurrentUserContext) {
    return this.customerService.getCustomerDetail(id, user);
  }

  @Put(':id')
  @RequirePermissions('customer.update')
  updateCustomer(@Param('id') id: string, @Body() body: UpdateCustomerDto, @CurrentUser() user: CurrentUserContext) {
    return this.customerService.updateCustomer(id, body, user);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('customer.archive')
  archiveCustomer(@Param('id') id: string, @CurrentUser() user: CurrentUserContext,@Body() version:CustomerVersionDto) {
    return this.customerService.archiveCustomer(id, user,version);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('customer.restore')
  restoreCustomer(@Param('id') id: string, @CurrentUser() user: CurrentUserContext,@Body() version:CustomerVersionDto) {
    return this.customerService.restoreCustomer(id, user,version);
  }

  @SuperAdminOnly()
  @Delete(':id/permanent')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('customer.archive')
  permanentlyDeleteCustomer(
    @Param('id') id: string,
    @CurrentUser() currentUser: CurrentUserContext | null,
    @Query() version:CustomerVersionDto
  ) {
    return this.customerService.permanentlyDeleteCustomer(id, currentUser,version);
  }
}
