import { rollover } from './taxRollover';
import { assignCategories, categoryList, taxWarnings } from './taxCategories';
import { lineAmounts, type PriceBasis } from '../../../../shared/quotePricing.cjs';
import type { Knex } from 'knex';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { field, integer, invalid } from './followupPolicy';
import { requestError } from './requestWorkPolicy';

type Tier = { minimum: number; bp: number };
export type Policy = { id: number; tiers: Tier[]; discount_bp: number; hold_days: number; retier: boolean };
export function rateFor(policy: Policy, net: number) {
  return policy.tiers.reduce((rate, tier) => (net >= tier.minimum ? tier.bp : rate), 0);
}
export function commission(net: number, bp: number) {
  return Number((BigInt(net) * BigInt(bp) + 5000n) / 10000n);
}
export function currentPolicy(trx: Knex.Transaction) {
  return trx('sales_policy')
    .where('starts_at', '<=', trx.fn.now())
    .orderBy('starts_at', 'desc')
    .first<Policy | undefined>();
}
export async function activeTaxes(trx: Knex.Transaction) {
  const { rows } = await trx.raw(`
    with active as (
      select id,name,rate from sales_tax
      where (now() at time zone 'Asia/Ho_Chi_Minh')::date between starts and ends
    ), explicit_groups as (
      select g.* from sales_tax_group g join active t on t.id=g.tax_id
    ), assigned as (
      select tax_id,group_id from explicit_groups
      union all
      select a.tax_id,g.id from sales_tax_category a
      join product_group g on g.category_id=a.category_id
      join product_category c on c.id=a.category_id
      where a.removed_at is null and c.deleted_at is null and g.deleted_at is null
        and not exists(select 1 from explicit_groups e where e.group_id=g.id)
    )
    select t.id,t.name,t.rate,not exists(select 1 from explicit_groups e where e.tax_id=t.id) as common,
      coalesce(array_agg(g.group_id order by g.group_id) filter(where g.group_id is not null),'{}') as groups
    from active t left join assigned g on g.tax_id=t.id
    group by t.id,t.name,t.rate order by t.id desc
  `);
  return rows as { id: number; name: string; rate: number; groups: string[]; common: boolean }[];
}
export async function salesSettings(
  trx: Knex.Transaction,
  user: string,
  input?: Record<string, unknown>,
  taxOnly = false,
) {
  const actor = await authorizeEffectiveActor(trx, user, []);
  const manager = actor.roles.includes('super_admin');
  if (!manager && (input || !actor.roles.includes('product_admin')))
    throw requestError('SALES_DENIED', 'Không có quyền quản lý chính sách.', 403);
  if (!manager || taxOnly) return { taxes: await activeTaxes(trx) };
  if (input) {
    await trx.raw('select pg_advisory_xact_lock(26121801)');
    if (input.kind === 'groups') {
      const ids = input.groups;
      if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some((id) => typeof id !== 'string'))
        invalid('Chọn từ 1 đến 500 nhóm sản phẩm.');
      const active = await activeTaxes(trx);
      const preset = active.find((t) => t.common && t.id === input?.tax_id);
      if (!preset) invalid('Mức thuế không còn hiệu lực. Mở lại để kiểm tra.');
      const selected = new Set(ids);
      if (active.some((t) => t.groups.some((id) => selected.has(id))))
        invalid('Có sản phẩm đã được phân loại. Mở lại để kiểm tra.');
      const rule = await trx('sales_tax')
        .where('id', preset.id)
        .select('basis', trx.raw("ends::text, (now() at time zone 'Asia/Ho_Chi_Minh')::date::text as today"))
        .first();
      input = {
        kind: 'tax',
        rate: preset.rate,
        groups: ids,
        basis: rule.basis,
        starts: rule.today,
        ends: rule.ends,
        name: preset.name.slice(0, 54) + ' · ' + ids.length + ' nhóm · ' + ids[0].slice(0, 8),
      };
    }
    if (input.kind === 'period_preview') return rollover(trx, user, input);
    if (input.kind === 'period_apply') await rollover(trx, user, input);
    else if (input.kind === 'categories') await assignCategories(trx, user, input);
    else if (input.kind === 'tax') {
      const starts = field(input.starts, 'Chọn ngày bắt đầu.', 10),
        ends = field(input.ends, 'Chọn ngày kết thúc.', 10);
      for (const v of [starts, ends])
        if (
          !/^20\d\d-\d\d-\d\d$/.test(v) ||
          !Number.isFinite(Date.parse(v)) ||
          new Date(v).toISOString().slice(0, 10) !== v
        )
          invalid('Ngày chưa hợp lệ.');
      const rate = integer(input.rate, 0, 10);
      if (![0, 5, 8, 10].includes(rate) || ends < starts)
        invalid('Kiểm tra thuế suất và thời gian hiệu lực.');
      const name = field(input.name, 'Nhập nhóm thuế.', 100);
      if (
        await trx('sales_tax').where({ name }).where('ends', '>=', starts).where('starts', '<=', ends).first()
      )
        invalid('Nhóm thuế này đã có quy định trong khoảng đã chọn.');
      const groups = input.groups;
      if (
        !Array.isArray(groups) ||
        groups.length > 500 ||
        groups.some((g) => typeof g !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(g))
      )
        invalid('Chọn lại nhóm sản phẩm.');
      if (groups.length) {
        if (
          (await trx('product_group').whereIn('id', groups).whereNull('deleted_at').pluck('id')).length !==
          groups.length
        )
          invalid('Nhóm sản phẩm không hợp lệ.');
        if (
          await trx('sales_tax_group as g')
            .join('sales_tax as t', 'g.tax_id', 't.id')
            .whereIn('g.group_id', groups)
            .where('t.ends', '>=', starts)
            .where('t.starts', '<=', ends)
            .first()
        )
          invalid('Sản phẩm đã có mức thuế trong thời gian này.');
      }
      const [tax] = await trx('sales_tax')
        .insert({
          name,
          starts,
          ends,
          rate,
          basis: field(input.basis, 'Nhập căn cứ áp dụng.', 300),
          created_by: user,
        })
        .returning('id');
      if (groups.length)
        await trx('sales_tax_group').insert(groups.map((group_id) => ({ group_id, tax_id: tax.id })));
    } else if (input.kind === 'commission') {
      if (input.previous !== undefined && Number(input.previous) !== ((await currentPolicy(trx))?.id ?? 0))
        invalid('Đã có chính sách mới. Mở lại để kiểm tra.');
      if (
        !Array.isArray(input.tiers) ||
        !input.tiers.length ||
        input.tiers.length > 30 ||
        typeof input.retier !== 'boolean'
      )
        invalid('Kiểm tra các bậc hoa hồng.');
      let previous = -1,
        previousRate = 0;
      const tiers = input.tiers.map((t, i) => {
        const minimum = integer(t?.minimum, 0, 1e12),
          bp = integer(t?.bp, 0, 10000);
        if ((!i && minimum !== 0) || minimum <= previous || bp < previousRate)
          invalid('Bắt đầu từ 0 đồng, tăng dần mốc và không giảm tỷ lệ.');
        previous = minimum;
        previousRate = bp;
        return { minimum, bp };
      });
      const start = input.starts_at ? new Date(field(input.starts_at, 'Chọn giờ áp dụng.', 40)) : null;
      if (
        start &&
        (!Number.isFinite(+start) ||
          +start <= Date.now() ||
          (await trx('sales_policy').where('starts_at', start).first()))
      )
        invalid('Chọn thời điểm trong tương lai chưa có lịch áp dụng.');
      await trx('sales_policy').insert({
        tiers: JSON.stringify(tiers),
        created_by: user,
        starts_at: start ?? trx.fn.now(),
        retier: input.retier,
        hold_days: integer(input.hold_days, 0, 365),
        discount_bp: integer(input.discount_bp, 0, 10000),
      });
    } else invalid('Chính sách không hợp lệ.');
  }
  const history = await trx('sales_policy as s')
    .join('admin_user as u', 'u.id', 's.created_by')
    .orderBy('starts_at', 'desc')
    .select('s.*', 'u.display_name');
  const taxes = await trx('sales_tax as t')
    .leftJoin('sales_tax_group as g', 'g.tax_id', 't.id')
    .leftJoin('product_group as p', 'p.id', 'g.group_id')
    .join('admin_user as u', 'u.id', 't.created_by')
    .groupBy('t.id', 'u.display_name')
    .orderBy('t.id', 'desc')
    .select(
      't.id',
      't.name',
      't.rate',
      't.basis',
      't.previous_id',
      'u.display_name',
      trx.raw(
        "starts::text, ends::text, count(g.group_id)::int as product_count, string_agg(p.name, E'\\n' order by p.name) as products",
      ),
    );
  return {
    history,
    scheduled: (await trx.raw(`
      with dates as (
        select distinct starts as day from sales_tax
        where previous_id is not null and starts > (now() at time zone 'Asia/Ho_Chi_Minh')::date
      ), rules as (
        select d.day,t.id from dates d join sales_tax t on d.day between t.starts and t.ends
      ), covered as (
        select r.day,s.group_id from rules r join sales_tax_group s on s.tax_id=r.id
        union
        select r.day,g.id from rules r join sales_tax_category a on a.tax_id=r.id
          join product_category c on c.id=a.category_id and c.deleted_at is null
          join product_group g on g.category_id=c.id where a.removed_at is null
      )
      select d.day::text as starts,count(x.group_id)::int as covered,
        (count(g.id)-count(x.group_id))::int as missing
      from dates d left join product_group g on g.deleted_at is null
      left join covered x on x.day=d.day and x.group_id=g.id group by d.day order by d.day
    `)).rows,
    today: (await trx.raw("select (now() at time zone 'Asia/Ho_Chi_Minh')::date::text as day")).rows[0].day,
    taxes,
    categories: await categoryList(trx),
    warnings: await taxWarnings(trx),
    current: (await currentPolicy(trx))?.id,
    groups: await trx('product_group as p')
      .whereNull('p.deleted_at')
      .orderBy('p.name')
      .select(
        'p.id',
        'p.name',
        'p.category_id',
        trx.raw(`coalesce(nullif(trim(p.model_code), ''), (
          select v.model_code from product_variant v
          where v.product_group_id=p.id and v.deleted_at is null and nullif(trim(v.model_code),'') is not null
          order by v.id limit 1
        )) as model_code`),
        trx.raw(`array(select distinct trim(v.model_code) from product_variant v
          where v.product_group_id=p.id and v.deleted_at is null and nullif(trim(v.model_code),'') is not null
          order by 1) as models`),
        trx.raw(
          `(select g.tax_id from sales_tax_group g join sales_tax t on t.id=g.tax_id where g.group_id=p.id and (now() at time zone 'Asia/Ho_Chi_Minh')::date between t.starts and t.ends) as fixed_id`,
        ),
      ),
  };
}

