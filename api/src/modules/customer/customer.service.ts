import { HttpStatus, Injectable } from '@nestjs/common';

import { createPaginationMeta, getPaginationParams } from '../../common/pagination/pagination';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import type { CurrentUser } from '../../common/auth/auth.types';
import { CreateCustomerDto, CustomerListQueryDto, CustomerVersionDto, UpdateCustomerDto } from './customer.dto';
import {
  assertUuid,
  normalizeDeletedScope,
  normalizeNullableEmail,
  normalizeNullableText,
  normalizeOptionalSearch,
  normalizeRequiredText,
  normalizeSourceKind
} from './customer.guardrails';
import { CustomerRepository } from './customer.repository';
import type { CustomerMutationInput } from './customer.types';

@Injectable()
export class CustomerService {
  constructor(private readonly customerRepository: CustomerRepository) {}

  async listCustomers(query: CustomerListQueryDto, user: CurrentUser | null) {
    const pagination = getPaginationParams(query);
    const filters = {
      q: normalizeOptionalSearch(query.q),
      source_kind: normalizeSourceKind(query.source_kind),
      deleted_scope: normalizeDeletedScope(query.deleted_scope)
    };

    const result = await this.customerRepository.listForActor({
      filters,
      limit: pagination.limit,
      offset: pagination.offset
    }, this.requireActor(user));

    return {
      items: result.items,
      source_capabilities: result.source_capabilities,
      pagination: createPaginationMeta({
        page: pagination.page,
        pageSize: pagination.pageSize,
        total: result.total
      }),
      filters
    };
  }

  async getCustomerDetail(customerId: string, user: CurrentUser | null) {
    const result = await this.customerRepository.detailForActor(assertUuid('customer_id', customerId), this.requireActor(user));
    if (!result) throw this.notFound('Customer profile was not found.');
    return result;
  }

  async createCustomer(input: CreateCustomerDto, user: CurrentUser | null) {
    const mutation = this.normalizeCreateInput(input);
    const actorId = this.requireActor(user);
    // Quyền, phiên bản và thay đổi dữ liệu được kiểm tra trong cùng transaction.
    return this.customerRepository.withMutation(
      actorId, 'create', null, undefined,
      async repository => {
        const created = await repository.create(mutation);
        return this.mutationDetail(repository, created.id, actorId);
      }
    );
  }

  async updateCustomer(customerId: string, input: UpdateCustomerDto, user: CurrentUser | null) {
    const id = assertUuid('customer_id', customerId);
    const mutation = this.normalizeUpdateInput(input);
    const actorId = this.requireActor(user);
    return this.customerRepository.withMutation(
      actorId, 'update', id, input.expected_fingerprint,
      async repository => {
        this.assertActiveMutationOutcome(await repository.update(id, mutation));
        return this.mutationDetail(repository, id, actorId);
      }
    );
  }

  async archiveCustomer(customerId: string, user: CurrentUser | null, version: CustomerVersionDto = {}) {
    const id = assertUuid('customer_id', customerId);
    const actorId = this.requireActor(user);
    return this.customerRepository.withMutation(
      actorId, 'archive', id, version.expected_fingerprint,
      async repository => {
        const outcome = await repository.archive(id);
        if (outcome === 'not_found') {
          throw this.notFound('Customer profile was not found.');
        }
        if (outcome === 'archived') {
          throw this.conflict('Customer profile is already archived.');
        }
        return this.mutationDetail(repository, id, actorId);
      }
    );
  }

  async restoreCustomer(customerId: string, user: CurrentUser | null, version: CustomerVersionDto = {}) {
    const id = assertUuid('customer_id', customerId);
    const actorId = this.requireActor(user);
    return this.customerRepository.withMutation(
      actorId, 'restore', id, version.expected_fingerprint,
      async repository => {
        const outcome = await repository.restore(id);
        if (outcome === 'not_found') {
          throw this.notFound('Customer profile was not found.');
        }
        if (outcome === 'active') {
          throw this.conflict('Customer profile is not archived.');
        }
        return this.mutationDetail(repository, id, actorId);
      }
    );
  }

  async permanentlyDeleteCustomer(customerId: string, currentUser: CurrentUser | null, version: CustomerVersionDto = {}) {
    const id = assertUuid('customer_id', customerId);
    const actorId = this.requireActor(currentUser);
    return this.customerRepository.withMutation(
      actorId, 'permanent_delete', id, version.expected_fingerprint,
      async repository => {
        const outcome = await repository.permanentlyDeleteWithGuard(id);
        if (outcome.status === 'not_found') {
          throw this.notFound('Customer profile was not found.');
        }
        if (outcome.status === 'active') {
          throw this.conflict('Phải lưu trữ hồ sơ trước khi xóa vĩnh viễn.');
        }
        if (outcome.status === 'blocked') {
          throw new AppError({
            code: 'CUSTOMER_PERMANENT_DELETE_BLOCKED',
            message: 'Không thể xóa vĩnh viễn vì hồ sơ vẫn còn liên hệ hoặc báo giá đang hoạt động.',
            statusCode: HttpStatus.CONFLICT,
            details: outcome.sources
          });
        }
        return { entity_id: id, value: async () => ({ id, deleted: true }) };
      }
    );
  }

  private mutationDetail(repository: CustomerRepository, id: string, actorId: string) {
    return { entity_id: id, value: async () => {
      const value = await repository.detailForActor(id, actorId);
      if (!value) throw this.notFound('Customer profile was not found.');
      return value;
    } };
  }

  private requireActor(user: CurrentUser | null): string {
    if (!user) throw new AppError({
      code: 'AUTH_UNAUTHORIZED', message: 'Authentication is required.', statusCode: 401
    });
    return user.id;
  }

  private assertActiveMutationOutcome(outcome: string): void {
    if (outcome === 'not_found') {
      throw this.notFound('Customer profile was not found.');
    }
    if (outcome === 'archived') {
      throw this.conflict('Customer profile is archived.');
    }
  }

  private normalizeCreateInput(input: CreateCustomerDto) {
    return {
      full_name: normalizeRequiredText('full_name', input.full_name, 128),
      phone: normalizeNullableText('phone', input.phone, 32) ?? null,
      email: normalizeNullableEmail(input.email) ?? null,
      company_name: normalizeNullableText('company_name', input.company_name, 255) ?? null
    };
  }

  private normalizeUpdateInput(input: UpdateCustomerDto): CustomerMutationInput {
    const mutation: CustomerMutationInput = {};

    if (typeof input.full_name !== 'undefined') {
      mutation.full_name = normalizeRequiredText('full_name', input.full_name, 128);
    }

    if (typeof input.phone !== 'undefined') {
      mutation.phone = normalizeNullableText('phone', input.phone, 32) ?? null;
    }

    if (typeof input.email !== 'undefined') {
      mutation.email = normalizeNullableEmail(input.email) ?? null;
    }

    if (typeof input.company_name !== 'undefined') {
      mutation.company_name =
        normalizeNullableText('company_name', input.company_name, 255) ?? null;
    }

    return mutation;
  }

  private notFound(message: string): AppError {
    return new AppError({
      code: ErrorCodes.NOT_FOUND,
      message,
      statusCode: HttpStatus.NOT_FOUND
    });
  }

  private conflict(message: string): AppError {
    return new AppError({
      code: 'CUSTOMER_CONFLICT',
      message,
      statusCode: HttpStatus.CONFLICT
    });
  }
}
