import { assertEffectiveAccess, lockEffectiveActors } from '../../common/permissions/effective-access';
import { checkFollowupChange, appendRequestEvent, authorizedRequestActor, reserveRequestMutation, type RequestMutationContext } from '../request-work/requestEvents';
import { assertRequestVersion, operationHash, requestKey } from '../request-work/requestWorkPolicy';
import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';

import { LogicUserReferenceRepository } from '../../common/users/logic-user-reference.repository';
import { KnexService } from '../../db/knex.service';
import {
  CONTACT_INTERNAL_NOTE_TABLE,
  CONTACT_REQUEST_TABLE,
  type ContactAssigneeOption,
  type ContactDetailRecord,
  type ContactInternalNote,
  type ContactInternalNoteRecord,
  type ContactListFilters,
  type ContactListItem,
  type ContactRecord,
  type ContactStatus
} from './contact.types';

@Injectable()
export class ContactRepository {
  constructor(
    private readonly knexService: KnexService,
    private readonly logicUsers: LogicUserReferenceRepository
  ) {}

  async list(params: { filters: ContactListFilters; limit: number; offset: number }): Promise<{ items: ContactListItem[]; total: number }> {
    const alias = 'contact_request_record';
    const baseQuery = this.applyListFilters(this.knexService.db({ [alias]: CONTACT_REQUEST_TABLE }), alias, params.filters);
    const total = await this.countDistinct(baseQuery, `${alias}.id`);
    const rows = (await baseQuery
      .clone()
      .leftJoin('request_followup as care', 'care.contact_id', `${alias}.id`)
      .select(
        'care.stage as care_stage', 'care.appointment as care_appointment', 'care.response as care_response', 'care.paid_at as care_paid_at',
        `${alias}.id`,
        `${alias}.customer_id`,
        `${alias}.full_name`,
        `${alias}.phone`,
        `${alias}.email`,
        `${alias}.company_name`,
        `${alias}.source_page`,
        `${alias}.status`,
        `${alias}.assigned_to`,
        `${alias}.created_at`,
        `${alias}.updated_at`,
        `${alias}.version`,
        `${alias}.deleted_at`
      )
      .orderByRaw(`CASE WHEN ${alias}.deleted_at IS NULL THEN 0 ELSE 1 END ASC`)
      .orderBy(`${alias}.created_at`, 'desc')
      .orderBy(`${alias}.id`, 'desc')
      .offset(params.offset)
      .limit(params.limit)) as Array<Omit<ContactRecord, 'message' | 'ip_address' | 'user_agent'>>;

    const labels = await this.logicUsers.labelsByIds(
      rows.map((row) => row.assigned_to)
    );
    return {
      items: rows.map((row) => ({
        ...row,
        assigned_to_label:
          row.assigned_to === null ? null : labels.get(row.assigned_to) ?? null
      })),
      total
    };
  }

  async findById(id: string): Promise<ContactDetailRecord | null> {
    const row = await this.knexService.db<ContactRecord>(CONTACT_REQUEST_TABLE)
      .select(
        'id',
        'customer_id',
        'full_name',
        'phone',
        'email',
        'company_name',
        'message',
        'source_page',
        'status',
        'assigned_to',
        'created_at',
        'updated_at',
      'version',
        'deleted_at',
        'ip_address',
        'user_agent'
      )
      .where({ id })
      .first();

    if (!row) return null;
    const labels = await this.logicUsers.labelsByIds([row.assigned_to]);
    return {
      ...row,
      assigned_to_label:
        row.assigned_to === null ? null : labels.get(row.assigned_to) ?? null
    };
  }

  async updateStatus(id: string, status: ContactStatus, context: RequestMutationContext) {
    return this.knexService.db.transaction(async (trx) => {
      const actor = await authorizedRequestActor(trx, context.actor_id, ['contact.read', 'contact.update_status']);
      const contact = await this.lockContact(trx, id);
      if (!contact || (!actor.roles.includes('super_admin') && contact.assigned_to !== actor.logic_user_id)) return 'not_found' as const;
      if (contact.deleted_at) return 'archived' as const;
      assertRequestVersion(contact.version, context.expected_version);
      if (contact.status === status) return 'updated' as const;
      await checkFollowupChange(trx, 'contact', id, 'status');
      await trx(CONTACT_REQUEST_TABLE).where({ id }).update({ status });
      await appendRequestEvent(trx, 'contact', id, 'status_changed', context.actor_id, { previous_status: contact.status, next_status: status });
      return 'updated' as const;
    });
  }