type TaxLine = {
  price_basis?: PriceBasis;
  price: number;
  quantity: number;
  tax_id?: number;
  rate?: number;
  group?: string;
};
export function breakdown(lines: TaxLine[]) {
  const taxes: Record<string, number> = {};
  let total = 0,
    net = 0;
  for (const l of lines) {
    const { gross, net: before } = lineAmounts(l);
    total += gross;
    if (l.rate == null) continue;
    net += before;
    taxes[l.rate] = (taxes[l.rate] ?? 0) + gross - before;
  }
  if (total > 1_000_000_000_000) invalid('Tổng sau thuế vượt một nghìn tỷ đồng.');
  return { net, taxes, total };
}
export async function checkTaxes(trx: Knex.Transaction, lines: TaxLine[]) {
  const taxes = await activeTaxes(trx);
  if (
    lines.some((l) => {
      const fixed = taxes.find((t) => l.group && t.groups.includes(l.group));
      return !taxes.some(
        (t) => t.id === l.tax_id && t.rate === l.rate && (l.group ? fixed?.id === t.id : t.common),
      );
    })
  )
    invalid('Thuế suất chưa được xác nhận hoặc đã hết hiệu lực. Lập lại báo giá.');
}
export async function recordOrder(trx: Knex.Transaction, id: string, lines: (TaxLine & { name: string })[]) {
  await checkTaxes(trx, lines);
  const policy = await currentPolicy(trx);
  if (!policy) invalid('Cần Super Admin ban hành chính sách hoa hồng trước khi chốt.');
  const items = lines
    .filter((l) => l.quantity)
    .map((l) => {
      const { net, gross } = lineAmounts(l);
      return {
        followup_id: id,
        quantity: l.quantity,
        name: l.name,
        price: l.price,
        tax_id: l.tax_id,
        price_basis: l.price_basis ?? 'gross',
        net,
        gross,
      };
    });
  await trx('sales_order_item').insert(items);
  const { total, net } = breakdown(lines);
  return { sales_policy_id: policy.id, tax_amount: total - net, amount: net };
}
