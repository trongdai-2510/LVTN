import { customerIds } from './customerScope';
import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { AppError } from '../../common/errors/app-error';
import {createHash} from 'node:crypto';

import { KnexService } from '../../db/knex.service';
import {
  CONTACT_REQUEST_TABLE,
  CUSTOMER_PROFILE_TABLE,
  QUOTE_ITEM_TABLE,
  QUOTE_REQUEST_TABLE,
  type CustomerInteractionItem,
  type CustomerListFilters,
  type CustomerListItem,
  type CustomerMutationInput,
  type CustomerProfileRecord,
  type CustomerRelatedContact,
  type CustomerRelatedQuote,
  type CustomerSummaryRecord
} from './customer.types';

@Injectable()
export class CustomerRepository {
  constructor(private readonly knexService: KnexService) {}
  private requestOwner: number | null = null;
  private scopedRequests(actor: {roles:string[];logic_user_id:number}) {
    this.requestOwner = actor.roles.includes('super_admin') ? null : actor.logic_user_id;
    return this;
  }

  async withMutation<T>(actorId:string,operation:'create'|'update'|'archive'|'restore'|'permanent_delete',id:string|null,expectedFingerprint:string|undefined,write:(repository:CustomerRepository)=>Promise<{entity_id:string;value:()=>Promise<T>}>):Promise<T>{
    return this.knexService.db.transaction(async trx=>{
      const permission=operation==='permanent_delete'?'customer.archive':`customer.${operation}`;
      const actor=await authorizeEffectiveActor(trx,actorId,['customer.read',permission]);
      if(operation==='permanent_delete'&&!actor.roles.includes('super_admin'))throw new AppError({code:'AUTH_FORBIDDEN',message:'Chỉ Super Admin hiện tại được xóa vĩnh viễn hồ sơ.',statusCode:403});
      // ON DELETE SET NULL updates source rows. Match readers lock a source
      // before its profile, so deletion must follow that same order.
      if(operation==='permanent_delete'&&id)for(const table of [CONTACT_REQUEST_TABLE,QUOTE_REQUEST_TABLE])await trx(table).where({customer_id:id}).orderBy('id').forUpdate().select('id');
      if (id && !actor.roles.includes('super_admin')) {
        // Lock the same parent rows as a transfer of responsibility.
        for (const table of [CONTACT_REQUEST_TABLE, QUOTE_REQUEST_TABLE]) {
          await trx(table).where({customer_id:id}).orderBy('id').forShare().select('id');
        }
      }
      const before=id?await this.writeSource(trx,id,true):null;
      // Recheck after the profile lock in case a request was linked while waiting.
      if (id && !actor.roles.includes('super_admin') && !await customerIds(trx, actor, true).where('cp.id', id).first()) {
        throw new AppError({code:'NOT_FOUND',message:'Không tìm thấy hồ sơ có thể chỉnh sửa.',statusCode:404});
      }
      if(id&&!before)throw new AppError({code:'NOT_FOUND',message:'Không tìm thấy hồ sơ khách hàng.',statusCode:404});
      if(before&&(!expectedFingerprint||expectedFingerprint!==this.writeFingerprint(before)))throw new AppError({code:'CUSTOMER_SOURCE_CHANGED',message:'Hồ sơ đã đổi hoặc thiếu phiên bản xác nhận. Tải dữ liệu mới trước khi lưu; nội dung đang nhập được giữ lại.',statusCode:409});
      const result=await write(new CustomerRepository({db:trx}as unknown as KnexService));
      const after=await trx(CUSTOMER_PROFILE_TABLE).where({id:result.entity_id}).first();
      const action={create:'create',update:'update',archive:'soft_delete',restore:'restore',permanent_delete:'other'}[operation];
      const visible=(value:Record<string,unknown>|null|undefined)=>value?Object.fromEntries(Object.entries(value).filter(([key])=>key!=='customer_write_version')):null;
      const oldValue=visible(before),newValue=visible(after);
      const changed=operation==='create'?['full_name','phone','email','company_name']:operation==='archive'||operation==='restore'?['deleted_at']:operation==='permanent_delete'?['permanent_delete']:['full_name','phone','email','company_name'].filter(key=>oldValue?.[key]!==newValue?.[key]);
      await trx('audit_log').insert({entity_type:'customer_profile',entity_id:result.entity_id,actor_id:actor.id,action,old_value:oldValue?JSON.stringify(oldValue):null,new_value:newValue?JSON.stringify(newValue):null,changed_fields:changed});
      return result.value();
    });
  }

