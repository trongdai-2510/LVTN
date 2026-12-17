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
import { FollowupService } from './followup.service';
import type { RequestSource } from './requestWorkPolicy';

@Controller('song-thanh/followup/:source/:id')
@UseGuards(AuthGuard)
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
  @Get('proof/:entry')
  proof(
    @Param('source') source: RequestSource,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('entry') entry: string,
    @CurrentUser() actor: Actor,
  ) {
    return this.service.proof(source, id, actor.id, entry);
  }
  @Post()
  @UseInterceptors(
    FileInterceptor('proof', { limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 8, fieldSize: 8192 } }),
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
@UseGuards(AuthGuard)
export class OfflineIntakeController {
  constructor(private readonly service: FollowupService) {}
  @Get('followup-queue')
  queue(
    @CurrentUser() actor: Actor,
    @Query('offset') offset = '0',
    @Query('filter') filter = 'active',
    @Query('staff') staff = '',
    @Query('summary') summary = '',
    @Query('customer_id') customerId?: string,
  ) {
    return this.service.queue(actor.id, Number(offset), filter, staff, summary === '1', customerId);
  }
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
    return this.service.sharedQuote(input?.token);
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
