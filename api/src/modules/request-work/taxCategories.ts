import type { Knex } from 'knex';
import { invalid } from './followupPolicy';

const today = "(now() at time zone 'Asia/Ho_Chi_Minh')::date";
export async function taxWarnings(trx: Knex.Transaction) {
  const { rows } = await trx.raw(`
    select t.name,t.rate,t.ends::text,t.ends-${today} as days
    from sales_tax t where ${today} between t.starts and t.ends
    and t.ends < ${today}+31 and not exists(select 1 from sales_tax n where n.previous_id=t.id) order by t.ends,t.id
  `);
  return rows;
}

// One category per product group. A specific product rule always wins.
export async function categoryList(trx: Knex.Transaction) {
  const { rows } = await trx.raw(`
    with fixed as (
      select g.group_id from sales_tax_group g join sales_tax t on t.id=g.tax_id
      where ${today} between t.starts and t.ends
    )
    select c.id,c.name,coalesce(p.name,'Khác') as parent, p.id as parent_id,
      t.id as tax_id, a.id as revision,count(g.id)::int as size,count(f.group_id)::int as exceptions,
      md5(coalesce(string_agg(g.id::text,',' order by g.id) filter(where f.group_id is null),'')) as snapshot
    from product_category c
    left join product_category p on p.id=c.parent_id
    left join product_group g on g.category_id=c.id and g.deleted_at is null
    left join fixed f on f.group_id=g.id
    left join (sales_tax_category a join sales_tax t on t.id=a.tax_id and ${today} between t.starts and t.ends)
      on a.category_id=c.id and a.removed_at is null
    where c.deleted_at is null
    group by c.id,p.id,t.id,a.id
    having count(g.id)>0 or a.id is not null or c.parent_id is not null
    order by p.name,c.name,c.id
  `);
  return rows as {
    id: string;
    name: string;
    parent: string;
    parent_id: string | null;
    size: number;
    exceptions: number;
    tax_id: number | null;
    revision: number | null;
    snapshot: string;
  }[];
}

export async function assignCategories(trx: Knex.Transaction, user: string, input: Record<string, unknown>) {
  const items = input.categories;
  if (!Array.isArray(items) || !items.length || items.length > 1000) invalid('Chọn danh mục cần cập nhật.');
  const tax = input.tax_id;
  if (tax !== null) {
    if (
      typeof tax !== 'number' ||
      !Number.isSafeInteger(tax) ||
      !(await trx('sales_tax as t')
        .where('t.id', tax)
        .whereRaw(`${today} between t.starts and t.ends`)
        .whereNotExists(trx('sales_tax_group as g').whereRaw('g.tax_id=t.id'))
        .first())
    )
      invalid('Chọn một mức dùng chung còn hiệu lực.');
  }
  const current = new Map((await categoryList(trx)).map((c) => [c.id, c] as const));
  const ids = new Set<string>();
  for (const item of items) {
    const c = current.get(item?.id);
    if (
      !c ||
      ids.has(c.id) ||
      c.revision !== item.revision ||
      c.snapshot !== item.snapshot ||
      c.tax_id !== item.tax_id
    )
      invalid('Danh mục hoặc thuế đã thay đổi. Mở lại để xem số lượng mới.');
    if (c.tax_id === tax) invalid('Danh mục đã áp dụng mức này.');
    ids.add(c.id);
  }
  await trx('sales_tax_category')
    .whereIn(
      'id',
      items.map((item) => item.revision).filter((id) => id != null),
    )
    .whereNull('removed_at')
    .update({ removed_at: trx.fn.now(), removed_by: user });
  if (tax !== null)
    await trx('sales_tax_category').insert(
      [...ids].map((category_id) => ({ category_id, tax_id: tax, assigned_by: user })),
    );
}