  private writeSource(trx:Knex.Transaction,id:string,update:boolean){
    const query=trx(CUSTOMER_PROFILE_TABLE).where({id}).select('id','full_name','company_name','phone','email','created_at','updated_at','deleted_at',trx.raw("to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US') as customer_write_version"));
    return(update?query.forUpdate():query.forShare()).first();
  }
  private writeFingerprint(source:Record<string,unknown>):string{
    return createHash('sha256').update(JSON.stringify(['id','full_name','phone','email','company_name','deleted_at','customer_write_version'].map(key=>source[key]??null))).digest('hex');
  }

  async listForActor(params: {filters: CustomerListFilters; limit:number; offset:number}, actorId: string) {
    return this.knexService.db.transaction(async trx => {
      const actor = await authorizeEffectiveActor(trx, actorId, ['customer.read']);
      const sources = ['contact','quote'].filter(source => actor.permissions.includes(`${source}.read`));
      if ((params.filters.source_kind === 'contact' || params.filters.source_kind === 'both') && !sources.includes('contact') || (params.filters.source_kind === 'quote' || params.filters.source_kind === 'both') && !sources.includes('quote')) throw new AppError({code:'AUTH_FORBIDDEN',message:'Bạn không có quyền lọc theo nguồn yêu cầu này.',statusCode:403});
      const result = await new CustomerRepository({db:trx} as unknown as KnexService).scopedRequests(actor).list({...params,allowed_sources:sources},actor);
      return { ...result, items: result.items.map(row => ({...row, contact_count:sources.includes('contact')?row.contact_count:null,quote_count:sources.includes('quote')?row.quote_count:null})), source_capabilities: sources };
    });
  }

  async detailForActor(id: string, actorId: string) {
    return this.knexService.db.transaction(async trx => {
      const actor = await authorizeEffectiveActor(trx, actorId, ['customer.read']);
      const repo = new CustomerRepository({db:trx} as unknown as KnexService).scopedRequests(actor);
      if (!await customerIds(trx, actor).where('cp.id', id).first()) return null;
      const editable = actor.roles.includes('super_admin') || !!await customerIds(trx, actor, true).where('cp.id', id).first();
      const source=await this.writeSource(trx,id,false);if(!source)return null;
      const {customer_write_version:_,...customer}=source;
      const sources = ['contact','quote'].filter(source => actor.permissions.includes(`${source}.read`));
      const summary = await repo.findSummaryById(id,sources);
      const contacts = sources.includes('contact') ? await repo.listRelatedContacts(id) : [];
      const quotes = sources.includes('quote') ? await repo.listRelatedQuotes(id) : [];
      const interactions = await repo.listInteractions(id,sources);
      const query = trx('business_event as e').leftJoin('admin_user as a','a.id','e.actor_id').where(builder => {
        if (!sources.length) builder.whereRaw('false');
        for(const source of sources) builder.orWhere(branch => branch.where('e.source_module',source).whereIn('e.source_record_id',trx(`${source}_request`).where({customer_id:id}).modify(q=>{if(repo.requestOwner!==null)q.where('assigned_to',repo.requestOwner);}).select('id')));
      });
      for (const source of sources) if (!actor.permissions.includes(`${source}_interaction.read`)) query.whereNot(branch => branch.where('e.source_module',source).where('e.type','interaction_recorded'));
      const workHistory = await query.select('e.id','e.type','e.source_module','e.source_record_id','e.sequence','e.occurred_at','a.display_name as actor_name').orderBy('e.sequence','desc').limit(100);
      return { customer, customer_edit_fingerprint:editable ? this.writeFingerprint(source) : '', summary: { ...summary, contact_count: sources.includes('contact')?summary?.contact_count??0:null, quote_count:sources.includes('quote')?summary?.quote_count??0:null }, contacts,quotes,interactions,work_history:workHistory,source_capabilities:sources,related_limit:100,related_truncated:{contact:(summary?.contact_count??0)>contacts.length,quote:(summary?.quote_count??0)>quotes.length},history_notice:workHistory.length?null:'Chưa có dữ liệu lịch sử xử lý chi tiết. Các yêu cầu cũ bên dưới chỉ có thời điểm tiếp nhận đã lưu.' };
    });
  }