  async archive(id: string, context: RequestMutationContext) {
    return this.knexService.db.transaction(async (trx) => {
      const actor = await authorizedRequestActor(trx, context.actor_id, ['contact.read', 'contact.archive']);
      const contact = await this.lockContact(trx, id);
      if (!contact || (!actor.roles.includes('super_admin') && contact.assigned_to !== actor.logic_user_id)) return 'not_found' as const;
      if (contact.deleted_at) return 'archived' as const;
      await checkFollowupChange(trx, 'contact', id, 'archive');
      await appendRequestEvent(trx, 'contact', id, 'archived', context.actor_id);
      await trx(CONTACT_REQUEST_TABLE).where({ id }).update({ deleted_at: trx.fn.now() });
      return 'updated' as const;
    });
  }

  async restore(id: string, context: RequestMutationContext) {
    return this.knexService.db.transaction(async (trx) => {
      const actor = await authorizedRequestActor(trx, context.actor_id, ['contact.read', 'contact.restore']);
      const contact = await this.lockContact(trx, id);
      if (!contact || (!actor.roles.includes('super_admin') && contact.assigned_to !== actor.logic_user_id)) return 'not_found' as const;
      if (!contact.deleted_at) return 'active' as const;
      await appendRequestEvent(trx, 'contact', id, 'restored', context.actor_id);
      await trx(CONTACT_REQUEST_TABLE).where({ id }).update({ deleted_at: null });
      return 'updated' as const;
    });
  }

  async permanentlyDelete(id: string, context: RequestMutationContext) {
    return this.knexService.db.transaction(async (trx) => {
      const actor = await authorizedRequestActor(trx, context.actor_id, ['contact.read', 'contact.archive']);
      const contact = await this.lockContact(trx, id);
      if (!contact || (!actor.roles.includes('super_admin') && contact.assigned_to !== actor.logic_user_id)) return 'not_found' as const;
      if (!contact.deleted_at) return 'active' as const;
      await checkFollowupChange(trx, 'contact', id, 'archive');
      await appendRequestEvent(trx, 'contact', id, 'permanently_deleted', context.actor_id);
      await trx(CONTACT_REQUEST_TABLE).where({ id }).delete();
      return 'deleted' as const;
    });
  }

  async updateAssignee(id: string, assignedTo: number | null, context: RequestMutationContext) {
    return this.knexService.db.transaction(async (trx) => {
      const candidate = assignedTo === null ? null : await trx('admin_user').where({ logic_user_id: assignedTo }).first('id');
      const accounts = await lockEffectiveActors(trx, [context.actor_id, ...(candidate ? [candidate.id] : [])]);
      const actor = assertEffectiveAccess(accounts.get(context.actor_id), ['contact.read', 'contact.assign']);
      const contact = await this.lockContact(trx, id);
      if (!contact || (!actor.roles.includes('super_admin') && (contact.assigned_to !== null || assignedTo !== actor.logic_user_id))) return 'not_found' as const;
      if (contact.deleted_at) return 'archived' as const;
      assertRequestVersion(contact.version, context.expected_version);
      if (assignedTo !== null) {
        const assignee = candidate ? accounts.get(candidate.id) : undefined;
        if (!assignee) return 'assignee_not_found' as const;
        if (!(await this.logicUsers.canProcessRequests(
          assignedTo, 'contact.read', 'contact.update_status', trx
        ))) return 'assignee_not_eligible' as const;
        if (assignee.roles.length !== 1) return 'assignee_not_eligible' as const;
      }
      if (contact.assigned_to === assignedTo) return 'updated' as const;
      await checkFollowupChange(trx, 'contact', id, 'assign');
      await trx(CONTACT_REQUEST_TABLE).where({ id }).update({ assigned_to: assignedTo });
      await appendRequestEvent(trx, 'contact', id, 'assignee_changed', context.actor_id, { previous_assignee: contact.assigned_to, next_assignee: assignedTo });
      return 'updated' as const;
    });
  }

