const alerts = ['quote_response', 'commission_paid', 'commission_approved', 'proof_returned'];

exports.up = async function (db) {
  await db.schema.alterTable('request_followup', (t) => {
    t.text('share_hash').unique();
    t.timestamp('share_until');
    t.text('response');
    t.text('response_note');
    t.timestamp('paid_at');
    t.text('receipt').unique();
    t.uuid('paid_by').references('id').inTable('admin_user');
  });
  await db.raw(`alter table request_followup add constraint valid_payout check (
    num_nonnulls(paid_at, receipt, paid_by) = 0 or
    (num_nonnulls(paid_at, receipt, paid_by) = 3 and coalesce(commission,0)>0 and beneficiary is not null)
  )`);
  for (const source of ['contact', 'quote']) {
    await db('operations_notification_rule').insert({
      code: source + '_care_progress',
      name: 'Phản hồi báo giá, minh chứng và hoa hồng',
      source_module: source,
      event_types: JSON.stringify(alerts),
      strategy: 'assignee',
      priority: 'action_required',
      active: true,
    });
  }
};
exports.down = async function (db) {
  const ids = await db('operations_notification_rule')
    .whereIn('code', ['quote_care_progress', 'contact_care_progress'])
    .pluck('id');
  await db('operations_notification').whereIn('rule_id', ids).delete();
  await db('operations_notification_rule').whereIn('id', ids).delete();
  await db.schema.alterTable('request_followup', (t) =>
    t.dropColumns('share_hash', 'share_until', 'response', 'response_note', 'paid_at', 'receipt', 'paid_by'),
  );
};