  private async list(params: {
    filters: CustomerListFilters;
    limit: number;
    offset: number;
    allowed_sources?: readonly string[];
  }, actor: Parameters<typeof customerIds>[1]): Promise<{ items: CustomerListItem[]; total: number }> {
    const customerAlias = 'customer_record';
    const contactSummaryAlias = 'contact_summary';
    const quoteSummaryAlias = 'quote_summary';
    const lastInteractionAtExpression = this.lastInteractionAtExpression(
      contactSummaryAlias,
      quoteSummaryAlias
    );

    const baseQuery = this.applyListFilters(
      this.knexService
        .db({ [customerAlias]: CUSTOMER_PROFILE_TABLE })
        .leftJoin(
          this.contactSummarySubquery(contactSummaryAlias, params.allowed_sources?.includes('contact') ?? false),
          `${contactSummaryAlias}.customer_id`,
          `${customerAlias}.id`
        )
        .leftJoin(
          this.quoteSummarySubquery(quoteSummaryAlias, params.allowed_sources?.includes('quote') ?? false),
          `${quoteSummaryAlias}.customer_id`,
          `${customerAlias}.id`
        ),
      customerAlias,
      contactSummaryAlias,
      quoteSummaryAlias,
      params.filters
    );

    if (!actor.roles.includes('super_admin')) {
      baseQuery.whereIn(customerAlias + '.id', customerIds(this.knexService.db, actor));
    }
    const total = await this.countDistinct(baseQuery, `${customerAlias}.id`);
    const rows = (await baseQuery
      .clone()
      .select(
        `${customerAlias}.id`,
        `${customerAlias}.full_name`,
        `${customerAlias}.phone`,
        `${customerAlias}.email`,
        `${customerAlias}.company_name`,
        `${customerAlias}.created_at`,
        `${customerAlias}.updated_at`,
        `${customerAlias}.deleted_at`,
        this.knexService.db.raw(`to_char(${customerAlias}.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US') as customer_write_version`),
        this.knexService.db.raw(
          `COALESCE(${contactSummaryAlias}.contact_count, 0)::int AS contact_count`
        ),
        this.knexService.db.raw(
          `COALESCE(${quoteSummaryAlias}.quote_count, 0)::int AS quote_count`
        ),
        this.knexService.db.raw(
          `${lastInteractionAtExpression} AS last_interaction_at`
        ),
        this.knexService.db.raw(
          `${this.lastInteractionKindExpression(
            contactSummaryAlias,
            quoteSummaryAlias
          )} AS last_interaction_kind`
        )
      )
      .orderByRaw(
        `CASE WHEN ${customerAlias}.deleted_at IS NULL THEN 0 ELSE 1 END ASC`
      )
      .orderByRaw(
        `COALESCE(${lastInteractionAtExpression}, ${customerAlias}.updated_at) DESC`
      )
      .orderBy(`${customerAlias}.full_name`, 'asc')
      .offset(params.offset)
      .limit(params.limit)) as Record<string, unknown>[];

    if (rows.length && !actor.roles.includes('super_admin')) {
      const editable = await customerIds(this.knexService.db, actor, true)
        .whereIn('cp.id', rows.map(row => String(row.id)));
      const ids = new Set(editable.map(row => row.id));
      for (const row of rows) row.read_only = !ids.has(row.id);
    }
    return {
      items: rows.map((row) => this.mapSummaryRow(row)),
      total
    };
  }

