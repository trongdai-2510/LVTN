import { requestKey } from '../request-work/requestWorkPolicy';
import { HttpStatus, Injectable } from '@nestjs/common';

import { AppError } from '../../common/errors/app-error';
import type { CurrentUser } from '../../common/auth/auth.types';
import { ErrorCodes } from '../../common/errors/error-codes';
import { createPaginationMeta, getPaginationParams } from '../../common/pagination/pagination';
import { LogicUserReferenceRepository } from '../../common/users/logic-user-reference.repository';
import {
  localDateToUtcBoundary,
  normalizeOptionalLocalDate
} from '../../common/validation/date-filter';
import { QuoteAssigneeDto, QuoteInternalNoteDto, QuoteListQueryDto, QuoteStatusDto } from './quote.dto';
import {
  assertDateRange,
  assertUuid,
  normalizeDeletedScope,
  normalizeMutationStatus,
  normalizeNoteText,
  normalizeNullableAssignee,
  normalizeOptionalAssignee,
  normalizeOptionalSearch,
  normalizeOptionalUuid,
  normalizeStatusFilter
} from './quote.guardrails';
import { QuoteRepository } from './quote.repository';
import type { QuoteDetailRecord } from './quote.types';

@Injectable()
export class QuoteService {
  constructor(
    private readonly quoteRepository: QuoteRepository,
    private readonly logicUsers: LogicUserReferenceRepository
  ) {}

  async listQuotes(query: QuoteListQueryDto, currentUser: CurrentUser) {
    const restricted = !currentUser.roles.includes('super_admin');
    const pagination = getPaginationParams(query);
    const createdFromInput = normalizeOptionalLocalDate(
      'created_from',
      query.created_from
    );
    const createdToInput = normalizeOptionalLocalDate(
      'created_to',
      query.created_to
    );
    const createdFrom = localDateToUtcBoundary(createdFromInput, 'start');
    const createdTo = localDateToUtcBoundary(createdToInput, 'end');
    assertDateRange(createdFrom, createdTo);
    const filters = {
      customer_id: query.customer_id === undefined ? null : assertUuid('customer_id', query.customer_id),
      q: normalizeOptionalSearch(query.q),
      status: normalizeStatusFilter(query.status),
      assigned_to: restricted
        ? await this.requireLogicUserId(currentUser) : normalizeOptionalAssignee(query.assigned_to),
      product_group_id: normalizeOptionalUuid('product_group_id', query.product_group_id),
      product_variant_id: normalizeOptionalUuid('product_variant_id', query.product_variant_id),
      created_from: createdFrom,
      created_to: createdTo,
      deleted_scope: normalizeDeletedScope(query.deleted_scope)
    };
    const result = await this.quoteRepository.list({
      filters,
      limit: pagination.limit,
      offset: pagination.offset
    });

    return {
      items: result.items,
      assignee_options: restricted ? [] : await this.quoteRepository.listAssigneeFilterOptions(),
      pagination: createPaginationMeta({ page: pagination.page, pageSize: pagination.pageSize, total: result.total }),
      filters: {
        customer_id: filters.customer_id,
        q: filters.q,
        status: filters.status,
        assigned_to: filters.assigned_to,
        product_group_id: filters.product_group_id,
        product_variant_id: filters.product_variant_id,
        created_from: createdFromInput,
        created_to: createdToInput,
        deleted_scope: filters.deleted_scope
      }
    };
  }

  async getQuoteDetail(quoteId: string, currentUser: CurrentUser | null) {
    this.requireActor(currentUser);
    const id = assertUuid('quote_id', quoteId);
    const quote = await this.quoteRepository.findById(id);
    const restricted = currentUser && !currentUser.roles.includes('super_admin');
    if (!quote || (restricted && quote.assigned_to !== await this.requireLogicUserId(currentUser))) throw this.notFound('Quote request was not found.');
    return this.buildDetail(quote, !restricted);
  }

  async updateStatus(quoteId: string, input: QuoteStatusDto, currentUser: CurrentUser | null) {
    const id = assertUuid('quote_id', quoteId);
    const status = normalizeMutationStatus(input.status);
    const outcome = await this.quoteRepository.updateStatus(id, status, { actor_id: this.requireActor(currentUser), expected_version: input.expected_version });
    this.assertActiveMutationOutcome(outcome);
    return this.getQuoteDetail(id, currentUser);
  }

