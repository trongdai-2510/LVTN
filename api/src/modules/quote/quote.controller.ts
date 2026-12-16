import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query, UseGuards } from '@nestjs/common';

import { AuthGuard } from '../../common/auth/auth.guard';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { CurrentUser as CurrentUserContext } from '../../common/auth/auth.types';
import { RequirePermissions } from '../../common/permissions/permission.decorator';
import { PermissionGuard } from '../../common/permissions/permission.guard';
import { QuoteAssigneeDto, QuoteInternalNoteDto, QuoteListQueryDto, QuoteStatusDto } from './quote.dto';
import { QuoteService } from './quote.service';

@Controller('song-thanh/quotes')
@UseGuards(AuthGuard, PermissionGuard)
export class QuoteController {
  constructor(private readonly quoteService: QuoteService) {}

  @Get()
  @RequirePermissions('quote.read')
  listQuotes(@Query() query: QuoteListQueryDto, @CurrentUser() user: CurrentUserContext) {
    return this.quoteService.listQuotes(query, user);
  }

  @Get(':id')
  @RequirePermissions('quote.read')
  getQuoteDetail(@Param('id') id: string, @CurrentUser() user: CurrentUserContext) {
    return this.quoteService.getQuoteDetail(id, user);
  }

  @Put(':id/status')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('quote.update_status')
  updateStatus(@Param('id') id: string, @Body() body: QuoteStatusDto, @CurrentUser() user: CurrentUserContext) {
    return this.quoteService.updateStatus(id, body, user);
  }

  @Put(':id/assignee')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('quote.assign')
  updateAssignee(@Param('id') id: string, @Body() body: QuoteAssigneeDto, @CurrentUser() user: CurrentUserContext) {
    return this.quoteService.updateAssignee(id, body, user);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('quote.archive')
  archiveQuote(@Param('id') id: string, @CurrentUser() user: CurrentUserContext) {
    return this.quoteService.archiveQuote(id, user);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('quote.restore')
  restoreQuote(@Param('id') id: string, @CurrentUser() user: CurrentUserContext) {
    return this.quoteService.restoreQuote(id, user);
  }

  @Delete(':id/permanent')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('quote.archive')
  permanentlyDeleteQuote(
    @Param('id') id: string,
    @CurrentUser() currentUser: CurrentUserContext | null
  ) {
    return this.quoteService.permanentlyDeleteQuote(id, currentUser);
  }

  @Post(':id/internal-notes')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('quote_note.create')
  createInternalNote(
    @Param('id') id: string,
    @Body() body: QuoteInternalNoteDto,
    @CurrentUser() currentUser: CurrentUserContext | null
  ) {
    return this.quoteService.createInternalNote(id, body, currentUser);
  }
}
