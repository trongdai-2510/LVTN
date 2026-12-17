import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { KnexService } from '../../db/knex.service';
import { field, integer, invalid } from './followupPolicy';
import { requestError } from './requestWorkPolicy';

export function reviewMonth(value: unknown) {
  const current = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
  if (typeof value !== 'string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(value) || value > current)
    invalid('Chọn tháng hiện tại hoặc trước đó.');
  return value + '-01';
}
const forbidden = () => requestError('CARE_DENIED', 'Bạn không có quyền xem dữ liệu này.', 403);
const conflict = () => requestError('REVIEW_CHANGED', 'Đánh giá đã thay đổi. Tải lại để xem bản mới.', 409);

async function access(trx: Knex.Transaction, user: string) {
  const actor = await authorizeEffectiveActor(trx, user, []);
  const manager = actor.roles.includes('super_admin');
  const sources = ['contact', 'quote'].filter((source) => actor.permissions.includes(source + '.read'));
  if (!sources.length || (!manager && !actor.roles.includes('sales_admin'))) throw forbidden();
  return { actor, manager, sources };
}

function salesPeople(trx: Knex.Transaction) {
  return trx('admin_user as u')
    .join('admin_user_role as ur', 'ur.admin_user_id', 'u.id')
    .join('admin_role as r', 'r.id', 'ur.admin_role_id')
    .where({ 'r.code': 'sales_admin', 'u.status': 'active', 'r.status': 'active' })
    .whereNull('u.deleted_at')
    .whereNull('r.deleted_at')
    .whereNotNull('u.logic_user_id');
}

// One row per request. Approval, payout and feedback are independent business dates.
// Only the first accepted outcome contributes revenue, even if a service case reopens.
function facts(sources: string[]) {
  const parents = sources
    .map(
      (source) => `
    select p.id, '${source}'::text as source, p.full_name, p.assigned_to, p.status,
      p.created_at, f.id as fid, f.stage, f.amount, f.order_ref, f.commission,
      f.paid_at, f.score, f.feedback, f.rated_at, f.service_kind, f.appointment,
      coalesce(f.beneficiary,p.assigned_to,0) as staff
    from ${source}_request p left join request_followup f on f.${source}_id=p.id
    where p.deleted_at is null and p.status not in ('spam','invalid')`,
    )
    .join(' union all ');
  return `with bounds as (
    select ?::date::timestamp at time zone 'Asia/Ho_Chi_Minh' as since,
      (?::date + interval '1 month') at time zone 'Asia/Ho_Chi_Minh' as until
  ), parents as (${parents}), visible as (
    select p.*, b.since,b.until from parents p cross join bounds b
    where (?::int is null or p.assigned_to=?::int)
      and (?::int is null or p.staff=?::int)
  ), events as (
    select e.followup_id,
      bool_or(action='approve') as won,
      min(e.created_at) filter(where action='approve') as approved_at,
      bool_or(action='lost') as lost,
      bool_or(action='resolved') as resolved,
      bool_or(action='quote') as quoted,
      count(*) filter(where action='finish_aftercare')::int as serviced,
      count(*) filter(where action='revise')::int as returned,
      count(*) filter(where action in ('finish_aftercare','complete_schedule'))::int as completed,
      count(*) filter(where action in ('finish_aftercare','complete_schedule')
        and e.created_at <= (e.details->>'previous')::timestamptz)::int as on_time
    from request_followup_entry e join visible v on v.fid=e.followup_id
    where e.created_at >= v.since and e.created_at < v.until group by e.followup_id
  ), facts as (
    select v.*, e.won,e.approved_at,e.lost,e.resolved,e.quoted,e.serviced,e.returned,e.completed,e.on_time,
      v.created_at>=v.since and v.created_at<v.until as received,
      v.rated_at>=v.since and v.rated_at<v.until as rated,
      v.paid_at>=v.since and v.paid_at<v.until as paid,
      v.status in ('new','in_progress') as active,
      v.appointment<now() as overdue,
      v.stage='callback' as callback
    from visible v left join events e on e.followup_id=v.fid
  )`;
}
const metrics: Record<string, string> = {
  received: 'received',
  won: 'won',
  lost: 'lost',
  quoted: 'quoted',
  resolved: 'resolved',
  rated: 'rated',
  low: 'rated and score<=3',
  paid: 'paid',
  overdue: 'overdue',
  callback: 'callback',
  active: 'active',
  serviced: 'serviced>0',
  returned: 'returned>0',
  completed: 'completed>0',
  pending: 'commission>0 and paid_at is null',
};
const totals = `select staff,
  ${['received', 'won', 'lost', 'quoted', 'resolved', 'rated', 'low', 'overdue', 'callback', 'active'].map((key) => 'count(*) filter(where ' + metrics[key] + ')::int as ' + key).join(',')},
  coalesce(sum(amount) filter(where won),0)::text as revenue,
  coalesce(sum(commission) filter(where won),0)::text as earned,
  coalesce(sum(commission) filter(where paid),0)::text as paid,
  coalesce(sum(commission) filter(where commission>0 and paid_at is null),0)::text as pending,
  coalesce(sum(score) filter(where rated),0)::int as stars,
  coalesce(sum(returned),0)::int as returned, coalesce(sum(serviced),0)::int as serviced,
  coalesce(sum(completed),0)::int as completed, coalesce(sum(on_time),0)::int as on_time
  from facts group by staff`;

@Injectable()
export class CareReportService {
  constructor(private readonly connection: KnexService) {}
  async read(user: string, query: { month?: string; staff?: string; metric?: string; page?: string }) {
    const date = reviewMonth(query.month);
    const { metric, staff, page = '1' } = query;
    if (staff !== undefined && (typeof staff !== 'string' || !/^\d{1,9}$/.test(staff)))
      invalid('Nhân viên không hợp lệ.');
    if (typeof page !== 'string' || !/^\d{1,5}$/.test(page) || Number(page) < 1)
      invalid('Trang không hợp lệ.');
    if (
      metric !== undefined &&
      (typeof metric !== 'string' || !Object.prototype.hasOwnProperty.call(metrics, metric))
    )
      invalid('Chỉ số không hợp lệ.');
    return this.connection.db.transaction(async (trx) => {
      const { actor, manager, sources } = await access(trx, user);
      const self = manager ? null : actor.logic_user_id;
      const owner = staff === undefined ? null : Number(staff);
      if (!manager && ((owner !== null && owner !== self) || self == null)) throw forbidden();
      const sql = facts(sources);
      const args = [date, date, self, self, owner, owner];
      if (metric) {
        const { rows } = await trx.raw(
          sql +
            ` select id,source,full_name,staff,order_ref,status,stage,approved_at,paid_at,rated_at,amount,commission,
          score,feedback,appointment,created_at,serviced,returned,completed,on_time from facts where ${metrics[metric]}
          order by appointment asc nulls last,created_at desc,id limit 11 offset ?`,
          [...args, (Number(page) - 1) * 10],
        );
        return { items: rows.slice(0, 10), more: rows.length > 10 };
      }
      const { rows } = await trx.raw(sql + totals, args);
      // Group first, never multiply a sale by the number of follow-up entries.
      const { rows: trend } = await trx.raw(
        sql +
          `
        select staff,to_char(stamp at time zone 'Asia/Ho_Chi_Minh','YYYY-MM') as period,
          count(*) filter(where kind='received')::int as received,
          count(*) filter(where kind='approve')::int as won,
          coalesce(sum(amount) filter(where kind='approve'),0)::text as revenue
        from (
          select staff,created_at as stamp,'received' as kind,0 as amount from visible
          union all
          select v.staff,e.created_at,e.action,v.amount from visible v join request_followup_entry e
            on e.followup_id=v.fid and e.action='approve'
        ) ledger cross join bounds
        where stamp >= ((since at time zone 'Asia/Ho_Chi_Minh')-interval '5 month') at time zone 'Asia/Ho_Chi_Minh' and stamp < until
        group by staff,period`,
        args,
      );
      const roster = await salesPeople(trx)
        .modify((q) => {
          if (!manager) q.where('u.id', user);
        })
        .select('u.logic_user_id as staff', 'u.display_name');
      const ids = [
        ...new Set<number>([
          ...roster.map((p: { staff: number }) => p.staff),
          ...rows.map((r: { staff: number }) => r.staff),
        ]),
      ];
      const people = await trx('admin_user')
        .whereIn('logic_user_id', ids)
        .select('logic_user_id', 'display_name');
      const reviews = await trx('care_staff_review as a')
        .join('admin_user as u', 'u.id', 'a.staff_id')
        .join('admin_user as m', 'm.id', 'a.manager_id')
        .where('a.month', date)
        .whereIn('u.logic_user_id', ids)
        .modify((q) => {
          if (!manager) q.where('a.staff_id', user);
        })
        .orderBy('a.revision', 'desc')
        .select(
          'a.revision',
          'a.comment',
          'a.goal',
          'a.reliability',
          'a.resolution',
          'a.communication',
          'a.acknowledged_at',
          'a.created_at',
          'm.display_name as author',
          'u.logic_user_id as staff',
        );
      const byStaff = new Map(rows.map((r: { staff: number }) => [r.staff, r]));
      const names = new Map(people.map((p) => [p.logic_user_id, p.display_name]));
      const eligible = new Set(roster.map((p: { staff: number }) => p.staff));
      return {
        manager,
        trend,
        month: query.month,
        items: ids.map((staff) => ({
          staff,
          name: staff === 0 ? 'Chưa giao' : (names.get(staff) ?? 'Tài khoản cũ'),
          can_review: manager && eligible.has(staff) && actor.logic_user_id !== staff,
          metrics: byStaff.get(staff) ?? {},
          reviews: reviews.filter((r: { staff: number }) => r.staff === staff),
        })),
      };
    });
  }

  async save(user: string, input: Record<string, unknown>) {
    const month = reviewMonth(input.month);
    const staff = integer(input.staff, 1, 2147483647);
    const revision = integer(input.revision, 0, 100000);
    return this.connection.db.transaction(async (trx) => {
      const { manager, actor } = await access(trx, user);
      const acknowledge = input.action === 'acknowledge';
      if (acknowledge ? manager || staff !== actor.logic_user_id : !manager || staff === actor.logic_user_id)
        throw forbidden();
      const target = await salesPeople(trx).where('u.logic_user_id', staff).forShare().first('u.id');
      if (!target) throw forbidden();
      await trx.raw('select pg_advisory_xact_lock(hashtextextended(?,0))', [
        'review:' + target.id + ':' + month,
      ]);
      const key = { month, staff_id: target.id };
      const current = await trx('care_staff_review').where(key).orderBy('revision', 'desc').first();
      if ((current?.revision ?? 0) !== revision) throw conflict();
      if (acknowledge) {
        if (!current) throw conflict();
        await trx('care_staff_review')
          .where({ id: current.id })
          .whereNull('acknowledged_at')
          .update({ acknowledged_at: trx.fn.now() });
      } else {
        if (input.action !== 'publish') invalid('Thao tác không hợp lệ.');
        await trx('care_staff_review').insert({
          ...key,
          revision: revision + 1,
          manager_id: user,
          reliability: integer(input.reliability, 1, 5),
          communication: integer(input.communication, 1, 5),
          resolution: integer(input.resolution, 1, 5),
          comment: field(input.comment, 'Nhập nhận xét cụ thể.'),
          goal: field(input.goal, 'Nhập mục tiêu tiếp theo.', 500),
        });
      }
      return { saved: true };
    });
  }
}
