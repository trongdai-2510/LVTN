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
import { ContactAssigneeDto, ContactInternalNoteDto, ContactListQueryDto, ContactStatusDto } from './contact.dto';
import {
  assertDateRange,
  assertUuid,
  normalizeDeletedScope,
  normalizeMutationStatus,
  normalizeNoteText,
  normalizeNullableAssignee,
  normalizeOptionalAssignee,
  normalizeOptionalSearch,
  normalizeStatusFilter
} from './contact.guardrails';
import { ContactRepository } from './contact.repository';
import type { ContactDetailRecord } from './contact.types';

@Injectable()
export class ContactService {
  constructor(
    private readonly contactRepository: ContactRepository,
    private readonly logicUsers: LogicUserReferenceRepository
  ) {}

  async listContacts(query: ContactListQueryDto, currentUser: CurrentUser) {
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
      created_from: createdFrom,
      created_to: createdTo,
      deleted_scope: normalizeDeletedScope(query.deleted_scope)
    };
    const result = await this.contactRepository.list({
      filters,
      limit: pagination.limit,
      offset: pagination.offset
    });

    return {
      items: result.items,
      assignee_options: restricted ? [] : await this.contactRepository.listAssigneeFilterOptions(),
      pagination: createPaginationMeta({ page: pagination.page, pageSize: pagination.pageSize, total: result.total }),
      filters: {
        customer_id: filters.customer_id,
        q: filters.q,
        status: filters.status,
        assigned_to: filters.assigned_to,
        created_from: createdFromInput,
        created_to: createdToInput,
        deleted_scope: filters.deleted_scope
      }
    };
  }

  async getContactDetail(contactId: string, currentUser: CurrentUser | null) {
    this.requireActor(currentUser);
    const id = assertUuid('contact_id', contactId);
    const contact = await this.contactRepository.findById(id);
    const restricted = currentUser && !currentUser.roles.includes('super_admin');
    if (!contact || (restricted && contact.assigned_to !== await this.requireLogicUserId(currentUser))) throw this.notFound('Contact request was not found.');
    return this.buildDetail(contact, !restricted);
  }

  async updateStatus(contactId: string, input: ContactStatusDto, currentUser: CurrentUser | null) {
    const id = assertUuid('contact_id', contactId);
    const status = normalizeMutationStatus(input.status);
    const outcome = await this.contactRepository.updateStatus(id, status, { actor_id: this.requireActor(currentUser), expected_version: input.expected_version });
    this.assertActiveMutationOutcome(outcome);
    return this.getContactDetail(id, currentUser);
  }

  async updateAssignee(contactId: string, input: ContactAssigneeDto, currentUser: CurrentUser | null) {
    const id = assertUuid('contact_id', contactId);
    const assignedTo = normalizeNullableAssignee(input.assigned_to);
    const outcome = await this.contactRepository.updateAssignee(id, assignedTo, { actor_id: this.requireActor(currentUser), expected_version: input.expected_version });
    if (outcome === 'assignee_not_found') {
      throw this.notFound('Assignee was not found.');
    }
    if (outcome === 'assignee_not_eligible') {
      throw this.conflict('Người này cần quyền xem và cập nhật trạng thái liên hệ để được phân công.');
    }
    this.assertActiveMutationOutcome(outcome);
    return this.getContactDetail(id, currentUser);
  }

  async createInternalNote(
    contactId: string,
    input: ContactInternalNoteDto,
    currentUser: CurrentUser | null
  ) {
    const id = assertUuid('contact_id', contactId);
    const noteText = normalizeNoteText(input.note_text ?? input.note);
    const logicUserId = await this.requireLogicUserId(currentUser);
    const outcome = await this.contactRepository.createInternalNote(
      id,
      noteText,
      logicUserId,
      { actor_id: this.requireActor(currentUser), request_key: requestKey(input.request_key) }
    );
    this.assertActiveMutationOutcome(outcome.status);
    return this.getContactDetail(id, currentUser);
  }

  async archiveContact(contactId: string, currentUser: CurrentUser | null) {
    const id = assertUuid('contact_id', contactId);
    const outcome = await this.contactRepository.archive(id, { actor_id: this.requireActor(currentUser) });
    if (outcome === 'not_found') throw this.notFound('Contact request was not found.');
    if (outcome === 'archived') throw this.conflict('Contact request is already archived.');
    return this.getContactDetail(id, currentUser);
  }

  async restoreContact(contactId: string, currentUser: CurrentUser | null) {
    const id = assertUuid('contact_id', contactId);
    const outcome = await this.contactRepository.restore(id, { actor_id: this.requireActor(currentUser) });
    if (outcome === 'not_found') throw this.notFound('Contact request was not found.');
    if (outcome === 'active') throw this.conflict('Contact request is not archived.');
    return this.getContactDetail(id, currentUser);
  }

  async permanentlyDeleteContact(contactId: string, currentUser: CurrentUser | null) {
    const id = assertUuid('contact_id', contactId);
    this.assertSuperAdmin(currentUser);
    const outcome = await this.contactRepository.permanentlyDelete(id, { actor_id: this.requireActor(currentUser) });
    if (outcome === 'not_found') throw this.notFound('Contact request was not found.');
    if (outcome === 'active') {
      throw this.conflict('Phải lưu trữ liên hệ trước khi xóa vĩnh viễn.');
    }
    return { id, deleted: true };
  }

  private async buildDetail(contact: ContactDetailRecord, includeAssignees: boolean) {
    return {
      contact,
      internal_notes: await this.contactRepository.listInternalNotes(contact.id),
      assignee_options: includeAssignees ? await this.contactRepository.listAssigneeOptions() : []
    };
  }

  private assertActiveMutationOutcome(outcome: string): void {
    if (outcome === 'not_found') throw this.notFound('Contact request was not found.');
    if (outcome === 'archived') {
      throw this.conflict('Contact request is archived and cannot be processed.');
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
    return new AppError({ code: 'CONTACT_CONFLICT', message, statusCode: HttpStatus.CONFLICT });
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
        message: 'Chỉ Super Admin được xóa vĩnh viễn liên hệ.',
        statusCode: HttpStatus.FORBIDDEN
      });
    }
  }
}
