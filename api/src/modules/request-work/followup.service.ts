import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
const sharp: typeof import('sharp').default = require('sharp');
import { KnexService } from '../../db/knex.service';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { appendRequestEvent } from './requestEvents';
import { preventDuplicatePublicSubmission } from '../public/publicSubmission';
import { resolveCustomerIdentity, recordCustomerMatchReview } from '../customer/customerIdentity';
import { requestError, type RequestSource } from './requestWorkPolicy';
import { publicPriceAmountAtRequest } from '../public/publicQuotePrice';
import { field, integer, invalid, pricedLines } from './followupPolicy';

const unavailable = () => requestError('FOLLOWUP_NOT_FOUND', 'Hồ sơ không khả dụng.', 404);
const conflict = () =>
  requestError('FOLLOWUP_CONFLICT', 'Hồ sơ vừa thay đổi. Tải lại trước khi tiếp tục.', 409);
const validCustomerId = (id: unknown): id is string =>
  typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
// Keep the original 64-character invitations valid until their normal expiry.
const issueLinkToken = () => randomBytes(16).toString('base64url');
const isLinkToken = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[A-Za-z0-9_-]{22}|[a-f0-9]{64})$/.test(value);
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class FollowupService {
  constructor(private readonly connection: KnexService) {}

  private async access(
    trx: import('knex').Knex.Transaction,
    source: RequestSource,
    id: string,
    user: string,
    write: boolean,
  ) {
    if (!['contact', 'quote'].includes(source)) throw unavailable();
    const actor = await authorizeEffectiveActor(trx, user, [
      source + '.read',
      ...(write ? [source + '.update_status'] : []),
    ]);
    const manager = actor.roles.includes('super_admin');
    const query = trx(source + '_request')
      .where({ id })
      .select('id', 'assigned_to', 'deleted_at', 'status');
    const parent = await (write ? query.forUpdate() : query.forShare()).first();
    if (!parent || (!manager && parent.assigned_to !== actor.logic_user_id)) throw unavailable();
    if (write && (parent.deleted_at || ['spam', 'invalid'].includes(parent.status))) throw conflict();
    return { parent, actor, manager };
  }

  async materials(source: RequestSource, id: string, user: string, query: string) {
    const term = field(query, 'Nhập tên hoặc mã model.', 100);
    return this.connection.db.transaction(async (trx) => {
      await this.access(trx, source, id, user, true);
      const phrase = term.replace(/[\\%_]/g, '\\$&');
      const items = await trx('product_variant as v')
        .join('product_group as g', 'v.product_group_id', 'g.id')
        .whereNull('v.deleted_at')
        .whereNull('g.deleted_at')
        .where({
          'v.status': 'active',
          'g.status': 'active',
          'v.publish_status': 'published',
          'g.publish_status': 'published',
          'v.review_status': 'approved',
          'g.review_status': 'approved',
        })
        .where((q) =>
          q.whereILike('v.model_code', '%' + phrase + '%').orWhereILike('g.name', '%' + phrase + '%'),
        )
        .whereNotNull('v.model_code')
        .orderByRaw(
          'case when lower(v.model_code)=lower(?) then 0 when v.model_code ilike ? then 1 else 2 end',
          [term, phrase + '%'],
        )
        .orderBy('v.model_code')
        .orderBy('v.id')
        .limit(8)
        .select('v.id', 'v.model_code as model', 'g.name', 'v.public_price_mode', 'v.public_price_amount');
      return {
        items: items.map((v) => ({
          id: v.id,
          model: v.model,
          name: v.name,
          reference: publicPriceAmountAtRequest(v),
        })),
      };
    });
  }

  async read(source: RequestSource, id: string, user: string) {
    return this.connection.db.transaction(async (trx) => {
      const { manager, parent, actor } = await this.access(trx, source, id, user, false);
      const row = await trx('request_followup')
        .where(source + '_id', id)
        .first(
          'id',
          'version',
          'stage',
          'appointment',
          'next_step',
          'service_kind',
          'serviced_at',
          'amount',
          'order_ref',
          'rate_bp',
          'commission',
          'score',
          'callback',
          'feedback',
          'expires_at',
          'beneficiary',
          'paid_at',
          'receipt',
          'response',
          'response_note',
          'share_until',
        );
      const entries = row
        ? await trx('request_followup_entry as e')
            .leftJoin('admin_user as u', 'u.id', 'e.actor_id')
            .where('e.followup_id', row.id)
            .orderBy('e.id', 'desc')
            .limit(100)
            .select('e.id', 'action', 'details', 'e.created_at', 'u.display_name as actor')
        : [];
      const owner = row?.beneficiary
        ? await trx('admin_user').where({ logic_user_id: row.beneficiary }).first('display_name')
        : null;
      const lastQuote =
        row?.stage === 'quoted'
          ? await trx('request_followup_entry')
              .where({ followup_id: row.id, action: 'quote' })
              .orderBy('id', 'desc')
              .first('id', 'details')
          : null;
      return {
        beneficiary_name: owner?.display_name,
        quote_number: lastQuote?.id,
        latest_lines: lastQuote?.details.lines,
        can_submit: actor.logic_user_id === row?.beneficiary,
        ...(row ?? { version: 0, stage: 'open' }),
        manager,
        assigned: parent.assigned_to !== null,
        entries,
      };
    });
  }

  async queue(
    user: string,
    offset: number,
    filter = 'active',
    staff = '',
    summary = false,
    customerId?: string,
    search = '',
  ) {
    const filters: Record<string, string> = {
      active: "q.stage not in ('won','lost','resolved')",
      assigned: "q.stage='assigned'",
      unassigned: "q.staff is null and q.stage not in ('won','lost','resolved')",
      scheduled: 'q.appointment > now()',
      due: 'q.appointment <= now()',
      callback: "q.stage='callback'",
      aftercare: "q.service_kind is not null or (q.stage='won' and q.serviced_at is null)",
      serviced: "q.stage='won' and q.serviced_at is not null",
      quoted: "q.stage='quoted'",
      review: "q.stage='review'",
      ordered: "q.stage='ordered'",
      pending: "q.stage in ('won','aftercare') and q.commission>0 and q.paid_at is null",
      paid: 'q.paid_at is not null',
      closed: "q.stage in ('won','lost','resolved')",
    };
    if (
      typeof search !== 'string' ||
      search.length > 120 ||
      typeof filter !== 'string' ||
      !Object.keys(filters).includes(filter) ||
      typeof staff !== 'string' ||
      (staff && !/^\d{1,9}$/.test(staff))
    )
      invalid('Bộ lọc chưa hợp lệ.');
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) invalid('Trang chưa hợp lệ.');
    return this.connection.db.transaction(async (trx) => {
      const actor = await authorizeEffectiveActor(trx, user, []);
      const manager = actor.roles.includes('super_admin');
      if (
        customerId !== undefined &&
        (!validCustomerId(customerId) || !actor.permissions.includes('customer.read'))
      )
        throw unavailable();
      const queries = ['contact', 'quote']
        .filter((source) => actor.permissions.includes(source + '.read'))
        .map((source) => {
          const query = trx(source + '_request as p')
            .leftJoin('request_followup as f', 'p.id', 'f.' + source + '_id')
            .whereNull('p.deleted_at')
            .whereNotIn('p.status', ['spam', 'invalid'])
            .where((scope) => scope.whereNotNull('f.id').orWhereIn('p.status', ['new', 'in_progress']))
            .select(
              'p.id',
              'p.full_name',
              'p.created_at',
              'p.phone',
              trx.raw('left(p.message,120) as subject'),
              source === 'contact'
                ? trx.raw(
                    "case when p.source_page in ('Hotline','Zalo','Trực tiếp','Email') then p.source_page else 'Website' end as channel",
                  )
                : trx.raw("'Website'::text as channel"),
              trx.raw(
                "coalesce(f.stage, case when p.assigned_to is null then 'unassigned' else 'assigned' end) as stage",
              ),
              'f.appointment',
              'f.service_kind',
              'f.serviced_at',
              'f.next_step',
              'f.commission',
              'f.score',
              'f.response',
              'f.paid_at',
              'f.order_ref',
              'f.amount',
              trx.raw('?::text as source', [source]),
              trx.raw('coalesce(f.beneficiary,p.assigned_to) as staff'),
            );
          if (search.trim())
            query.whereRaw(
              "position(lower(?) in lower(concat_ws(' ',p.full_name,p.phone,f.order_ref,f.service_kind,f.next_step))) > 0",
              [search.trim()],
            );
          if (customerId) query.where('p.customer_id', customerId);
          if (!manager) query.where('p.assigned_to', actor.logic_user_id ?? -1);
          return query;
        });
      if (!queries.length) return { items: [], results: [], more: false };
      const base = () =>
        trx
          .from(trx.queryBuilder().unionAll(queries, true).as('q'))
          .leftJoin('admin_user as a', 'a.logic_user_id', 'q.staff');
      const scoped = () => (staff ? base().where('q.staff', Number(staff)) : base());
      const counts = await scoped().first(
        ...Object.entries(filters).map(([key, sql]) =>
          trx.raw('count(*) filter(where ' + sql + ')::int as ??', [key]),
        ),
      );
      if (summary) {
        const sales = actor.roles.includes('sales_admin');
        const unread = sales
          ? await trx('care_staff_review as r')
              .where('staff_id', user)
              .whereNull('acknowledged_at')
              .whereNotExists(
                trx('care_staff_review as latest')
                  .select('id')
                  .whereRaw(
                    'latest.staff_id=r.staff_id and latest.month=r.month and latest.revision>r.revision',
                  ),
              )
              .orderBy('r.month', 'desc')
              .first(trx.raw("to_char(r.month,'YYYY-MM') as month"))
          : null;
        return { manager, counts, sales, unread_month: unread?.month };
      }
      const items = await scoped()
        .select('q.*', 'a.display_name')
        .whereRaw('(' + filters[filter] + ')')
        .orderByRaw(
          "case when q.stage='callback' then 0 when q.appointment<=now() then 1 when q.stage='review' then 2 when q.response is not null then 3 when q.stage='assigned' then 4 else 5 end, q.appointment asc nulls last, q.paid_at desc nulls last, q.created_at desc, q.id",
        )
        .offset(offset)
        .limit(11);
      if (customerId)
        return { manager, counts, items: items.slice(0, 10), results: [], more: items.length > 10 };
      const results = await base()
        .whereNotNull('q.staff')
        .groupBy('q.staff', 'a.display_name')
        .orderBy('a.display_name')
        .select(
          'a.display_name',
          'q.staff',
          trx.raw(
            "count(*) filter(where commission is not null) as won, count(*) filter(where stage='lost') as lost, sum(commission) as commission, sum(commission) filter(where paid_at is not null) as paid, sum(commission) filter(where paid_at is null) as pending, count(*) filter(where stage='resolved') as resolved, round(avg(score),1) as score, count(score) as ratings",
          ),
        );
      return { manager, counts, items: items.slice(0, 10), results, more: items.length > 10 };
    });
  }

  async intake(user: string, input: Record<string, unknown>) {
    return this.connection.db.transaction(async (trx) => {
      const actor = await authorizeEffectiveActor(trx, user, ['contact.read', 'contact.assign']);
      const selfAssign = !actor.roles.includes('super_admin');
      if (selfAssign && !actor.permissions.includes('contact.update_status')) throw unavailable();
      const channel = field(input.channel, 'Chọn kênh tiếp nhận.', 20);
      if (!['Hotline', 'Zalo', 'Trực tiếp', 'Email'].includes(channel))
        invalid('Kênh tiếp nhận chưa hợp lệ.');
      let profile;
      if (input.customer_id !== undefined) {
        if (!actor.permissions.includes('customer.read') || !validCustomerId(input.customer_id))
          throw unavailable();
        profile = await trx('customer_profile')
          .where({ id: input.customer_id })
          .whereNull('deleted_at')
          .forShare()
          .first('id', 'full_name', 'phone', 'email', 'company_name');
        if (!profile) throw unavailable();
      }
      const phone = field(profile?.phone || input.phone, 'Nhập số điện thoại.', 20);
      if (!/^\+?[\d ()-]{7,20}$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, '')))
        invalid('Kiểm tra số điện thoại.');
      const email = profile
        ? profile.email
        : input.email
          ? field(input.email, 'Kiểm tra email.', 150).toLowerCase()
          : null;
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('Kiểm tra email.');
      const identity = {
        full_name: profile ? profile.full_name : field(input.name, 'Nhập tên khách.', 150),
        phone,
        email,
        company_name: profile
          ? profile.company_name
          : input.company
            ? field(input.company, 'Kiểm tra tên công ty.', 150)
            : null,
      };
      const fields = { ...identity, message: field(input.message, 'Nhập nhu cầu.'), source_page: channel };
      await preventDuplicatePublicSubmission(trx, 'contact_request', fields);
      const customer = profile
        ? { customer_id: profile.id, review: null }
        : await resolveCustomerIdentity(trx, identity);
      const [row] = await trx('contact_request')
        .insert({
          ...fields,
          status: 'new',
          assigned_to: selfAssign ? actor.logic_user_id : null,
          customer_id: customer.customer_id,
        })
        .returning('id');
      await appendRequestEvent(trx, 'contact', row.id, 'created', user, { channel });
      if (selfAssign)
        await appendRequestEvent(trx, 'contact', row.id, 'assignee_changed', user, {
          previous_assignee: null,
          next_assignee: actor.logic_user_id,
        });
      await recordCustomerMatchReview(trx, 'contact', row.id, customer);
      return row;
    });
  }

  async proof(source: RequestSource, id: string, user: string, entry: string) {
    if (!/^\d{1,18}$/.test(entry)) throw unavailable();
    return this.connection.db.transaction(async (trx) => {
      await this.access(trx, source, id, user, false);
      const data = await trx('request_followup_proof as p')
        .join('request_followup_entry as e', 'e.id', 'p.entry_id')
        .join('request_followup as f', 'f.id', 'e.followup_id')
        .where('f.' + source + '_id', id)
        .where('e.id', entry)
        .first('p.image');
      if (!data) throw unavailable();
      return { image: 'data:image/jpeg;base64,' + data.image.toString('base64') };
    });
  }

  async change(
    source: RequestSource,
    id: string,
    user: string,
    input: Record<string, unknown>,
    upload?: Buffer,
  ) {
    return this.connection.db
      .transaction(async (trx) => {
        const { manager, parent, actor } = await this.access(trx, source, id, user, true);
        await trx('request_followup')
          .insert({ [source + '_id']: id })
          .onConflict(source + '_id')
          .ignore();
        const row = await trx('request_followup')
          .where(source + '_id', id)
          .forUpdate()
          .first();
        if (
          !(
            typeof input.version === 'number' ||
            (typeof input.version === 'string' && /^\d+$/.test(input.version))
          ) ||
          Number(input.version) !== row.version
        )
          throw conflict();
        if (parent.status === 'done' && row.version === 0) throw conflict();
        const action = field(input.action, 'Chọn thao tác.', 30);
        const update: Record<string, unknown> = { version: row.version + 1 };
        const details: Record<string, unknown> = {};
        let token: string | undefined;
        let image: Buffer | undefined;
        const allow = (...stages: string[]) => {
          if (!stages.includes(row.stage)) throw conflict();
        };
        switch (action) {
          case 'consult': {
            allow('open');
            if (source !== 'contact' || row.appointment) throw conflict();
            const kind = field(input.kind, 'Chọn kênh liên hệ.', 30);
            if (!['Điện thoại', 'Zalo', 'Email', 'Trực tiếp'].includes(kind))
              invalid('Kênh liên hệ không hợp lệ.');
            details.kind = kind;
            details.note = field(input.note, 'Ghi nhu cầu đã xác nhận với khách.');
            update.stage = 'consulting';
            break;
          }
          case 'finish_aftercare': {
            allow('aftercare', 'callback');
            if (!row.service_kind || !row.appointment) throw conflict();
            if (['Bảo hành', 'Đổi trả'].includes(row.service_kind) && !upload?.length)
              invalid('Cần ảnh xác nhận xử lý sau bán.');
            details.kind = row.service_kind;
            details.previous = row.appointment;
            details.note = field(input.note, 'Ghi kết quả xử lý sau bán.');
            update.serviced_at = trx.fn.now();
            update.service_kind = null;
            update.stage = 'won';
            break;
          }
          case 'complete_schedule':
          case 'cancel_schedule': {
            allow('open', 'consulting', 'quoted', 'callback');
            if (!row.appointment || row.service_kind) throw conflict();
            if (action === 'complete_schedule' && row.stage === 'open' && source === 'contact')
              update.stage = 'consulting';
            details.previous = row.appointment;
            details.note = field(
              input.note,
              action === 'cancel_schedule' ? 'Nhập lý do hủy hẹn.' : 'Nhập kết quả cuộc hẹn.',
            );
            update.appointment = update.next_step = null;
            break;
          }
          case 'start_aftercare':
          case 'schedule':
          case 'reschedule': {
            if (action === 'start_aftercare') {
              allow('won');
              if (!row.order_ref || !row.beneficiary || row.service_kind || row.appointment) throw conflict();
              const kind = field(input.kind, 'Chọn loại hỗ trợ.', 50);
              if (!['Hỏi thăm sau giao', 'Hỗ trợ kỹ thuật', 'Bảo hành', 'Đổi trả'].includes(kind))
                invalid('Loại hỗ trợ chưa hợp lệ.');
              update.stage = 'aftercare';
              update.service_kind = details.kind = kind;
            } else if (action === 'reschedule')
              allow('open', 'consulting', 'quoted', 'callback', 'aftercare');
            else allow('open', 'consulting', 'quoted', 'callback');
            if (action === 'schedule' && row.appointment)
              throw requestError(
                'APPOINTMENT_EXISTS',
                'Phiếu đã có lịch hẹn. Chọn Đổi lịch để điều chỉnh.',
                409,
              );
            if (action === 'reschedule' && !row.appointment) throw conflict();
            const due = Date.parse(field(input.appointment, 'Chọn ngày hẹn.', 50));
            if (!Number.isFinite(due) || due <= Date.now()) invalid('Chọn lịch hẹn trong tương lai.');
            if (row.appointment) {
              if (due === new Date(row.appointment).getTime()) invalid('Chọn giờ hẹn khác lịch hiện tại.');
              details.previous = row.appointment;
            }
            update.appointment = details.appointment = new Date(due).toISOString();
            update.next_step = details.note = field(input.note, 'Nhập công việc cần thực hiện.');
            break;
          }
          case 'share_quote': {
            allow('quoted');
            if (row.response) throw conflict();
            if (parent.assigned_to == null) invalid('Phân công trước khi gửi báo giá.');
            token = issueLinkToken();
            update.share_hash = hash(token);
            update.share_until = new Date(Date.now() + 7 * 86400000);
            break;
          }
          case 'payout': {
            allow('won', 'aftercare');
            if (!manager || actor.logic_user_id === row.beneficiary)
              throw requestError('FOLLOWUP_FORBIDDEN', 'Chỉ quản lý độc lập được xác nhận chi.', 403);
            if (row.paid_at || !(Number(row.commission) > 0)) throw conflict();
            update.receipt = details.receipt = field(
              input.reference,
              'Nhập mã phiếu chi.',
              100,
            ).toUpperCase();
            update.paid_at = trx.fn.now();
            update.paid_by = user;
            details.commission = row.commission;
            break;
          }
          case 'quote': {
            allow('open', 'consulting', 'quoted');
            if (source === 'contact' && row.stage === 'open')
              throw requestError(
                'CONTACT_NOT_CONFIRMED',
                'Ghi nhận tư vấn hoặc hoàn tất cuộc hẹn trước khi báo giá.',
                409,
              );
            const quote = pricedLines(input.lines);
            // Only the server supplies reference prices. Keep the customer's original
            // snapshot even if the catalog has since changed or hidden that price.
            const models = quote.lines.map((l) => l.name.toLowerCase());
            const requested =
              source === 'quote'
                ? await trx('quote_item as q')
                    .join('product_variant as v', 'v.id', 'q.product_variant_id')
                    .where('q.quote_request_id', id)
                    .whereNull('q.deleted_at')
                    .select('v.id', 'v.model_code', 'q.public_price_amount_at_request')
                : [];
            const catalog = await trx('product_variant as v')
              .join('product_group as g', 'g.id', 'v.product_group_id')
              .whereNull('v.deleted_at')
              .whereNull('g.deleted_at')
              .where({
                'v.status': 'active',
                'g.status': 'active',
                'v.publish_status': 'published',
                'g.publish_status': 'published',
                'v.review_status': 'approved',
                'g.review_status': 'approved',
              })
              .whereRaw('lower(v.model_code) = any(?::text[])', [models])
              .select('v.id', 'v.model_code', 'v.public_price_mode', 'v.public_price_amount');
            const lines = quote.lines.map((line, i) => {
              const raw = (input.lines as Record<string, unknown>[])[i];
              const matches = (v: { id: string; model_code: string | null }) =>
                v.model_code?.toLowerCase() === models[i] && (!raw.variant_id || v.id === raw.variant_id);
              const original = requested.find(matches);
              const product = catalog.find(matches);
              if (raw.variant_id && !original && !product)
                invalid('Mã vật tư đã thay đổi. Chọn lại từ danh mục.');
              const reference = original
                ? original.public_price_amount_at_request
                : publicPriceAmountAtRequest(product);
              if (raw.reference !== undefined && raw.reference !== reference)
                invalid('Giá tham khảo đã đổi. Chọn lại mã ' + line.name + ' để kiểm tra.');
              const reason =
                reference && reference !== line.price
                  ? field(raw.reason, 'Nêu lý do điều chỉnh đơn giá ' + line.name + '.', 300)
                  : undefined;
              return {
                ...line,
                variant_id: original?.id ?? product?.id,
                reference,
                origin: original ? 'request' : product ? 'catalog' : 'manual',
                reason,
              };
            });
            Object.assign(details, { lines, total: quote.total });
            update.stage = 'quoted';
            update.response = null;
            update.response_note = null;
            break;
          }
          case 'order': {
            allow('quoted');
            if (row.response && row.response !== 'accept')
              invalid('Khách chưa đồng ý. Hãy lập bản báo giá mới.');
            if (manager && parent.assigned_to === actor.logic_user_id)
              invalid('Hãy giao đơn cho nhân viên bán hàng để có người duyệt độc lập.');
            if (parent.assigned_to === null) invalid('Phân công người phụ trách trước khi chốt đơn.');
            const last = await trx('request_followup_entry')
              .where({ followup_id: row.id, action: 'quote' })
              .orderBy('id', 'desc')
              .first('details');
            const original = pricedLines(last.details.lines).lines;
            let quantities = input.quantities;
            if (row.response !== 'accept') {
              if (!upload?.length) invalid('Cần ảnh đặt hàng khi khách chưa xác nhận qua liên kết.');
              const kind = field(input.kind, 'Chọn kênh khách xác nhận.', 30);
              if (!['Zalo', 'Email', 'Phiếu đặt hàng'].includes(kind)) invalid('Kênh xác nhận không hợp lệ.');
              details.kind = kind;
              if (typeof quantities === 'string') {
                try {
                  quantities = JSON.parse(quantities);
                } catch {
                  invalid('Kiểm tra số lượng từng dòng.');
                }
              }
            } else details.kind = 'Liên kết báo giá';
            if (!Array.isArray(quantities) || quantities.length !== original.length)
              invalid('Kiểm tra số lượng từng dòng.');
            const selected = quantities;
            const lines = original.map((line, i) => ({
              ...last.details.lines[i],
              ...line,
              quantity: integer(selected[i], 0, line.quantity),
            }));
            const amount = lines.reduce((sum, line) => sum + line.quantity * line.price, 0);
            if (!amount) invalid('Chọn ít nhất một vật tư khách mua.');
            details.lines = lines;
            update.amount = details.total = amount;
            update.beneficiary = parent.assigned_to;
            update.order_ref = details.order_ref = field(
              input.reference,
              'Nhập mã đơn thực tế.',
              100,
            ).toUpperCase();
            update.stage = 'ordered';
            break;
          }
          case 'submit': {
            allow('ordered');
            if (actor.logic_user_id !== row.beneficiary)
              throw requestError('FOLLOWUP_FORBIDDEN', 'Nhân viên phụ trách đơn cần nộp minh chứng.', 403);
            if (!upload?.length) invalid('Chọn ảnh minh chứng giao hàng và thu tiền.');
            details.note = field(input.note, 'Nhập mã chứng từ hoặc nội dung đối chiếu.');
            update.stage = 'review';
            break;
          }
          case 'approve':
          case 'revise': {
            allow('review');
            if (!manager || actor.logic_user_id === row.beneficiary)
              throw requestError('FOLLOWUP_FORBIDDEN', 'Cần người quản lý độc lập xác nhận.', 403);
            const submitted = await trx('request_followup_entry')
              .where({ followup_id: row.id, action: 'submit' })
              .orderBy('id', 'desc')
              .first('actor_id', 'id');
            if (!submitted) throw conflict();
            if (submitted.actor_id === user) invalid('Người nộp và người duyệt phải khác nhau.');
            if (action === 'revise') {
              update.stage = 'ordered';
              details.note = field(input.note, 'Nhập lý do cần bổ sung.');
            } else {
              if (input.confirmed !== true) invalid('Xác nhận đã đối chiếu chứng từ với giá trị đơn hàng.');
              if (!(await trx('request_followup_proof').where('entry_id', submitted.id).first('entry_id')))
                invalid('Không tìm thấy ảnh minh chứng của lần nộp mới nhất.');
              details.proof_entry = submitted.id;
              details.amount = row.amount;
              details.beneficiary = row.beneficiary;
              details.order_ref = row.order_ref;
              const bp = integer(input.rate_bp, 0, 10000);
              update.rate_bp = details.rate_bp = bp;
              update.commission = details.commission = Number(
                (BigInt(row.amount) * BigInt(bp) + 5000n) / 10000n,
              );
              update.stage = 'won';
            }
            break;
          }
          case 'lost':
          case 'resolved': {
            if (action === 'resolved') {
              allow('consulting');
              if (source !== 'contact') throw conflict();
            } else allow('open', 'consulting', 'quoted', 'ordered');
            if (row.appointment) invalid('Ghi kết quả hoặc hủy lịch trước khi đóng phiếu.');
            update.beneficiary = row.beneficiary ?? parent.assigned_to ?? actor.logic_user_id;
            details.note = field(input.note, 'Ghi rõ kết quả xử lý.');
            if (!upload?.length && !(action === 'lost' && row.response === 'decline'))
              invalid('Đính kèm ảnh xác nhận kết quả.');
            if (row.response === 'decline') details.response = 'decline';
            update.stage = action;
            break;
          }
          case 'invite': {
            allow('won', 'resolved', 'aftercare');
            if (row.rated_at) throw conflict();
            token = issueLinkToken();
            update.token_hash = hash(token);
            update.expires_at = new Date(Date.now() + 7 * 86400000);
            break;
          }
          case 'close_callback': {
            allow('callback');
            if (row.service_kind) throw conflict();
            details.note = field(input.note, 'Ghi kết quả liên hệ lại.');
            update.stage = row.order_ref ? 'won' : 'resolved';
            break;
          }
          default:
            invalid('Thao tác không hợp lệ.');
        }
        if (upload?.length && ['order', 'submit', 'lost', 'resolved', 'finish_aftercare'].includes(action)) {
          details.proof = true;
          const format = await sharp(upload, { limitInputPixels: 16000000 })
            .metadata()
            .then((meta) => meta.format)
            .catch(() => null);
          if (!format || !['png', 'jpeg', 'webp'].includes(format)) invalid('Chọn ảnh JPEG, PNG hoặc WebP.');
          try {
            image = await sharp(upload, { limitInputPixels: 16000000 })
              .rotate()
              .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
              .jpeg({ quality: 86 })
              .toBuffer();
          } catch {
            invalid('Không đọc được ảnh minh chứng.');
          }
        }
        const closed = ['won', 'lost', 'resolved'].includes(String(update.stage));
        if (closed || action === 'order') {
          update.appointment = null;
          update.next_step = null;
        }
        if (['quote', 'lost', 'order'].includes(action)) {
          update.share_hash = null;
          update.share_until = null;
        }
        if (!['invite', 'payout', 'share_quote'].includes(action)) {
          const status = closed ? 'done' : 'in_progress';
          if (parent.status !== status) {
            await trx(source + '_request')
              .where({ id })
              .update({ status });
            await appendRequestEvent(trx, source, id, 'status_changed', user, {
              previous_status: parent.status,
              next_status: status,
            });
          }
        }
        await trx('request_followup').where({ id: row.id }).update(update);
        const [entry] = await trx('request_followup_entry')
          .insert({ followup_id: row.id, actor_id: user, action, details: JSON.stringify(details) })
          .returning('id');
        if (image) await trx('request_followup_proof').insert({ entry_id: entry.id, image });
        await appendRequestEvent(
          trx,
          source,
          id,
          (
            {
              submit: 'followup_review',
              payout: 'commission_paid',
              approve: 'commission_approved',
              revise: 'proof_returned',
            } as Record<string, string>
          )[action] ?? 'followup_updated',
          user,
          { action },
        );
        if (['schedule', 'reschedule', 'start_aftercare'].includes(action)) {
          const reminder = await appendRequestEvent(trx, source, id, 'followup_due', null, {
            appointment: update.appointment,
            schedule_entry: entry.id,
          });
          await trx('event_outbox')
            .where({ event_id: reminder })
            .update({ available_at: update.appointment });
        }
        return token ? { token } : { version: row.version + 1 };
      })
      .catch((error) => {
        if (error.code === '23505')
          throw requestError(
            'FOLLOWUP_DUPLICATE',
            input.action === 'payout' ? 'Mã phiếu chi đã được sử dụng.' : 'Mã đơn đã được sử dụng.',
            409,
          );
        throw error;
      });
  }

  async sharedQuote(token: unknown, input?: Record<string, unknown>) {
    if (!isLinkToken(token)) throw unavailable();
    return this.connection.db.transaction(async (trx) => {
      const where = { share_hash: hash(token), stage: 'quoted' };
      const ref = await trx('request_followup').where(where).first('contact_id', 'quote_id');
      if (!ref) throw unavailable();
      const source = ref.quote_id ? 'quote' : 'contact',
        id = ref.quote_id ?? ref.contact_id;
      const parent = await trx(source + '_request')
        .where({ id })
        .whereNull('deleted_at')
        .forUpdate()
        .first('id');
      if (!parent) throw unavailable();
      const row = await trx('request_followup')
        .where(where)
        .whereNull('response')
        .where('share_until', '>', trx.raw('clock_timestamp()'))
        .forUpdate()
        .first();
      if (!row) throw unavailable();
      if (!input) {
        const entry = await trx('request_followup_entry')
          .where({ followup_id: row.id, action: 'quote' })
          .orderBy('id', 'desc')
          .first('id', 'details', 'created_at');
        if (!entry) throw unavailable();
        return {
          ...pricedLines(entry.details.lines),
          number: entry.id,
          issued: entry.created_at,
          expires: row.share_until,
        };
      }
      const response = field(input.response, 'Chọn phản hồi.', 20);
      if (!['accept', 'change', 'decline'].includes(response)) invalid('Chọn phản hồi hợp lệ.');
      const note =
        input.note || response === 'change'
          ? field(input.note, 'Nhập nội dung cần điều chỉnh, tối đa 1000 ký tự.')
          : null;
      await trx('request_followup')
        .where({ id: row.id })
        .update({
          response,
          response_note: note,
          share_hash: null,
          share_until: null,
          version: row.version + 1,
        });
      await trx('request_followup_entry').insert({
        followup_id: row.id,
        action: response,
        details: JSON.stringify({ note }),
      });
      await appendRequestEvent(trx, source, id, 'quote_response', null, { response });
      return { received: true };
    });
  }

  async rate(token: unknown, input: Record<string, unknown>) {
    if (!isLinkToken(token)) throw unavailable();
    const score = integer(input.score, 1, 5);
    if (typeof input.callback !== 'boolean') invalid('Chọn kết quả hỗ trợ.');
    const comment = field(input.comment || '—', 'Nhận xét tối đa 1000 ký tự.');
    await this.connection.db.transaction(async (trx) => {
      const row = await trx('request_followup')
        .where({ token_hash: hash(token) })
        .whereNull('rated_at')
        .where('expires_at', '>', trx.fn.now())
        .first();
      if (!row) throw unavailable();
      const source = row.quote_id ? 'quote' : 'contact',
        id = row.quote_id ?? row.contact_id;
      const parent = await trx(source + '_request')
        .where({ id })
        .whereNull('deleted_at')
        .forUpdate()
        .first();
      if (!parent) throw unavailable();
      const needsCare = score <= 3 || input.callback;
      const count = await trx('request_followup')
        .where({ id: row.id, token_hash: hash(token) })
        .whereNull('rated_at')
        .where('expires_at', '>', trx.fn.now())
        .update({
          rated_at: trx.fn.now(),
          token_hash: null,
          score,
          callback: input.callback,
          feedback: comment,
          stage: needsCare ? 'callback' : row.stage,
          version: trx.raw('version+1'),
        });
      if (!count) throw unavailable();
      if (needsCare) {
        await trx(source + '_request')
          .where({ id })
          .update({ status: 'in_progress' });
        await appendRequestEvent(trx, source, id, 'status_changed', null, {
          previous_status: parent.status,
          next_status: 'in_progress',
        });
      }
      await appendRequestEvent(trx, source, id, needsCare ? 'followup_callback' : 'followup_updated', null, {
        action: 'rating',
      });
    });
    return { received: true };
  }
}
