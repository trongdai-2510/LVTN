import { RequireAnyPermission, RequirePermissions, RequireRequestAccess, RequireRole, SuperAdminOnly } from '../../common/permissions/permission.decorator';
import { PermissionGuard } from '../../common/permissions/permission.guard';
import {
  Body,
  Controller,
  Get,
  Query,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '../../common/auth/auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { CurrentUser as Actor } from '../../common/auth/auth.types';
import { CareReportService } from './careReport.service';
import { sampleQuote } from '../operations/mailTemplates';
import { FollowupService } from './followup.service';
import type { RequestSource } from './requestWorkPolicy';

@Controller('song-thanh/followup/:source/:id')
@UseGuards(AuthGuard, PermissionGuard)
@RequireRequestAccess()
export class FollowupController {
  constructor(private readonly service: FollowupService) {}
  @Get()
  detail(
    @Param('source') source: RequestSource,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: Actor,
  ) {
    return this.service.read(source, id, actor.id);
  }
  @RequireRequestAccess('update')
  @Post('email/preview')
  previewMail(
    @Param('source') source: RequestSource,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: Actor,
    @Body() body: Record<string, unknown>,
  ) {
    return this.service.customerMail(source, id, actor.id, body, false);
  }
  @RequireRequestAccess('update')
  @Post('email/send')
  sendMail(
    @Param('source') source: RequestSource,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: Actor,
    @Body() body: Record<string, unknown>,
  ) {
    return this.service.customerMail(source, id, actor.id, body, true);
  }
  @SuperAdminOnly()
  @Get('document/:entry')
  document(
    @Param('source') source: RequestSource,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('entry') entry: string,
    @CurrentUser() actor: Actor,
  ) {
    return this.service.document(source, id, actor.id, entry);
  }
  @Get('proof/:entry')
  proof(
    @Param('source') source: RequestSource,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('entry') entry: string,
    @CurrentUser() actor: Actor,
  ) {
    return this.service.proof(source, id, actor.id, entry);
  }
  @RequireRequestAccess('update')
  @Get('materials')
  materials(
    @Param('source') source: RequestSource,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: Actor,
    @Query('q') query: string,
  ) {
    return this.service.materials(source, id, actor.id, query);
  }
  @RequireRequestAccess('update')
  @Post()
  @UseInterceptors(
    FileInterceptor('proof', {
      limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 12, fieldSize: 65536 },
    }),
  )
  change(
    @Param('source') source: RequestSource,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: Actor,
    @Body() input: Record<string, unknown>,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.service.change(source, id, actor.id, input ?? {}, file?.buffer);
  }
}

@Controller('song-thanh')
@UseGuards(AuthGuard, PermissionGuard)
export class OfflineIntakeController {
  constructor(
    private readonly service: FollowupService,
    private readonly report: CareReportService,
  ) {}
  @RequireRole('product_admin')
  @Get('sales-settings')
  settings(@CurrentUser() actor: Actor, @Query('tax') tax?: string) {
    return this.service.settings(actor.id, undefined, tax === '1');
  }
  @SuperAdminOnly()
  @Post('sales-settings')
  policy(@CurrentUser() actor: Actor, @Body() input: Record<string, unknown>) {
    return this.service.settings(actor.id, input ?? {});
  }
  @RequireRole('sales_admin')
  @Get('care-report')
  reportPage(@CurrentUser() actor: Actor, @Query() query: Parameters<CareReportService['read']>[1]) {
    return this.report.read(actor.id, query);
  }
  // Sales can acknowledge their own review. Only the manager can write it.
  @RequireRole('sales_admin')
  @Post('care-report/reviews')
  review(@CurrentUser() actor: Actor, @Body() input: Record<string, unknown>) {
    return this.report.save(actor.id, input ?? {});
  }
  @RequireAnyPermission('contact.read', 'quote.read')
  @Get('followup-queue')
  queue(
    @CurrentUser() actor: Actor,
    @Query('offset') offset = '0',
    @Query('filter') filter = 'active',
    @Query('staff') staff = '',
    @Query('summary') summary = '',
    @Query('customer_id') customerId?: string,
    @Query('q') search?: string,
  ) {
    return this.service.queue(actor.id, Number(offset), filter, staff, summary === '1', customerId, search);
  }
  @RequirePermissions('contact.read', 'contact.assign', 'contact.update_status')
  @Post('offline-intake')
  create(@CurrentUser() actor: Actor, @Body() input: Record<string, unknown>) {
    return this.service.intake(actor.id, input ?? {});
  }
}

@Controller('public/service-feedback')
export class FeedbackController {
  constructor(private readonly service: FollowupService) {}
  @Post('quote')
  quote(@Body() input: Record<string, unknown>) {
    if (typeof input?.token === 'string' && /^demo-\d{13}$/.test(input.token))
      return sampleQuote(Number(input.token.slice(5)));
    return this.service.sharedQuote(input?.token);
  }
  @Post('status')
  status(@Body() input: Record<string, unknown>) {
    return this.service.ratingStatus(input?.token);
  }
  @Post('respond')
  respond(@Body() input: Record<string, unknown>) {
    return this.service.sharedQuote(input?.token, input ?? {});
  }
  @Post()
  rate(@Body() input: Record<string, unknown>) {
    return this.service.rate(input?.token, input ?? {});
  }
}
