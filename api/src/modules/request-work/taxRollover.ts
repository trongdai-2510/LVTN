import { createHash } from 'node:crypto';
import type { Knex } from 'knex';
import { field, invalid } from './followupPolicy';
import { lineAmounts, type PriceBasis } from '../../../../shared/quotePricing.cjs';

type Rule = {
  id: number;
  name: string;
  rate: number;
  scheduled_id: number | null;
  scheduled_rate: number | null;
  scheduled_basis: string | null;
  groups: string[];
  categories: string[];
};
type Line = {
  group?: string;
  tax_id?: number;
  quantity: number;
  price: number;
  price_basis?: PriceBasis;
  rate?: number;
};
type OpenQuote = { id: number; lines: Line[]; source: 'contacts' | 'quotes'; request: string };

function date(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^20\d\d-\d\d-\d\d$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    invalid('Kiểm tra ngày của kỳ thuế.');
  return value;
}

// Called under the sales-settings advisory lock. Preview never reserves a tax id.
export async function rollover(trx: Knex.Transaction, user: string, input: Record<string, unknown>) {
  const source = date(input.source),
    ends = date(input.ends);
  const apply = input.kind === 'period_apply';
  const revise = input.revise === true;
  if (apply) await trx.raw('lock table product_category, product_group, product_variant in share mode');
  const {
    rows: [{ today, starts }],
  } = await trx.raw(
    `select d::text as today, greatest(d, ?::date+1)::text as starts
    from (select (now() at time zone 'Asia/Ho_Chi_Minh')::date d) v`,
    [source],
  );
  if (ends < starts) invalid('Ngày cuối kỳ phải từ ' + starts.split('-').reverse().join('/') + '.');
  if (revise && starts <= today) invalid('Không thể sửa kỳ thuế đã có hiệu lực.');
  const { rows: rules }: { rows: Rule[] } = await trx.raw(
    `
    select t.id,t.rate,t.name,n.id scheduled_id,n.rate scheduled_rate,n.basis scheduled_basis,
      array(select g.group_id from sales_tax_group g where g.tax_id=coalesce(n.id,t.id) order by 1) as groups,
      array(select a.category_id from sales_tax_category a join product_category c on c.id=a.category_id
        where a.tax_id=coalesce(n.id,t.id) and a.removed_at is null and c.deleted_at is null order by 1) as categories
    from sales_tax t left join sales_tax n on n.previous_id=t.id
    where t.ends=? and t.starts<=?
      and (case when ? then n.starts=? and n.ends=? else n.id is null end)
    order by t.id`,
    [source, today, revise, starts, ends],
  );
  if (!rules.length) invalid('Kỳ này đã chuyển hoặc không còn quy định để kế thừa.');
  const submitted = input.rates;
  if (
    !submitted ||
    typeof submitted !== 'object' ||
    Array.isArray(submitted) ||
    Object.keys(submitted).length !== rules.length
  )
    invalid('Danh sách quy định đã thay đổi. Mở lại kỳ thuế.');
  const rates = new Map(
    rules.map((rule) => {
      if (revise && (input.baseline as Record<string, number> | undefined)?.[rule.id] !== rule.scheduled_rate)
        invalid('Lịch thuế đã thay đổi. Mở lại để kiểm tra.');
      const rate = (submitted as Record<string, number>)[rule.id];
      if (![0, 5, 8, 10].includes(rate)) invalid('Kiểm tra thuế suất kỳ mới.');
      return [rule.id, rate];
    }),
  );
  const fixed = new Map(rules.flatMap((r) => r.groups.map((id) => [id, r.id] as const)));
  const byCategory = new Map(rules.flatMap((r) => r.categories.map((id) => [id, r.id] as const)));
  const { rows: overlaps } = await trx.raw(
    `select t.id,t.name,t.rate,t.starts<=? as effective,g.group_id,a.category_id from sales_tax t
    left join sales_tax_group g on g.tax_id=t.id
    left join sales_tax_category a on a.tax_id=t.id and a.removed_at is null
    where t.starts<=? and t.ends>=?`,
    [starts, ends, starts],
  );
  const names = new Set(rules.map((r) => r.name));
  const editing = new Set(rules.map((r) => r.scheduled_id));
  const existingGroups = new Map<string, number>();
  const existingCategories = new Map<string, number>();
  for (const row of overlaps) {
    if (editing.has(row.id)) continue;
    if (names.has(row.name) || fixed.has(row.group_id) || byCategory.has(row.category_id))
      invalid('Trùng kỳ đã thiết lập cho ' + row.name + '. Kiểm tra lịch sử áp dụng.');
    if (row.effective && row.group_id) existingGroups.set(row.group_id, row.rate);
    if (row.effective && row.category_id) existingCategories.set(row.category_id, row.rate);
  }
  const { rows: products }: { rows: { id: string; name: string; category_id: string; models: string }[] } =
    await trx.raw(`
    select g.id,g.name,g.category_id, concat_ws(' · ', nullif(g.model_code,''),string_agg(distinct v.model_code, ' · ' order by v.model_code)) models
    from product_group g left join product_variant v on v.product_group_id=g.id and v.deleted_at is null
    where g.deleted_at is null group by g.id order by g.id`);
  const inherited = new Map<string, number>();
  // A mixed quote can include lines that already have a valid rule on the transition date.
  const effectiveRates = new Map<string, number>();
  for (const p of products) {
    const rule = fixed.get(p.id) ?? byCategory.get(p.category_id);
    if (rule && !existingGroups.has(p.id)) inherited.set(p.id, rule);
    const effective =
      existingGroups.get(p.id) ?? (rule ? rates.get(rule) : existingCategories.get(p.category_id));
    if (effective != null) effectiveRates.set(p.id, effective);
  }
  const { rows: open }: { rows: OpenQuote[] } = await trx.raw(`
    select e.id, e.details->'lines' as lines,case when f.quote_id is null then 'contacts' else 'quotes' end as source,
      coalesce(f.quote_id,f.contact_id) as request
    from request_followup f join lateral (
      select id,details from request_followup_entry where action='quote' and followup_id=f.id order by id desc limit 1
    ) e on true
    left join quote_request q on q.id=f.quote_id left join contact_request c on c.id=f.contact_id
    where f.stage='quoted' and f.order_ref is null and q.deleted_at is null and c.deleted_at is null
    order by e.id`);
  const quotes = open
    .filter((q) => Array.isArray(q.lines) && q.lines.some((l) => l.tax_id && rates.has(l.tax_id)))
    .map((q) => {
      let total = 0,
        next = 0,
        missing = false;
      for (const line of q.lines) {
        total += lineAmounts(line).gross;
        const rate = line.group ? effectiveRates.get(line.group) : undefined;
        if (rate == null) missing = true;
        else next += lineAmounts({ ...line, rate }).gross;
      }
      return { id: q.id, request: q.request, source: q.source, total, next: missing ? null : next };
    });
  const snapshot = createHash('sha256')
    .update(JSON.stringify([source, starts, ends, rules, [...rates], products, [...inherited], [...effectiveRates], quotes]))
    .digest('hex');
  if (!apply)
    return {
      starts,
      ends,
      snapshot,
      quotes,
      missing: products.filter((p) => !effectiveRates.has(p.id)).map((p) => ({ id: p.id, models: p.models })),
      items: products.flatMap((p) => {
        const from = inherited.get(p.id);
        return from ? [{ id: p.id, from, models: p.models, category: !fixed.has(p.id) }] : [];
      }),
    };
  if (input.snapshot !== snapshot) invalid('Dữ liệu đã thay đổi. Xem lại danh sách trước khi xác nhận.');
  const basis = field(input.basis, 'Nhập căn cứ cho kỳ mới.', 300);
  for (const r of rules) {
    const rate = rates.get(r.id)!;
    const name = rate === r.rate ? r.name : ('GTGT ' + rate + '% · #' + r.id + ' · ' + r.name).slice(0, 100);
    if (revise) {
      if (r.scheduled_rate === rate) continue;
      const updated = await trx('sales_tax')
        .where({ id: r.scheduled_id, previous_id: r.id, starts, ends })
        .whereRaw("starts > (clock_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date")
        .update({ name, basis, rate });
      if (!updated) invalid('Kỳ thuế đã thay đổi hoặc bắt đầu áp dụng.');
      await trx('audit_log').insert({
        entity_type: 'sales_tax', entity_id: String(r.scheduled_id), actor_id: user, action: 'update',
        old_value: JSON.stringify({ rate: r.scheduled_rate, basis: r.scheduled_basis }),
        new_value: JSON.stringify({ rate, basis }), changed_fields: ['rate', 'basis'],
      });
      continue;
    }
    const [tax] = await trx('sales_tax')
      .insert({ previous_id: r.id, starts, ends, name, basis, rate, created_by: user })
      .returning('id');
    if (r.groups.length)
      await trx('sales_tax_group').insert(r.groups.map((group_id) => ({ tax_id: tax.id, group_id })));
    if (r.categories.length)
      await trx('sales_tax_category').insert(
        r.categories.map((category_id) => ({ tax_id: tax.id, category_id, assigned_by: user })),
      );
  }
}