  private async findSummaryById(id: string, allowedSources: readonly string[] = []): Promise<CustomerSummaryRecord | null> {
    const customerAlias = 'customer_record';
    const contactSummaryAlias = 'contact_summary';
    const quoteSummaryAlias = 'quote_summary';

    const row = await this.knexService
      .db({ [customerAlias]: CUSTOMER_PROFILE_TABLE })
      .leftJoin(
        this.contactSummarySubquery(contactSummaryAlias, allowedSources.includes('contact')),
        `${contactSummaryAlias}.customer_id`,
        `${customerAlias}.id`
      )
      .leftJoin(
        this.quoteSummarySubquery(quoteSummaryAlias, allowedSources.includes('quote')),
        `${quoteSummaryAlias}.customer_id`,
        `${customerAlias}.id`
      )
      .where(`${customerAlias}.id`, id)
      .first(
        this.knexService.db.raw(
          `COALESCE(${contactSummaryAlias}.contact_count, 0)::int AS contact_count`
        ),
        this.knexService.db.raw(
          `COALESCE(${quoteSummaryAlias}.quote_count, 0)::int AS quote_count`
        ),
        this.knexService.db.raw(
          `${this.lastInteractionAtExpression(
            contactSummaryAlias,
            quoteSummaryAlias
          )} AS last_interaction_at`
        ),
        this.knexService.db.raw(
          `${this.lastInteractionKindExpression(
            contactSummaryAlias,
            quoteSummaryAlias
          )} AS last_interaction_kind`
        )
      );

    if (!row) {
      return null;
    }

    return {
      contact_count: Number(row.contact_count ?? 0),
      quote_count: Number(row.quote_count ?? 0),
      last_interaction_at: (row.last_interaction_at as Date | string | null) ?? null,
      last_interaction_kind:
        (row.last_interaction_kind as CustomerSummaryRecord['last_interaction_kind']) ??
        null
    };
  }

  private async listRelatedContacts(customerId: string): Promise<CustomerRelatedContact[]> {
    const rows = await this.knexService.db<CustomerRelatedContact>(CONTACT_REQUEST_TABLE)
      .select(
        'id',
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
        'deleted_at'
      )
      .where({ customer_id: customerId })
      .modify(q=>{if(this.requestOwner!==null)q.where('assigned_to',this.requestOwner);})
      .orderBy('created_at', 'desc').limit(100);

    return rows;
  }

  private async listRelatedQuotes(customerId: string): Promise<CustomerRelatedQuote[]> {
    const quoteAlias = 'quote_record';
    const itemCountAlias = 'quote_item_count';
    const rows = await this.knexService
      .db({ [quoteAlias]: QUOTE_REQUEST_TABLE })
      .leftJoin(
        this.quoteItemCountSubquery(itemCountAlias),
        `${itemCountAlias}.quote_request_id`,
        `${quoteAlias}.id`
      )
      .select(
        `${quoteAlias}.id`,
        `${quoteAlias}.full_name`,
        `${quoteAlias}.company_name`,
        `${quoteAlias}.phone`,
        `${quoteAlias}.email`,
        `${quoteAlias}.message`,
        `${quoteAlias}.status`,
        `${quoteAlias}.assigned_to`,
        `${quoteAlias}.created_at`,
        `${quoteAlias}.updated_at`,
        `${quoteAlias}.deleted_at`,
        this.knexService.db.raw(
          `COALESCE(${itemCountAlias}.item_count, 0)::int AS item_count`
        )
      )
      .where(`${quoteAlias}.customer_id`, customerId)
      .modify(q=>{if(this.requestOwner!==null)q.where('quote_record.assigned_to',this.requestOwner);})
      .orderBy(`${quoteAlias}.created_at`, 'desc').limit(100);

    return rows as CustomerRelatedQuote[];
  }