  async createInternalNote(contactId: string, noteText: string, addedBy: number | null, context: RequestMutationContext) {
    return this.knexService.db.transaction(async (trx) => {
      const actor = await authorizedRequestActor(trx, context.actor_id, ['contact.read', 'contact_note.create']);
      const contact = await this.lockContact(trx, contactId);
      if (!contact || (!actor.roles.includes('super_admin') && contact.assigned_to !== actor.logic_user_id)) return { status: 'not_found' as const };
      if (contact.deleted_at) return { status: 'archived' as const };
      const key = requestKey(context.request_key);
      const reserved = await reserveRequestMutation(trx, context.actor_id, key, operationHash('contact', contactId, 'internal_note_added', { note_text: noteText }), 'internal_note_added');
      if (reserved.replayed) return { status: 'created' as const };
      const [row] = await trx<ContactInternalNoteRecord>(CONTACT_INTERNAL_NOTE_TABLE)
        .insert({
          id: reserved.id,
          contact_id: contactId,
          note_text: noteText,
          added_by: addedBy
        })
        .returning('*');
      await trx(CONTACT_REQUEST_TABLE).where({ id: contactId }).update({ updated_at: trx.fn.now() });
      await appendRequestEvent(trx, 'contact', contactId, 'internal_note_added', context.actor_id, { note_id: reserved.id });
      return { status: 'created' as const, row };
    });
  }

  async listInternalNotes(contactId: string): Promise<ContactInternalNote[]> {
    const rows = (await this.knexService.db<ContactInternalNoteRecord>(CONTACT_INTERNAL_NOTE_TABLE)
      .where({ contact_id: contactId })
      .whereNull('deleted_at')
      .select('id', 'contact_id', 'note_text', 'added_by', 'created_at', 'updated_at', 'deleted_at')
      .orderBy('created_at', 'asc')) as ContactInternalNoteRecord[];

    const labels = await this.logicUsers.labelsByIds(
      rows.map((row) => row.added_by)
    );
    return rows.map((row) => ({
      ...row,
      added_by_label:
        row.added_by === null ? null : labels.get(row.added_by) ?? null
    }));
  }

  async listAssigneeOptions(): Promise<ContactAssigneeOption[]> {
    return this.logicUsers.listAssignableUsers('contact.read', 'contact.update_status');
  }

  async listAssigneeFilterOptions(): Promise<ContactAssigneeOption[]> {
    return this.logicUsers.listActiveUsers();
  }

  private async lockContact(trx: Knex.Transaction, id: string) {
    return trx<ContactRecord>(CONTACT_REQUEST_TABLE)
      .select('id', 'deleted_at', 'version', 'status', 'assigned_to')
      .where({ id })
      .forUpdate()
      .first();
  }

  private applyListFilters(query: Knex.QueryBuilder, alias: string, filters: ContactListFilters): Knex.QueryBuilder {
    if (filters.deleted_scope === 'active') query.whereNull(`${alias}.deleted_at`);
    else if (filters.deleted_scope === 'deleted') query.whereNotNull(`${alias}.deleted_at`);
    if (filters.customer_id) query.where(`${alias}.customer_id`, filters.customer_id);
    if (filters.status !== 'all') query.where(`${alias}.status`, filters.status);
    if (filters.assigned_to !== null) query.where(`${alias}.assigned_to`, filters.assigned_to);
    if (filters.created_from) query.where(`${alias}.created_at`, '>=', filters.created_from);
    if (filters.created_to) query.where(`${alias}.created_at`, '<=', filters.created_to);
    if (filters.q) {
      const searchPattern = `%${filters.q}%`;
      query.andWhere((builder) => {
        builder
          .whereRaw('?? ILIKE ?', [`${alias}.full_name`, searchPattern])
          .orWhereRaw('?? ILIKE ?', [`${alias}.phone`, searchPattern])
          .orWhereRaw('?? ILIKE ?', [`${alias}.email`, searchPattern])
          .orWhereRaw('?? ILIKE ?', [`${alias}.company_name`, searchPattern])
          .orWhereRaw('?? ILIKE ?', [`${alias}.message`, searchPattern])
          .orWhereRaw('?? ILIKE ?', [`${alias}.source_page`, searchPattern]);
      });
    }
    return query;
  }

  private async countDistinct(query: Knex.QueryBuilder, column: string): Promise<number> {
    const row = (await query.clone().countDistinct({ total: column }).first()) as { total?: string | number } | undefined;
    return Number(row?.total ?? 0);
  }
}
