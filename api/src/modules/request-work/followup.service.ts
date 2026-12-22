import { pendingReviews } from './pendingReviews';
import { customerIds } from '../customer/customerScope';
import {
  commission,
  salesSettings,
  activeTaxes,
  checkTaxes,
  breakdown,
  recordOrder,
  currentPolicy,
  rateFor,
} from './salesPolicy';
import { previewHtml } from '../operations/mailBrand';
import {
  deliver,
  readMail,
  problem,
  validAddress,
  publicSite,
  customerSite,
} from '../operations/mailSettings';
import { linkLetter, returnLetter } from '../operations/mailTemplates';
import { ledger, handleReturn, openReturn } from './salesReturn';
import { Injectable } from '@nestjs/common';
import { createHash, createHmac, randomBytes } from 'node:crypto';
const sharp: typeof import('sharp').default = require('sharp');
import { KnexService } from '../../db/knex.service';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { taxWarnings } from './taxCategories';
import { appendRequestEvent } from './requestEvents';
import { preventDuplicatePublicSubmission } from '../public/publicSubmission';
import { resolveCustomerIdentity, recordCustomerMatchReview } from '../customer/customerIdentity';
import { requestError, type RequestSource } from './requestWorkPolicy';
import { publicPriceAmountAtRequest } from '../public/publicQuotePrice';
import { lineAmounts } from '../../../../shared/quotePricing.cjs';
import { field, integer, invalid, pricedLines } from './followupPolicy';

const unavailable = () => requestError('FOLLOWUP_NOT_FOUND', 'Hồ sơ không khả dụng.', 404);
const conflict = () =>
  requestError('FOLLOWUP_CONFLICT', 'Hồ sơ vừa thay đổi. Tải lại trước khi tiếp tục.', 409);
const validCustomerId = (id: unknown): id is string =>
  typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
// Keep the original 64-character invitations valid until their normal expiry.
// Regenerate the same bearer link for the same invitation without storing it in clear text.
function invitation(kind: 'quote' | 'rating', id: string, expires: Date, revision?: string) {
  const key = Buffer.from(process.env.OPERATIONS_MAIL_KEY || '', 'base64');
  if (key.length !== 32) return randomBytes(16).toString('base64url');
  return createHmac('sha256', key)
    .update(JSON.stringify(['songthanh:invite:v1', kind, id, expires.getTime(), revision]))
    .digest('base64url')
    .slice(0, 22);
}
const alreadyReceived = () =>
  requestError('ALREADY_RECEIVED', 'Song Thanh đã nhận phản hồi của anh/chị.', 409);