  private async listInteractions(customerId: string, allowedSources: readonly string[] = []): Promise<CustomerInteractionItem[]> {
    const result = await this.knexService.db.raw(
      `
        SELECT *
        FROM (
          SELECT
            'contact'::text AS interaction_type,
            contact.id AS source_id,
            contact.created_at AS occurred_at,
            contact.status,
            contact.deleted_at,
            contact.full_name,
            contact.company_name,
            contact.phone,
            contact.email,
            contact.message AS summary,
            contact.source_page,
            NULL::integer AS item_count
          FROM ${CONTACT_REQUEST_TABLE} AS contact
          WHERE contact.customer_id = ? AND ?::boolean AND (?::int IS NULL OR contact.assigned_to = ?)

          UNION ALL

          SELECT
            'quote'::text AS interaction_type,
            quote.id AS source_id,
            quote.created_at AS occurred_at,
            quote.status,
            quote.deleted_at,
            quote.full_name,
            quote.company_name,
            quote.phone,
            quote.email,
            quote.message AS summary,
            NULL::text AS source_page,
            COALESCE(quote_item_count.item_count, 0)::integer AS item_count
          FROM ${QUOTE_REQUEST_TABLE} AS quote
          LEFT JOIN (
            SELECT
              quote_item.quote_request_id,
              COUNT(*)::integer AS item_count
            FROM ${QUOTE_ITEM_TABLE} AS quote_item
            WHERE quote_item.deleted_at IS NULL
            GROUP BY quote_item.quote_request_id
          ) AS quote_item_count
            ON quote_item_count.quote_request_id = quote.id
          WHERE quote.customer_id = ? AND ?::boolean AND (?::int IS NULL OR quote.assigned_to = ?)
        ) AS customer_interactions
        ORDER BY occurred_at DESC, source_id DESC LIMIT 100
      `,
      [customerId, allowedSources.includes('contact'), this.requestOwner, this.requestOwner, customerId, allowedSources.includes('quote'), this.requestOwner, this.requestOwner]
    );

    return (result.rows ?? []) as CustomerInteractionItem[];
  }

  async create(
    input: Required<Pick<CustomerMutationInput, 'full_name'>> & CustomerMutationInput
  ): Promise<CustomerProfileRecord> {
    const [row] = await this.knexService.db<CustomerProfileRecord>(CUSTOMER_PROFILE_TABLE)
      .insert({
        full_name: input.full_name,
        phone: input.phone ?? null,
        email: input.email ?? null,
        company_name: input.company_name ?? null
      })
      .returning([
        'id',
        'full_name',
        'phone',
        'email',
        'company_name',
        'created_at',
        'updated_at',
        'deleted_at'
      ]);

    return row;
  }

  async update(id: string, input: CustomerMutationInput) {
    const patch: Record<string, unknown> = {};
    for (const field of ['full_name', 'phone', 'email', 'company_name'] as const) {
      if (typeof input[field] !== 'undefined') {
        patch[field] = input[field];
      }
    }

    return this.knexService.db.transaction(async (trx) => {
      const customer = await this.lockCustomer(trx, id);
      if (!customer) return 'not_found' as const;
      if (customer.deleted_at) return 'archived' as const;
      if (Object.keys(patch).length > 0) {
        await trx(CUSTOMER_PROFILE_TABLE).where({ id }).update(patch);
      }
      return 'updated' as const;
    });
  }