  async updateAssignee(quoteId: string, input: QuoteAssigneeDto, currentUser: CurrentUser | null) {
    const id = assertUuid('quote_id', quoteId);
    const assignedTo = normalizeNullableAssignee(input.assigned_to);
    const outcome = await this.quoteRepository.updateAssignee(id, assignedTo, { actor_id: this.requireActor(currentUser), expected_version: input.expected_version });
    if (outcome === 'assignee_not_found') {
      throw this.notFound('Assignee was not found.');
    }
    if (outcome === 'assignee_not_eligible') {
      throw this.conflict('Người này cần quyền xem và cập nhật trạng thái báo giá để được phân công.');
    }
    this.assertActiveMutationOutcome(outcome);
    return this.getQuoteDetail(id, currentUser);
  }

  async archiveQuote(quoteId: string, currentUser: CurrentUser | null) {
    const id = assertUuid('quote_id', quoteId);
    const outcome = await this.quoteRepository.archive(id, { actor_id: this.requireActor(currentUser) });
    if (outcome === 'not_found') throw this.notFound('Quote request was not found.');
    if (outcome === 'archived') throw this.conflict('Quote request is already archived.');
    return this.getQuoteDetail(id, currentUser);
  }

  async restoreQuote(quoteId: string, currentUser: CurrentUser | null) {
    const id = assertUuid('quote_id', quoteId);
    const outcome = await this.quoteRepository.restore(id, { actor_id: this.requireActor(currentUser) });
    if (outcome === 'not_found') throw this.notFound('Quote request was not found.');
    if (outcome === 'active') throw this.conflict('Quote request is not archived.');
    return this.getQuoteDetail(id, currentUser);
  }

  async permanentlyDeleteQuote(quoteId: string, currentUser: CurrentUser | null) {
    const id = assertUuid('quote_id', quoteId);
    this.assertSuperAdmin(currentUser);
    const outcome = await this.quoteRepository.permanentlyDelete(id, { actor_id: this.requireActor(currentUser) });
    if (outcome === 'not_found') throw this.notFound('Quote request was not found.');
    if (outcome === 'active') {
      throw this.conflict('Phải lưu trữ yêu cầu báo giá trước khi xóa vĩnh viễn.');
    }
    return { id, deleted: true };
  }

  async createInternalNote(
    quoteId: string,
    input: QuoteInternalNoteDto,
    currentUser: CurrentUser | null
  ) {
    const id = assertUuid('quote_id', quoteId);
    const noteText = normalizeNoteText(input.note_text ?? input.note);
    const logicUserId = await this.requireLogicUserId(currentUser);
    const outcome = await this.quoteRepository.createInternalNote(
      id,
      noteText,
      logicUserId,
      { actor_id: this.requireActor(currentUser), request_key: requestKey(input.request_key) }
    );
    this.assertActiveMutationOutcome(outcome.status);
    return this.getQuoteDetail(id, currentUser);
  }

  private async buildDetail(quote: QuoteDetailRecord, includeAssignees: boolean) {
    return {
      quote,
      items: await this.quoteRepository.listItems(quote.id),
      internal_notes: await this.quoteRepository.listInternalNotes(quote.id),
      assignee_options: includeAssignees ? await this.quoteRepository.listAssigneeOptions() : []
    };
  }

  private assertActiveMutationOutcome(outcome: string): void {
    if (outcome === 'not_found') throw this.notFound('Quote request was not found.');
    if (outcome === 'archived') {
      throw this.conflict('Quote request is archived and cannot be processed.');
    }
  }

  private requireActor(user: CurrentUser | null): string {
    if (!user) throw new AppError({ code: 'AUTH_UNAUTHORIZED', message: 'Authentication is required.', statusCode: 401 });
    return user.id;
  }

  private notFound(message: string): AppError {
    return new AppError({ code: ErrorCodes.NOT_FOUND, message, statusCode: HttpStatus.NOT_FOUND });
  }

  private conflict(message: string): AppError {
    return new AppError({ code: 'QUOTE_CONFLICT', message, statusCode: HttpStatus.CONFLICT });
  }

  private async requireLogicUserId(
    currentUser: CurrentUser | null
  ): Promise<number> {
    if (!currentUser) {
      throw new AppError({
        code: ErrorCodes.AUTH_UNAUTHORIZED,
        message: 'Authentication is required.',
        statusCode: HttpStatus.UNAUTHORIZED
      });
    }
    const logicUserId = await this.logicUsers.findLogicUserId(currentUser.id);
    if (logicUserId === null) {
      throw new AppError({
        code: ErrorCodes.INTERNAL_SERVER_ERROR,
        message: 'The authenticated user has no business reference id.',
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR
      });
    }
    return logicUserId;
  }

  private assertSuperAdmin(currentUser: CurrentUser | null): void {
    if (!currentUser?.roles.includes('super_admin')) {
      throw new AppError({
        code: ErrorCodes.PERMISSION_DENIED,
        message: 'Chỉ Super Admin được xóa vĩnh viễn yêu cầu báo giá.',
        statusCode: HttpStatus.FORBIDDEN
      });
    }
  }
}
