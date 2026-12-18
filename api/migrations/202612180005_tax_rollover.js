exports.up = async function (db) {
  await db.raw(`
    alter table sales_tax add column previous_id int unique references sales_tax(id);
    -- Different periods coexist. Reject overlapping assignments even outside the admin form.
    create unique index sales_tax_category_rule on sales_tax_category(category_id,tax_id) where removed_at is null;
    create function prevent_category_period_overlap() returns trigger language plpgsql as $$
    begin
      if new.removed_at is null then
        perform 1 from product_category where id=new.category_id for update;
        if exists (
          select 1 from sales_tax_category a join sales_tax t on t.id=a.tax_id
          join sales_tax n on n.id=new.tax_id
          where a.category_id=new.category_id and a.removed_at is null and a.id<>new.id
            and t.starts<=n.ends and t.ends>=n.starts
        ) then raise exception 'Overlapping category tax periods' using errcode='23P01'; end if;
      end if;
      return new;
    end $$;
    create trigger check_category_period before insert or update of category_id,tax_id,removed_at
      on sales_tax_category for each row execute function prevent_category_period_overlap();
    drop index sales_tax_category_current;
  `);
};

exports.down = async function (db) {
  // Fail safely if any category has more than one period. Never discard a scheduled rule.
  await db.raw(`
    create unique index sales_tax_category_current on sales_tax_category(category_id) where removed_at is null;
    drop trigger check_category_period on sales_tax_category;
    drop function prevent_category_period_overlap();
    drop index sales_tax_category_rule;
    alter table sales_tax drop column previous_id;
  `);
};