  async archive(id: string) {
    return this.knexService.db.transaction(async (trx) => {
      const customer = await this.lockCustomer(trx, id);
      if (!customer) return 'not_found' as const;
      if (customer.deleted_at) return 'archived' as const;
      await trx(CUSTOMER_PROFILE_TABLE).where({ id }).update({ deleted_at: trx.fn.now() });
      return 'updated' as const;
    });
  }

  async restore(id: string) {
    return this.knexService.db.transaction(async (trx) => {
      const customer = await this.lockCustomer(trx, id);
      if (!customer) return 'not_found' as const;
      if (!customer.deleted_at) return 'active' as const;
      await trx(CUSTOMER_PROFILE_TABLE).where({ id }).update({ deleted_at: null });
      return 'updated' as const;
    });
  }

  async permanentlyDeleteWithGuard(id: string) {
    return this.knexService.db.transaction(async (trx) => {
      const customer = await this.lockCustomer(trx, id);
      if (!customer) return { status: 'not_found' as const };
      if (!customer.deleted_at) return { status: 'active' as const };

      const contactRow = await trx(CONTACT_REQUEST_TABLE)
        .where({ customer_id: id })
        .whereNull('deleted_at')
        .count<{ total: string | number }>({ total: 'id' })
        .first();
      const quoteRow = await trx(QUOTE_REQUEST_TABLE)
        .where({ customer_id: id })
        .whereNull('deleted_at')
        .count<{ total: string | number }>({ total: 'id' })
        .first();
      const sources = {
        contacts: Number(contactRow?.total ?? 0),
        quotes: Number(quoteRow?.total ?? 0)
      };
      if (sources.contacts > 0 || sources.quotes > 0) {
        return { status: 'blocked' as const, sources };
      }

      await trx(CUSTOMER_PROFILE_TABLE).where({ id }).delete();
      return { status: 'deleted' as const };
    });
  }

  private async lockCustomer(trx: Knex.Transaction, id: string) {
    return trx<CustomerProfileRecord>(CUSTOMER_PROFILE_TABLE)
      .select('id', 'deleted_at')
      .where({ id })
      .forUpdate()
      .first();
  }

  private contactSummarySubquery(alias: string, allowed = true) {
    return this.knexService
      .db({ contact_source: CONTACT_REQUEST_TABLE })
      .whereNotNull('contact_source.customer_id')
      .whereRaw(allowed ? 'true' : 'false')
      .modify(q=>{if(this.requestOwner!==null)q.where('assigned_to',this.requestOwner);})
      .groupBy('contact_source.customer_id')
      .select('contact_source.customer_id')
      .count({ contact_count: 'contact_source.id' })
      .max({ last_contact_at: 'contact_source.created_at' })
      .as(alias);
  }

  private quoteSummarySubquery(alias: string, allowed = true) {
    return this.knexService
      .db({ quote_source: QUOTE_REQUEST_TABLE })
      .whereNotNull('quote_source.customer_id')
      .whereRaw(allowed ? 'true' : 'false')
      .modify(q=>{if(this.requestOwner!==null)q.where('assigned_to',this.requestOwner);})
      .groupBy('quote_source.customer_id')
      .select('quote_source.customer_id')
      .count({ quote_count: 'quote_source.id' })
      .max({ last_quote_at: 'quote_source.created_at' })
      .as(alias);
  }

  private quoteItemCountSubquery(alias: string) {
    return this.knexService
      .db({ quote_item_source: QUOTE_ITEM_TABLE })
      .whereNull('quote_item_source.deleted_at')
      .groupBy('quote_item_source.quote_request_id')
      .select('quote_item_source.quote_request_id')
      .count({ item_count: 'quote_item_source.id' })
      .as(alias);
  }

