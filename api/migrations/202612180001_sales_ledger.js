exports.up = async function (db) {
  await db.raw(`
    create table sales_policy (
      id serial primary key, created_by uuid not null references admin_user,
      created_at timestamptz not null default now(), starts_at timestamptz not null unique,
      discount_bp int not null check(discount_bp between 0 and 10000),
      hold_days int not null check(hold_days between 0 and 365),
      retier boolean not null, tiers jsonb not null
    );
    create table sales_tax (
      id serial primary key, name text not null, basis text not null, rate int not null check(rate in (0,5,8,10)),
      starts date not null, ends date not null check(ends>=starts),
      created_by uuid not null references admin_user, created_at timestamptz not null default now(),
      unique(name,starts)
    );
    create table sales_tax_group (
      group_id uuid references product_group on delete cascade, tax_id int references sales_tax,
      primary key(group_id,tax_id)
    );
    alter table request_followup
      add column sales_policy_id int references sales_policy,
      add column tax_amount bigint check(tax_amount>=0),
      add column price_review boolean not null default false,
      add column payout_after timestamptz,
      add column paid_amount bigint check(paid_amount>0 and paid_amount<=commission),
      add column net_commission bigint check(net_commission between 0 and commission);
    create table sales_order_item (
      id serial primary key, followup_id uuid not null references request_followup,
      name text not null, quantity int not null check(quantity>0), price bigint not null check(price>0),
      tax_id int not null references sales_tax, net bigint not null check(net>0 and net<=quantity*price),
      returned int not null default 0 check(returned between 0 and quantity)
    );
    create index on sales_order_item(followup_id);
    create table sales_return (
      id serial primary key, followup_id uuid not null references request_followup,
      created_by uuid not null references admin_user, created_at timestamptz not null default now(),
      reason text not null, kind text not null check(kind in ('refund','exchange','replace')),
      status text not null check(status in ('requested','receiving','inspected','settling','handover','closed','rejected')),
      approved_at timestamptz, approved_by uuid references admin_user,
      gross bigint check(gross>=0), net bigint check(net between 0 and gross), adjustment bigint check(adjustment>=0),
      invoice text, correction text unique, settlement text unique, replacement_id uuid unique references request_followup,
      settled_at timestamptz, reconciled_at timestamptz,
      check(replacement_id<>followup_id)
    );
    create unique index sales_one_open_return on sales_return(followup_id) where status not in ('closed','rejected');
    create index on sales_return(followup_id,approved_at);
    create table sales_return_item (
      return_id int references sales_return, item_id int references sales_order_item,
      requested int not null check(requested>0), received int check(received between 0 and requested),
      accepted int check(accepted between 0 and received), primary key(return_id,item_id)
    );
    create table sales_document (
      return_id int primary key references sales_return, format text not null check(format in ('pdf','xml')), content bytea not null
    );
  `);
};
exports.down = async function (db) {
  if(await db('sales_policy').first() || await db('sales_tax').first()) throw Error('Đã có chính sách kinh doanh. Giữ lại lịch sử giao dịch.');
  await db.raw(`
    drop table sales_document,sales_return_item,sales_return,sales_order_item;
    alter table request_followup drop column sales_policy_id,drop column tax_amount,drop column price_review,
      drop column payout_after,drop column paid_amount,drop column net_commission;
    drop table sales_tax_group,sales_tax,sales_policy;
  `);
};
