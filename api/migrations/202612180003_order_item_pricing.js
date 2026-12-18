exports.up = (db) =>
  db.raw(`
  alter table sales_order_item
    add column price_basis text not null default 'gross',
    add column gross bigint,
    add constraint order_item_amounts check (
      (price_basis = 'gross' and (gross is null or gross = price * quantity))
      or (price_basis = 'net' and gross is not null and net = price * quantity and gross >= net)
    );
`);

exports.down = (db) =>
  db.raw(`
  lock table sales_order_item in access exclusive mode;
  do $$ begin
    if exists (select 1 from sales_order_item where price_basis = 'net') then
      raise exception 'Cannot discard pre-tax order prices';
    end if;
  end $$;
  alter table sales_order_item drop constraint order_item_amounts, drop column gross, drop column price_basis;
`);
