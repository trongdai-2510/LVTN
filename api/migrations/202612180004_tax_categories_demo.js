exports.up = async function (db) {
  await db.raw(`
    create table sales_tax_category (
      id serial primary key,
      category_id uuid not null references product_category,
      tax_id int not null references sales_tax,
      assigned_by uuid not null references admin_user,
      assigned_at timestamptz not null default now(),
      removed_at timestamptz,
      removed_by uuid references admin_user
    );
    create unique index sales_tax_category_current on sales_tax_category(category_id) where removed_at is null;
    alter table request_followup add column is_demo boolean not null default false;
    update request_followup set is_demo=true where order_ref like 'DEMO-%' and paid_at is null;
    alter table request_followup add constraint demo_no_payout check(not is_demo or (paid_at is null and paid_amount is null));
  `);
};

exports.down = async function (db) {
  await db.raw(`
    drop table sales_tax_category;
    alter table request_followup drop column is_demo;
  `);
};
