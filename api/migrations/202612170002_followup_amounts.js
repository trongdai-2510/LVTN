exports.up = async function (db) {
  await db.raw(`
    create unique index request_followup_financial_event
      on request_followup_entry(followup_id,action) where action in ('approve','payout');
    alter table request_followup add constraint request_followup_money check (
      (commission is null and rate_bp is null) or
      (commission is not null and rate_bp is not null and amount is not null
       and amount>0 and beneficiary is not null and order_ref is not null
       and rate_bp between 0 and 10000
       and commission=round(amount::numeric*rate_bp/10000))
    );
  `);
};
exports.down = async function (db) {
  await db.raw(
    'alter table request_followup drop constraint request_followup_money; drop index request_followup_financial_event',
  );
};