function customerQuote(entry: {
  id: string;
  details: {
    lines: { product_name?: string; rate?: number }[];
    total: number;
    net?: number;
    taxes?: Record<string, number>;
  };
}) {
  const { lines, total, net, taxes } = entry.details;
  const priced = pricedLines(lines);
  const amounts = priced.lines.map((line, i) => lineAmounts({ ...line, rate: lines[i].rate }));
  if (amounts.reduce((sum, a) => sum + a.gross, 0) !== Number(total)) throw unavailable();
  return {
    number: entry.id,
    total: Number(total),
    net,
    taxes,
    lines: priced.lines.map((line, i) => {
      const { product_name, rate } = lines[i];
      const name = product_name && product_name !== line.name ? product_name + ' · ' + line.name : line.name;
      return { ...line, name, rate, gross: amounts[i].gross };
    }),
  };
}
const isLinkToken = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[A-Za-z0-9_-]{22}|[a-f0-9]{64})$/.test(value);
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class FollowupService {
  constructor(private readonly connection: KnexService) {}

  settings(user: string, input?: Record<string, unknown>, taxOnly = false) {
    return this.connection.db.transaction((trx) => salesSettings(trx, user, input, taxOnly));
  }
  async document(source: RequestSource, id: string, user: string, entry: string) {
    if (!/^\d{1,9}$/.test(entry)) throw unavailable();
    return this.connection.db.transaction(async (trx) => {
      const { manager } = await this.access(trx, source, id, user, false);
      if (!manager) throw unavailable();
      const doc = await trx('sales_document as d')
        .join('sales_return as r', 'r.id', 'd.return_id')
        .join('request_followup as f', 'f.id', 'r.followup_id')
        .where('f.' + source + '_id', id)
        .where('r.id', entry)
        .first('d.content', 'd.format');
      if (!doc) throw unavailable();
      return { format: doc.format, content: doc.content.toString('base64') };
    });
  }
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
      .select('id', 'assigned_to', 'deleted_at', 'status', 'email', 'full_name');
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
          q
            .whereILike('v.model_code', '%' + phrase + '%')
            .orWhereILike('g.name', '%' + phrase + '%')
            .orWhereILike('v.variant_name', '%' + phrase + '%'),
        )
        .whereNotNull('v.model_code')
        .orderByRaw(
          'case when lower(v.model_code)=lower(?) then 0 when v.model_code ilike ? then 1 else 2 end',
          [term, phrase + '%'],
        )
        .orderBy('v.model_code')
        .orderBy('v.id')
        .limit(8)
        .select(
          'v.id',
          'v.product_group_id',
          'v.model_code as model',
          trx.raw("coalesce(nullif(trim(v.variant_name), ''), g.name) as name"),
          'v.public_price_mode',
          'v.public_price_amount',
        );
      return {
        items: items.map((v) => ({
          id: v.id,
          model: v.model,
          group: v.product_group_id,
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
          'is_demo',
          'tax_amount',
          'paid_amount',
          'price_review',
          'payout_after',
          'net_commission',
          'sales_policy_id',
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
          trx.raw(`(select sent_at from customer_mail_delivery where delivery_key =
             case when stage = 'quoted' then 'quote-' || share_hash else 'rating-' || token_hash end) as mail_sent_at`),
        );
      const entries = row
        ? await trx('request_followup_entry as e')
            .leftJoin('admin_user as u', 'u.id', 'e.actor_id')
            .where('e.followup_id', row.id)
            .modify(q => { if (!manager) q.whereNot('e.action', 'allocate_tax'); })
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
      const config = await readMail(trx);
      const recipient = validAddress(parent.email) ? parent.email : null;
      return {
        customerMail: !row?.is_demo && !!recipient && config.customer_enabled,
        recipient,
        publicSite: customerSite(config.sender, recipient),
        ledger: await ledger(trx, row, manager),
        legacyTax: row?.order_ref && row.tax_amount == null
          ? (await trx('request_followup_entry').where({ followup_id: row.id, action: 'allocate_tax' })
              .orderBy('id', 'desc').first(manager ? 'details' : trx.raw(
                "jsonb_build_object('net',details->'net','tax',details->'tax') as details"
              )))?.details
          : undefined,
        taxes: !row?.order_ref ? await activeTaxes(trx) : [],
        actor_id: actor.id,
        policyReady: !!row?.order_ref || !!(await currentPolicy(trx)),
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
      active: "(q.stage not in ('won','lost','resolved') or q.return_status is not null or q.reconcile)",
      assigned: "q.stage='assigned'",
      unassigned: "q.staff is null and q.stage not in ('won','lost','resolved')",
      scheduled: 'q.appointment > now()',
      due: 'q.appointment <= now()',
      callback: "q.stage='callback'",
      aftercare: "q.service_kind is not null or (q.stage='won' and q.serviced_at is null)",
      serviced: "q.stage='won' and q.serviced_at is not null",
      quoted: "q.stage='quoted'",
      review: "(q.stage='review' or q.price_review or q.return_status is not null or q.reconcile)",
      ordered: "q.stage='ordered'",
      pending: "q.stage in ('won','aftercare') and q.commission>0 and q.paid_at is null",
      paid: 'q.paid_at is not null',
      closed: "q.stage in ('won','lost','resolved')",
      demo: 'q.is_demo',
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
              trx.raw(
                "exists(select 1 from sales_return r where r.followup_id=f.id and r.status='closed' and r.approved_at>f.paid_at and r.adjustment>0 and r.reconciled_at is null) as reconcile",
              ),
              'f.price_review',
              trx.raw(
                "(select status from sales_return where followup_id=f.id and status not in ('closed','rejected')) as return_status",
              ),
              trx.raw('coalesce(f.net_commission,f.commission) as commission'),
              trx.raw('coalesce(f.paid_amount,f.commission) as paid_value'),
              'f.score',
              'f.response',
              'f.paid_at',
              'f.order_ref',
              'f.amount',
              trx.raw('coalesce(f.is_demo,false) as is_demo'),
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
          trx.raw(
            'count(*) filter(where ' + (key === 'demo' ? '' : 'not q.is_demo and ') + '(' + sql + '))::int as ??',
            [key],
          ),
        ),
      );
      if (summary) {
        const sales = actor.roles.includes('sales_admin');
        const [unread] = await pendingReviews(trx, actor);
        return {
          manager,
          counts,
          sales,
          unread_month: unread?.month,
          warnings: manager ? await taxWarnings(trx) : [],
        };
      }
      const items = await scoped()
        .select('q.*', 'a.display_name')
        .where('q.is_demo', filter === 'demo')
        .whereRaw('(' + filters[filter] + ')')
        .orderByRaw(
          "case when q.stage='callback' then 0 when q.appointment<=now() then 1 when q.stage='review' then 2 when q.response is not null then 3 when q.stage='assigned' then 4 else 5 end, q.appointment asc nulls last, q.paid_at desc nulls last, q.created_at desc, q.id",
        )
        .offset(offset)
        .limit(11);
      if (customerId)
        return { manager, counts, items: items.slice(0, 10), results: [], more: items.length > 10 };
      const results = await base()
        .where('q.is_demo', false)
        .whereNotNull('q.staff')
        .groupBy('q.staff', 'a.display_name')
        .orderBy('a.display_name')
        .select(
          'a.display_name',
          'q.staff',
          trx.raw(
            "count(*) filter(where commission is not null) as won, count(*) filter(where stage='lost') as lost, sum(commission) as commission, sum(paid_value) filter(where paid_at is not null) as paid, sum(commission) filter(where paid_at is null) as pending, count(*) filter(where stage='resolved') as resolved, round(avg(score),1) as score, count(score) as ratings",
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
          .whereIn('id', customerIds(trx, actor))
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
        : await resolveCustomerIdentity(trx, identity, actor);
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
      const { manager } = await this.access(trx, source, id, user, false);
      const data = await trx('request_followup_proof as p')
        .join('request_followup_entry as e', 'e.id', 'p.entry_id')
        .join('request_followup as f', 'f.id', 'e.followup_id')
        .where('f.' + source + '_id', id)
        .where('e.id', entry)
        .modify(q => { if (!manager) q.whereNot('e.action', 'allocate_tax'); })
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
        const share = (value: string) => ({ token: value, site: publicSite() });
        const reuse = (candidate: string, saved: string) => {
          if (hash(candidate) === saved) return share(candidate);
          if (input.replaceLink !== true)
            throw requestError(
              'LEGACY_LINK',
              'Không thể mở lại liên kết cũ. Tạo liên kết mới sẽ vô hiệu hóa liên kết đã gửi.',
              409,
            );
        };
        let image: Buffer | undefined;
        const allow = (...stages: string[]) => {
          if (!stages.includes(row.stage)) throw conflict();
        };
        const isReturn = action.startsWith('return_');
        switch (action) {
          case 'allocate_tax': {
            if (!manager) throw requestError('SALES_DENIED', 'Chỉ Super Admin được đối chiếu thuế.', 403);
            allow('won', 'aftercare');
            if (row.tax_amount != null || !row.order_ref || row.is_demo ||
                !(await trx('request_followup_entry').where({followup_id: row.id, action: 'approve'}).first('id')) ||
                await trx('request_followup_entry').where({followup_id: row.id, action}).first('id'))
              throw conflict();
            if (!upload?.length) invalid('Đính kèm ảnh hóa đơn để đối chiếu.');
            const dong = (value: unknown, min: number) => {
              if (typeof value !== 'string' || !/^\d{1,13}$/.test(value)) invalid('Nhập số tiền theo đồng.');
              return integer(Number(value), min, 1e12);
            };
            const net = dong(input.net, 1), tax = dong(input.tax, 0);
            if (net + tax !== Number(row.amount) || tax > Math.ceil(net / 10))
              invalid('Kiểm tra tiền hàng, thuế GTGT và tổng thanh toán trên hóa đơn.');
            details.reference = field(input.reference, 'Nhập ký hiệu và số hóa đơn.', 100);
            details.net = net;
            details.tax = tax;
            details.note = 'Hóa đơn ' + details.reference + ' · ' + net.toLocaleString('vi-VN') +
              ' đ tiền hàng · ' + tax.toLocaleString('vi-VN') + ' đ GTGT';
            break;
          }
          case 'price_accept':
          case 'price_reject': {
            allow('quoted');
            if (!manager || !row.price_review || actor.logic_user_id === parent.assigned_to)
              invalid('Cần quản lý độc lập xác nhận giá.');
            const quote = await trx('request_followup_entry')
              .where({ followup_id: row.id, action: 'quote' })
              .orderBy('id', 'desc')
              .first();
            if (action === 'price_accept') await checkTaxes(trx, quote.details.lines);
            if (quote.actor_id === user) invalid('Người lập không được duyệt giá.');
            if (action === 'price_reject') {
              update.response = 'change';
              update.response_note = details.note = field(input.note, 'Nêu lý do trả lại giá.');
            }
            update.price_review = false;
            break;
          }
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
              if (!['Hỏi thăm sau giao', 'Hỗ trợ kỹ thuật', 'Bảo hành'].includes(kind))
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
            if (row.response || row.price_review) throw conflict();
            const latest = await trx('request_followup_entry')
              .where({ followup_id: row.id, action: 'quote' })
              .orderBy('id', 'desc')
              .first();
            await checkTaxes(trx, latest.details.lines);
            if (parent.assigned_to == null) invalid('Phân công trước khi gửi báo giá.');
            if (row.share_hash && row.share_until > new Date()) {
              const current = reuse(invitation('quote', row.id, row.share_until, latest.id), row.share_hash);
              if (current) return current;
            }
            const expiry = await trx('sales_tax')
              .whereIn(
                'id',
                latest.details.lines.map((l: { tax_id: number }) => l.tax_id),
              )
              .first(trx.raw("min((ends+1)::timestamp at time zone 'Asia/Ho_Chi_Minh') as until"));
            const until = new Date(
              Math.min(Date.now() + 7 * 86400000, expiry.until ? +expiry.until - 1 : Infinity),
            );
            token = invitation('quote', row.id, until, latest.id);
            update.share_hash = hash(token);
            update.share_until = until;
            break;
          }
          case 'payout': {
            allow('won', 'aftercare');
            if (!manager || actor.logic_user_id === row.beneficiary)
              throw requestError('FOLLOWUP_FORBIDDEN', 'Chỉ quản lý độc lập được xác nhận chi.', 403);
            if (row.is_demo) invalid('Đơn thử không được chi hoa hồng.');
            if (row.paid_at || !(Number(row.net_commission ?? row.commission) > 0)) throw conflict();
            if (row.payout_after && +new Date(row.payout_after) > Date.now())
              invalid('Chưa đến ngày chi hoa hồng.');
            if (await openReturn(trx, row.id)) invalid('Đang chờ đối soát đổi trả.');
            update.paid_amount = row.net_commission ?? row.commission;
            update.receipt = details.receipt = field(
              input.reference,
              'Nhập mã phiếu chi.',
              100,
            ).toUpperCase();
            update.paid_at = trx.fn.now();
            update.paid_by = user;
            details.commission = update.paid_amount;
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
                    .leftJoin('product_variant as v', 'v.id', 'q.product_variant_id')
                    .leftJoin('product_group as g', 'g.id', 'q.product_group_id')
                    .where('q.quote_request_id', id)
                    .whereNull('q.deleted_at')
                    .select(
                      'v.id',
                      'q.product_group_id',
                      'v.model_code',
                      trx.raw("coalesce(nullif(trim(v.variant_name), ''), g.name) as product_name"),
                      'q.public_price_amount_at_request',
                    )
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
              .select(
                'v.id',
                'v.product_group_id',
                'v.model_code',
                trx.raw("coalesce(nullif(trim(v.variant_name), ''), g.name) as product_name"),
                'v.public_price_mode',
                'v.public_price_amount',
              );
            const policy = await currentPolicy(trx);
            if (!policy) invalid('Cần ban hành chính sách hoa hồng trước.');
            const taxes = await activeTaxes(trx);
            let review = false;
            const lines = quote.lines.map((line, i) => {
              const raw = (input.lines as Record<string, unknown>[])[i];
              const matches = (v: { id: string; model_code: string | null }) =>
                v.model_code?.toLowerCase() === models[i] && (!raw.variant_id || v.id === raw.variant_id);
              // A website request can identify a group without selecting a variant.
              // Only the original row can establish that link, never the submitted group alone.
              const original = requested.find((v) =>
                v.model_code
                  ? matches(v)
                  : !raw.variant_id &&
                    v.product_group_id === raw.group &&
                    v.product_name?.trim().toLowerCase() === models[i],
              );
              const product = original ? undefined : catalog.find(matches);
              if (raw.variant_id && !original && !product)
                invalid('Mã vật tư đã thay đổi. Chọn lại từ danh mục.');
              const reference = original
                ? original.public_price_amount_at_request
                : publicPriceAmountAtRequest(product);
              if (raw.reference !== undefined && raw.reference !== reference)
                invalid('Giá tham khảo đã đổi. Chọn lại mã ' + line.name + ' để kiểm tra.');
              const group = original?.product_group_id ?? product?.product_group_id;
              if (!group) invalid('Chọn vật tư trong danh mục để xác định thuế GTGT.');
              const tax = taxes.find((t) => t.groups.includes(group));
              if (!tax) invalid('Chưa xác minh thuế GTGT của ' + line.name + '. Liên hệ Super Admin.');
              if (raw.tax_id !== undefined && raw.tax_id !== tax.id)
                invalid('Quy định thuế đã thay đổi. Kiểm tra lại ' + line.name + '.');
              if (raw.rate !== undefined && raw.rate !== tax.rate)
                invalid('Thuế suất đã thay đổi. Kiểm tra lại ' + line.name + '.');
              const gross = lineAmounts({ ...line, rate: tax.rate }).gross;
              const listed = reference && reference * line.quantity;
              if (listed && gross > listed)
                invalid(
                  'Giá vượt giá công khai của ' +
                    line.name +
                    '. Kiểm tra quy cách hoặc tách dịch vụ bổ sung.',
                );
              if (listed && BigInt(listed - gross) * 10000n > BigInt(listed) * BigInt(policy.discount_bp))
                review = true;
              const reason =
                listed && listed !== gross
                  ? field(raw.reason, 'Nêu lý do điều chỉnh đơn giá ' + line.name + '.', 300)
                  : undefined;
              return {
                ...line,
                product_name: original?.product_name ?? product?.product_name,
                tax_id: tax.id,
                rate: tax.rate,
                group,
                variant_id: original?.id ?? product?.id,
                reference,
                origin: original ? 'request' : product ? 'catalog' : 'manual',
                reason,
              };
            });
            if (review && manager) invalid('Để nhân viên lập báo giá cần quản lý duyệt.');
            update.price_review = review;
            Object.assign(details, { lines, ...breakdown(lines), price_review: review, policy: policy.id });
            update.stage = 'quoted';
            update.response = null;
            update.response_note = null;
            break;
          }
          case 'order': {
            allow('quoted');
            if (row.price_review) invalid('Chờ duyệt giá.');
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
            if (row.response === 'accept' && original.some((l, i) => selected[i] !== l.quantity))
              invalid('Khách đã đồng ý đúng số lượng. Lập lại báo giá nếu cần thay đổi.');
            const lines = original.map((line, i) => ({
              ...last.details.lines[i],
              ...line,
              quantity: integer(selected[i], 0, line.quantity),
            }));
            if (!lines.some((line) => line.quantity)) invalid('Chọn ít nhất một vật tư khách mua.');
            details.lines = lines;
            Object.assign(update, await recordOrder(trx, row.id, lines));
            Object.assign(details, breakdown(lines));
            update.beneficiary = parent.assigned_to;
            update.order_ref = details.order_ref = field(
              input.reference,
              'Nhập mã đơn thực tế.',
              100,
            ).toUpperCase();
            update.is_demo = String(update.order_ref).startsWith('DEMO-');
            update.stage = 'ordered';
            break;
          }
          case 'submit': {
            allow('ordered');
            if (actor.logic_user_id !== row.beneficiary)
              throw requestError('FOLLOWUP_FORBIDDEN', 'Nhân viên phụ trách đơn cần nộp minh chứng.', 403);
            if (!upload?.length) invalid('Chọn ảnh minh chứng giao hàng và thu tiền.');
            const total = Number(row.amount) + Number(row.tax_amount ?? 0);
            if (String(input.actual) !== String(total))
              invalid('Số tiền trên chứng từ chưa khớp tổng thanh toán của đơn.');
            details.actual = total;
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
              const policy = row.sales_policy_id
                ? await trx('sales_policy').where('id', row.sales_policy_id).first()
                : null;
              const bp = policy ? rateFor(policy, Number(row.amount)) : integer(input.rate_bp, 0, 10000);
              if (policy && !row.is_demo)
                update.payout_after = trx.raw("now()+?*interval '1 day'", [policy.hold_days]);
              update.rate_bp = details.rate_bp = bp;
              update.commission = details.commission = commission(Number(row.amount), bp);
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
            update.price_review = false;
            update.stage = action;
            break;
          }
          case 'invite': {
            allow('won', 'resolved', 'aftercare');
            if (row.rated_at) throw conflict();
            if (row.token_hash && row.expires_at > new Date()) {
              const current = reuse(invitation('rating', row.id, row.expires_at), row.token_hash);
              if (current) return current;
            }
            const expires = new Date(Date.now() + 7 * 86400000);
            token = invitation('rating', row.id, expires);
            update.token_hash = hash(token);
            update.expires_at = expires;
            break;
          }
          case 'close_callback': {
            allow('callback');
            if (row.service_kind) throw conflict();
            details.note = field(input.note, 'Ghi kết quả liên hệ lại.');
            update.stage = row.order_ref ? 'won' : 'resolved';
            break;
          }
          default: {
            if (!isReturn) invalid('Thao tác không hợp lệ.');
            if (manager && ['return_request', 'return_inspect'].includes(action))
              invalid('Nhân viên phụ trách cần tạo phiếu và ghi nhận kiểm hàng.');
            const result = await handleReturn(
              trx,
              row,
              user,
              manager && actor.logic_user_id !== row.beneficiary,
              action,
              input,
              upload,
            );
            Object.assign(update, result.change);
            Object.assign(details, result.details);
          }
        }
        if (
          upload?.length &&
          ((isReturn && action !== 'return_invoice') ||
            ['allocate_tax', 'order', 'submit', 'lost', 'resolved', 'finish_aftercare'].includes(action))
        ) {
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
        if (!isReturn && !['allocate_tax', 'invite', 'payout', 'share_quote'].includes(action)) {
          const status = closed ? 'done' : 'in_progress';
          if (parent.status !== status) {
            await trx(source + '_request')
              .where({ id })
              .update({ status });
            await appendRequestEvent(trx, source, id, 'status_changed', user, {
              previous_status: parent.status,
              next_status: status,
              ...(action === 'approve' ? { followup_action: action } : {}),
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
              return_request: 'followup_review',
              return_inspect: 'followup_review',
              submit: 'followup_review',
              payout: 'commission_paid',
              approve: 'commission_approved',
              revise: 'proof_returned',
            } as Record<string, string>
          )[action] ?? (update.price_review ? 'followup_review' : 'followup_updated'),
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
        return token ? share(token) : { version: row.version + 1 };
      })
      .catch((error) => {
        if (error.code === '23505')
          throw requestError(
            'FOLLOWUP_DUPLICATE',
            String(input.action).startsWith('return_')
              ? 'Phiếu hoặc mã chứng từ đã tồn tại.'
              : input.action === 'payout'
                ? 'Mã phiếu chi đã được sử dụng.'
                : 'Mã đơn đã được sử dụng.',
            409,
          );
        throw error;
      });
  }

  async customerMail(
    source: RequestSource,
    id: string,
    user: string,
    input: Record<string, unknown>,
    send: boolean,
  ) {
    return this.connection.db.transaction(async (trx) => {
      const { parent } = await this.access(trx, source, id, user, true);
      const config = await readMail(trx, true);
      if (!config.customer_enabled) problem('Super Admin chưa bật email gửi khách.', 403);
      if (!validAddress(parent.email)) problem('Phiếu chưa có địa chỉ email hợp lệ.');
      const row = await trx('request_followup')
        .where({ [source + '_id']: id })
        .forUpdate()
        .first();
      if (!row) throw unavailable();
      if (row.is_demo) problem('Đơn thử không gửi email cho khách.', 403);
      const kind = input?.kind;
      let letter: ReturnType<typeof linkLetter>;
      let key: string;
      if (kind === 'return') {
        const claim = await trx('sales_return as r')
          .leftJoin('request_followup as next', 'next.id', 'r.replacement_id')
          .where({
            'r.followup_id': row.id,
            'r.status': 'closed',
            'r.id': integer(input.returnId, 1, 2147483647),
          })
          .first(
            'r.id',
            'r.gross',
            'r.kind',
            'r.replacement_id',
            'next.order_ref as ref',
            trx.raw('(next.amount + next.tax_amount) as total'),
          );
        if (!claim) throw unavailable();
        const products: [string, string][] = [];
        const parts = await trx('sales_return_item as p')
          .join('sales_order_item as i', 'i.id', 'p.item_id')
          .where('p.return_id', claim.id)
          .orderBy('i.id')
          .select('i.name', 'p.accepted', 'p.received');
        for (const part of parts) {
          if (part.accepted)
            products.push([
              claim.kind === 'exchange' ? 'Đổi cùng loại' : 'Hàng trả',
              part.accepted + ' × ' + part.name,
            ]);
          if (part.received > part.accepted)
            products.push(['Giao lại hàng ban đầu', part.received - part.accepted + ' × ' + part.name]);
        }
        if (claim.replacement_id) {
          const items = await trx('sales_order_item')
            .where('followup_id', claim.replacement_id)
            .orderBy('id')
            .select('name', 'quantity');
          for (const item of items) products.push(['Hàng thay thế', item.quantity + ' × ' + item.name]);
        }
        key = 'return-' + claim.id;
        letter = returnLetter(
          row.order_ref,
          claim.id,
          Number(claim.gross),
          claim.ref ? { ref: claim.ref, total: Number(claim.total) } : undefined,
          parent.full_name,
          false,
          products,
        );
      } else if ((kind === 'quote' || kind === 'rating') && isLinkToken(input.token)) {
        const quote = kind === 'quote';
        const expires = quote ? row.share_until : row.expires_at;
        if (
          !expires ||
          +new Date(expires) <= Date.now() ||
          hash(input.token) !== (quote ? row.share_hash : row.token_hash) ||
          (quote
            ? row.stage !== 'quoted' || row.price_review || row.response || !parent.assigned_to
            : row.rated_at)
        )
          throw conflict();
        const site = customerSite(config.sender, parent.email);
        if (!site) problem('Cần cấu hình địa chỉ website HTTPS công khai để khách mở được liên kết.');
        let snapshot: ReturnType<typeof customerQuote> | undefined;
        if (quote) {
          const latest = await trx('request_followup_entry')
            .where({ followup_id: row.id, action: 'quote' })
            .orderBy('id', 'desc')
            .first('id', 'details');
          if (!latest) throw unavailable();
          await checkTaxes(trx, latest.details.lines);
          snapshot = customerQuote(latest);
        }
        key = kind + '-' + hash(input.token);
        letter = linkLetter(
          new URL(quote ? '/bg#' + input.token : '/dg#' + input.token, site).href,
          new Date(expires),
          parent.full_name,
          snapshot,
        );
      } else throw unavailable();
      if (kind !== 'return' && !publicSite()) {
        const note = 'Bản thử trên máy này. Phản hồi không tạo đơn hàng.';
        letter.subject = '[Chạy thử] ' + letter.subject;
        letter.text = note + '\n\n' + letter.text;
        letter.html = letter.html.replace(
          '<h1 ',
          '<p style="margin:0 0 12px;color:#875000;font:13px/1.5 Arial,sans-serif">' + note + '</p><h1 ',
        );
      }
      const digest = hash(JSON.stringify([config.version, parent.email, letter.html]));
      const previous = await trx('customer_mail_delivery').where({ delivery_key: key }).first('sent_at');
      if (!send)
        return {
          recipient: parent.email,
          subject: letter.subject,
          html: await previewHtml(letter.html),
          digest,
          sentAt: previous?.sent_at,
        };
      if (digest !== input.digest) throw conflict();
      if (previous) problem('Thư này đã được gửi.', 409);
      const [delivery] = await trx('customer_mail_delivery')
        .insert({ delivery_key: key, sent_by: user })
        .returning('sent_at');
      await deliver(trx, config, parent.email, letter, '<' + key + '@customer.songthanh>');
      return { sent: true, sentAt: delivery.sent_at };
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
        .where('share_until', '>', trx.raw('clock_timestamp()'))
        .forUpdate()
        .first();
      if (!row) throw unavailable();
      if (row.response) throw alreadyReceived();
      {
        const entry = await trx('request_followup_entry')
          .where({ followup_id: row.id, action: 'quote' })
          .orderBy('id', 'desc')
          .first('id', 'details', 'created_at');
        if (!entry) throw unavailable();
        try {
          await checkTaxes(trx, entry.details.lines);
        } catch (error) {
          if ((error as { code?: string }).code === 'FOLLOWUP_INVALID') throw unavailable();
          throw error;
        }
        if (!input)
          return {
            ...customerQuote(entry),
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

  async ratingStatus(token: unknown) {
    if (!isLinkToken(token)) throw unavailable();
    const row = await this.connection
      .db('request_followup')
      .where({ token_hash: hash(token) })
      .where('expires_at', '>', this.connection.db.fn.now())
      .first('rated_at');
    if (!row) throw unavailable();
    if (row.rated_at) throw alreadyReceived();
    return { active: true };
  }

  async rate(token: unknown, input: Record<string, unknown>) {
    if (!isLinkToken(token)) throw unavailable();
    const score = integer(input.score, 1, 5);
    if (typeof input.callback !== 'boolean') invalid('Chọn kết quả hỗ trợ.');
    const comment = field(input.comment || '—', 'Nhận xét tối đa 1000 ký tự.');
    await this.connection.db.transaction(async (trx) => {
      const row = await trx('request_followup')
        .where({ token_hash: hash(token) })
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
      const current = await trx('request_followup')
        .where({ id: row.id, token_hash: hash(token) })
        .where('expires_at', '>', trx.raw('clock_timestamp()'))
        .forUpdate()
        .first('stage', 'rated_at');
      if (!current) throw unavailable();
      if (current.rated_at) throw alreadyReceived();
      const needsCare = score <= 3 || input.callback;
      const count = await trx('request_followup')
        .where({ id: row.id, token_hash: hash(token) })
        .whereNull('rated_at')
        .where('expires_at', '>', trx.fn.now())
        .update({
          rated_at: trx.fn.now(),
          score,
          callback: input.callback,
          feedback: comment,
          stage: needsCare ? 'callback' : current.stage,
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
