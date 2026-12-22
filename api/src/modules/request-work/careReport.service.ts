import { taxWarnings } from './taxCategories';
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
      p.created_at, f.id as fid, f.stage,
      coalesce((allocation.details->>'net')::bigint, f.amount) as amount,
      coalesce(f.tax_amount,(allocation.details->>'tax')::bigint) as tax_amount,
      f.order_ref, f.commission,coalesce(f.paid_amount,f.commission) as paid_value,coalesce(f.net_commission,f.commission) as due_value,
      f.paid_at, f.score, f.feedback, f.rated_at, f.service_kind, f.appointment,
      coalesce(f.beneficiary,p.assigned_to,0) as staff
    from ${source}_request p left join request_followup f on f.${source}_id=p.id
    left join lateral (
      select details from request_followup_entry
      where followup_id=f.id and f.tax_amount is null and f.order_ref is not null and action='allocate_tax'
      order by id desc limit 1
    ) allocation on true
    where not coalesce(f.is_demo,false) and p.deleted_at is null and p.status not in ('spam','invalid')`,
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
    where e.created_at >= v.since and e.created_at < v.until
      and (e.action <> 'approve' or not exists (
        select 1 from request_followup_entry earlier where earlier.followup_id = e.followup_id
          and earlier.action='approve' and earlier.created_at < v.since
      ))
    group by e.followup_id
  ), returns as (
   select r.followup_id,
     sum(r.net) filter(where r.approved_at>=v.since and r.approved_at<v.until) as goods,
     sum(r.gross-r.net) filter(where r.approved_at>=v.since and r.approved_at<v.until) as vat,
     sum(r.adjustment) filter(where r.approved_at>=v.since and r.approved_at<v.until) as reduction,
     sum(greatest(r.gross-coalesce(n.amount+n.tax_amount,0),0)) filter(where r.settled_at>=v.since and r.settled_at<v.until) as refunded,
     sum(least(r.gross,n.amount+n.tax_amount)) filter(where n.id is not null and r.settled_at>=v.since and r.settled_at<v.until) as offset_value,
     sum(greatest(n.amount+n.tax_amount-r.gross,0)) filter(where n.id is not null and r.settled_at>=v.since and r.settled_at<v.until) as extra_paid,
     sum(r.gross) filter(where r.status='settling' and r.settled_at is null) as refund_due,
     sum(r.adjustment) filter(where r.reconciled_at>=v.since and r.reconciled_at<v.until) as reconciled,
     sum(r.adjustment) filter(where r.approved_at>v.paid_at and r.reconciled_at is null) as variance
   from sales_return r join visible v on v.fid=r.followup_id
   left join request_followup n on n.id=r.replacement_id
   group by r.followup_id
  ), facts as (
    select v.*, coalesce(r.goods,0) as goods,coalesce(r.reduction,0) as reduction,
      coalesce(r.extra_paid,0) as extra_paid,coalesce(r.offset_value,0) as offset_value,
      coalesce(r.reconciled,0) as reconciled,
      coalesce(r.refunded,0) as refunded,coalesce(r.refund_due,0) as refund_due,coalesce(r.variance,0) as variance,
      (case when e.won and v.tax_amount is not null then v.amount else 0 end)-coalesce(r.goods,0) as turnover,
      (case when e.won then coalesce(v.tax_amount,0) else 0 end)-coalesce(r.vat,0) as tax,
      (case when e.won then v.commission else 0 end)-coalesce(r.reduction,0) as earnings,
      e.won,e.approved_at,e.lost,e.resolved,e.quoted,e.serviced,e.returned,e.completed,e.on_time,
      v.created_at>=v.since and v.created_at<v.until as received,
      v.rated_at>=v.since and v.rated_at<v.until as rated,
      v.paid_at>=v.since and v.paid_at<v.until as paid,
      v.status in ('new','in_progress') as active,
      v.appointment<now() as overdue,
      v.stage='callback' as callback
    from visible v left join events e on e.followup_id=v.fid left join returns r on r.followup_id=v.fid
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
  revenue: '(won and tax_amount is not null) or goods>0',
  earned: 'won or reduction>0',
  goods: 'goods>0',
  tax: 'tax<>0',
  reduction: 'reduction>0',
  legacy: 'won and tax_amount is null',
  refunded: 'refunded>0',
  offset_value: 'offset_value>0',
  extra_paid: 'extra_paid>0',
  refund_due: 'refund_due>0',
  variance: 'variance>0',
  reconciled: 'reconciled>0',
  pending: 'due_value>0 and paid_at is null',
};
const totals = `select staff,
  ${['received', 'won', 'lost', 'quoted', 'resolved', 'rated', 'low', 'overdue', 'callback', 'active'].map((key) => 'count(*) filter(where ' + metrics[key] + ')::int as ' + key).join(',')},
  coalesce(sum(amount + coalesce(tax_amount,0)) filter(where won),0)::text as approved_value,
  sum(turnover)::text as revenue,sum(goods)::text as goods,sum(tax)::text as tax,sum(reduction)::text as reduction,
  count(*) filter(where won and tax_amount is null)::int as legacy,
  coalesce(sum(amount) filter(where won and tax_amount is null),0)::text as legacy_amount,
  sum(extra_paid)::text as extra_paid,sum(offset_value)::text as offset_value,
  sum(earnings)::text as earned,sum(refunded)::text as refunded,sum(refund_due)::text as refund_due,sum(variance)::text as variance,
  sum(reconciled)::text as reconciled,
  coalesce(sum(paid_value) filter(where paid),0)::text as paid,
  coalesce(sum(due_value) filter(where due_value>0 and paid_at is null),0)::text as pending,
  coalesce(sum(score) filter(where rated),0)::int as stars,
  coalesce(sum(returned),0)::int as returned, coalesce(sum(serviced),0)::int as serviced,
  coalesce(sum(completed),0)::int as completed, coalesce(sum(on_time),0)::int as on_time
  from facts group by staff`;

@Injectable()
export class CareReportService {
  constructor(private readonly connection: KnexService) {}
  async read(user: string, query: { month?: string; staff?: string; metric?: string; page?: string; view?: string }) {
    const date = reviewMonth(query.month);
    const { metric, staff, page = '1' } = query;
    const overview = query.view === 'overview';
    if (query.view !== undefined && !overview) invalid('Chế độ xem không hợp lệ.');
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
      const beneficiary = manager ? owner : self;
      const args = [date, date, self, self, beneficiary, beneficiary];
      if (metric) {
        const { rows } = await trx.raw(
          sql +
            ` select id,source,full_name,staff,order_ref,status,stage,approved_at,paid_at,rated_at,amount,tax_amount,commission,turnover,goods,tax,reduction,refunded,extra_paid,offset_value,refund_due,variance,reconciled,earnings,due_value,paid_value,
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
          coalesce(sum(amount),0)::text as revenue,
          coalesce(sum(approved_value),0)::text as approved_value,
          coalesce(sum(earned),0)::text as earned
        from (
          select staff,created_at as stamp,'received' as kind,0 as amount,0 as approved_value,0 as earned from visible
          union all
          select v.staff,e.approved_at,'approve',case when v.tax_amount is not null then v.amount else 0 end,
            v.amount+coalesce(v.tax_amount,0),v.commission
          from visible v join (
            select followup_id,min(created_at) as approved_at from request_followup_entry
            where action='approve' group by followup_id
          ) e on e.followup_id=v.fid
          union all
          select v.staff,r.approved_at,'return',-r.net,0,-r.adjustment from visible v join sales_return r on r.followup_id=v.fid and r.approved_at is not null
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
        .whereIn('a.month', overview ? [date] : [date, trx.raw("(?::date - interval '1 month')::date", [date])])
        .whereIn('u.logic_user_id', ids)
        .modify((q) => {
          if (!manager) q.where('a.staff_id', user);
        })
        .orderBy('a.revision', 'desc')
        .select(
          'a.revision',
          trx.raw('a.month = ?::date as current_period', [date]),
          ...(overview ? [] : ['a.comment', 'a.goal', 'a.created_at', 'm.display_name as author']),
          'a.reliability',
          'a.resolution',
          'a.communication',
          'a.acknowledged_at',
          'u.logic_user_id as staff',
        )
        .modify(q => { if (overview) q.distinctOn('a.staff_id').clearOrder().orderBy('a.staff_id').orderBy('a.revision','desc'); });
      const grouped = new Map<number, typeof reviews>();
      const goals = new Map<number, string>();
      for (const row of reviews) {
        const { current_period, ...review } = row;
        if (current_period) {
          if (!grouped.has(row.staff)) grouped.set(row.staff, []);
          grouped.get(row.staff)!.push(review);
        } else if (!goals.has(row.staff)) goals.set(row.staff, row.goal);
      }
      const byStaff = new Map(rows.map((r: { staff: number }) => [r.staff, r]));
      const names = new Map(people.map((p) => [p.logic_user_id, p.display_name]));
      const eligible = new Set(roster.map((p: { staff: number }) => p.staff));
      return {
        manager,
        warnings: manager && !overview ? await taxWarnings(trx) : [],
        trend,
        month: query.month,
        items: ids.map((staff) => ({
          staff,
          name: staff === 0 ? 'Chưa giao' : (names.get(staff) ?? 'Tài khoản cũ'),
          can_review: manager && eligible.has(staff) && actor.logic_user_id !== staff,
          metrics: byStaff.get(staff) ?? {},
          reviews: grouped.get(staff) ?? [],
          previous_goal: goals.get(staff),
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
