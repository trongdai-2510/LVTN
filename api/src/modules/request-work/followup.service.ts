import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
const sharp: typeof import('sharp').default = require('sharp');
import { KnexService } from '../../db/knex.service';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { appendRequestEvent } from './requestEvents';
import { preventDuplicatePublicSubmission } from '../public/publicSubmission';
import { resolveCustomerIdentity, recordCustomerMatchReview } from '../customer/customerIdentity';
import { requestError, type RequestSource } from './requestWorkPolicy';
import { field, integer, invalid, pricedLines } from './followupPolicy';

const unavailable = () => requestError('FOLLOWUP_NOT_FOUND', 'Hồ sơ không khả dụng.', 404);
const conflict = () =>
  requestError('FOLLOWUP_CONFLICT', 'Hồ sơ vừa thay đổi. Tải lại trước khi tiếp tục.', 409);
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
          'amount',
          'order_ref',
          'rate_bp',
          'commission',
          'score',
          'callback',
          'feedback',
          'expires_at',
          'beneficiary',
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
              .first('details')
          : null;
      return {
        beneficiary_name: owner?.display_name,
        latest_lines: lastQuote?.details.lines,
        can_submit: actor.logic_user_id === row?.beneficiary,
        ...(row ?? { version: 0, stage: 'open' }),
        manager,
        assigned: parent.assigned_to !== null,
        entries,
      };
    });
  }

  async queue(user: string, offset: number) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) invalid('Trang chưa hợp lệ.');
    return this.connection.db.transaction(async (trx) => {
      const actor = await authorizeEffectiveActor(trx, user, []);
      const manager = actor.roles.includes('super_admin');
      const queries = ['contact', 'quote']
        .filter((source) => actor.permissions.includes(source + '.read'))
        .map((source) => {
          const query = trx('request_followup as f')
            .join(source + '_request as p', 'p.id', 'f.' + source + '_id')
            .whereNull('p.deleted_at')
            .select(
              'p.id',
              'p.full_name',
              'f.stage',
              'f.appointment',
              'f.next_step',
              'f.commission',
              'f.score',
              trx.raw('?::text as source', [source]),
              trx.raw('coalesce(f.beneficiary,p.assigned_to) as staff'),
            );
          if (!manager) query.where('p.assigned_to', actor.logic_user_id);
          return query;
        });
      if (!queries.length) return { items: [], results: [], more: false };
      const base = () =>
        trx
          .from(trx.queryBuilder().unionAll(queries, true).as('q'))
          .leftJoin('admin_user as a', 'a.logic_user_id', 'q.staff');
      const items = await base()
        .select('q.*', 'a.display_name')
        .whereNotIn('q.stage', ['lost', 'won', 'resolved'])
        .orderByRaw(
          "case stage when 'callback' then 0 when 'review' then 1 else 2 end, appointment asc nulls last, q.id",
        )
        .offset(offset)
        .limit(11);
      const results = await base()
        .whereNotNull('q.staff')
        .groupBy('q.staff', 'a.display_name')
        .orderBy('a.display_name')
        .select(
          'a.display_name',
          'q.staff',
          trx.raw(
            "count(*) filter(where commission is not null) as won, count(*) filter(where stage='lost') as lost, sum(commission) as commission, round(avg(score),1) as score, count(score) as ratings",
          ),
        );
      return { items: items.slice(0, 10), results, more: items.length > 10 };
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
      const phone = field(input.phone, 'Nhập số điện thoại.', 20);
      if (!/^\+?[\d ()-]{7,20}$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, '')))
        invalid('Kiểm tra số điện thoại.');
      const identity = {
        full_name: field(input.name, 'Nhập tên khách.', 150),
        phone,
        email: null,
        company_name: null,
      };
      const fields = { ...identity, message: field(input.message, 'Nhập nhu cầu.'), source_page: channel };
      await preventDuplicatePublicSubmission(trx, 'contact_request', fields);
      const customer = await resolveCustomerIdentity(trx, identity);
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
        const action = field(input.action, 'Chọn thao tác.', 30);
        const update: Record<string, unknown> = { version: row.version + 1 };
        const details: Record<string, unknown> = {};
        let token: string | undefined;
        let image: Buffer | undefined;
        const allow = (...stages: string[]) => {
          if (!stages.includes(row.stage)) throw conflict();
        };
        switch (action) {
          case 'schedule': {
            allow('open', 'quoted', 'callback');
            const due = Date.parse(field(input.appointment, 'Chọn ngày hẹn.', 50));
            if (!Number.isFinite(due) || due <= Date.now()) invalid('Chọn lịch hẹn trong tương lai.');
            update.appointment = details.appointment = new Date(due).toISOString();
            update.next_step = details.note = field(input.note, 'Nhập công việc cần thực hiện.');
            break;
          }
          case 'quote': {
            allow('open', 'quoted');
            const quote = pricedLines(input.lines);
            Object.assign(details, quote);
            update.stage = 'quoted';
            break;
          }
          case 'order': {
            allow('quoted');
            if (manager && parent.assigned_to === actor.logic_user_id)
              invalid('Hãy giao đơn cho nhân viên bán hàng để có người duyệt độc lập.');
            if (parent.assigned_to === null) invalid('Phân công người phụ trách trước khi chốt đơn.');
            const last = await trx('request_followup_entry')
              .where({ followup_id: row.id, action: 'quote' })
              .orderBy('id', 'desc')
              .first('details');
            const original = pricedLines(last.details.lines).lines;
            if (!Array.isArray(input.quantities) || input.quantities.length !== original.length)
              invalid('Kiểm tra số lượng từng dòng.');
            const quantities = input.quantities;
            const lines = original.map((line, i) => ({
              ...line,
              quantity: integer(quantities[i], 0, line.quantity),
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
              .first('actor_id');
            if (submitted.actor_id === user) invalid('Người nộp và người duyệt phải khác nhau.');
            if (action === 'revise') {
              update.stage = 'ordered';
              details.note = field(input.note, 'Nhập lý do cần bổ sung.');
            } else {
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
            if (action === 'resolved') allow('open');
            else allow('open', 'quoted', 'ordered');
            update.beneficiary = row.beneficiary ?? parent.assigned_to ?? actor.logic_user_id;
            details.note = field(input.note, 'Ghi rõ kết quả xử lý.');
            update.stage = action;
            break;
          }
          case 'invite': {
            allow('won', 'resolved');
            if (row.rated_at) throw conflict();
            token = randomBytes(32).toString('hex');
            update.token_hash = hash(token);
            update.expires_at = new Date(Date.now() + 7 * 86400000);
            break;
          }
          case 'close_callback': {
            allow('callback');
            details.note = field(input.note, 'Ghi kết quả liên hệ lại.');
            update.stage = row.order_ref ? 'won' : 'resolved';
            break;
          }
          default:
            invalid('Thao tác không hợp lệ.');
        }
        if (upload?.length && ['submit', 'lost'].includes(action)) {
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
        if (action !== 'invite') {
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
          action === 'submit' ? 'followup_review' : 'followup_updated',
          user,
          { action },
        );
        if (action === 'schedule') {
          const reminder = await appendRequestEvent(trx, source, id, 'followup_due', null, {
            appointment: update.appointment,
          });
          await trx('event_outbox')
            .where({ event_id: reminder })
            .update({ available_at: update.appointment });
        }
        return token ? { token } : { version: row.version + 1 };
      })
      .catch((error) => {
        if (error.code === '23505') throw requestError('FOLLOWUP_DUPLICATE', 'Mã đơn đã được sử dụng.', 409);
        throw error;
      });
  }

  async rate(token: unknown, input: Record<string, unknown>) {
    if (typeof token !== 'string' || !/^\w{64}$/.test(token)) throw unavailable();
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