  private applyListFilters(
    query: Knex.QueryBuilder,
    customerAlias: string,
    contactSummaryAlias: string,
    quoteSummaryAlias: string,
    filters: CustomerListFilters
  ): Knex.QueryBuilder {
    if (filters.deleted_scope === 'active') {
      query.whereNull(`${customerAlias}.deleted_at`);
    } else if (filters.deleted_scope === 'deleted') {
      query.whereNotNull(`${customerAlias}.deleted_at`);
    }

    if (filters.source_kind === 'contact') {
      query.whereRaw(`COALESCE(${contactSummaryAlias}.contact_count, 0) > 0`);
    } else if (filters.source_kind === 'quote') {
      query.whereRaw(`COALESCE(${quoteSummaryAlias}.quote_count, 0) > 0`);
    } else if (filters.source_kind === 'both') {
      query
        .whereRaw(`COALESCE(${contactSummaryAlias}.contact_count, 0) > 0`)
        .whereRaw(`COALESCE(${quoteSummaryAlias}.quote_count, 0) > 0`);
    }

    if (filters.q) {
      const searchPattern = `%${filters.q}%`;
      query.andWhere((builder) => {
        builder
          .whereRaw('?? ILIKE ?', [`${customerAlias}.full_name`, searchPattern])
          .orWhereRaw('?? ILIKE ?', [`${customerAlias}.phone`, searchPattern])
          .orWhereRaw('?? ILIKE ?', [`${customerAlias}.email`, searchPattern])
          .orWhereRaw('?? ILIKE ?', [`${customerAlias}.company_name`, searchPattern]);
      });
    }

    return query;
  }

  private lastInteractionAtExpression(contactSummaryAlias: string, quoteSummaryAlias: string) {
    return `
      CASE
        WHEN ${contactSummaryAlias}.last_contact_at IS NULL AND ${quoteSummaryAlias}.last_quote_at IS NULL THEN NULL
        ELSE GREATEST(
          COALESCE(${contactSummaryAlias}.last_contact_at, TIMESTAMPTZ 'epoch'),
          COALESCE(${quoteSummaryAlias}.last_quote_at, TIMESTAMPTZ 'epoch')
        )
      END
    `;
  }

  private lastInteractionKindExpression(contactSummaryAlias: string, quoteSummaryAlias: string) {
    return `
      CASE
        WHEN ${contactSummaryAlias}.last_contact_at IS NULL AND ${quoteSummaryAlias}.last_quote_at IS NULL THEN NULL
        WHEN ${quoteSummaryAlias}.last_quote_at IS NULL THEN 'contact'
        WHEN ${contactSummaryAlias}.last_contact_at IS NULL THEN 'quote'
        WHEN ${contactSummaryAlias}.last_contact_at = ${quoteSummaryAlias}.last_quote_at THEN 'both'
        WHEN ${contactSummaryAlias}.last_contact_at > ${quoteSummaryAlias}.last_quote_at THEN 'contact'
        ELSE 'quote'
      END
    `;
  }

  private mapSummaryRow(row: Record<string, unknown>): CustomerListItem {
    return {
      customer_edit_fingerprint:row.read_only ? '' : this.writeFingerprint(row),
      id: String(row.id),
      full_name: String(row.full_name),
      phone: (row.phone as string | null) ?? null,
      email: (row.email as string | null) ?? null,
      company_name: (row.company_name as string | null) ?? null,
      created_at: row.created_at as Date | string,
      updated_at: row.updated_at as Date | string,
      deleted_at: (row.deleted_at as Date | string | null) ?? null,
      contact_count: Number(row.contact_count ?? 0),
      quote_count: Number(row.quote_count ?? 0),
      last_interaction_at:
        (row.last_interaction_at as Date | string | null) ?? null,
      last_interaction_kind:
        (row.last_interaction_kind as CustomerSummaryRecord['last_interaction_kind']) ??
        null
    };
  }

  private async countDistinct(query: Knex.QueryBuilder, column: string): Promise<number> {
    const row = (await query.clone().countDistinct({ total: column }).first()) as
      | { total?: string | number }
      | undefined;
    return Number(row?.total ?? 0);
  }
}
