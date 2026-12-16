exports.up = async function (db) {
  await db.schema.alterTable('operations_notification_recipient', (table) => {
    table.timestamp('email_due');
    table.integer('email_attempts').notNullable().defaultTo(0);
    table.timestamp('emailed_at');
  });
  await db.raw(
    'CREATE INDEX operations_mail_pending ON operations_notification_recipient(email_due) WHERE email_due IS NOT NULL',
  );
  const reviewers = await db('admin_user_role as ur')
    .join('admin_role as r', 'r.id', 'ur.admin_role_id')
    .where('r.code', 'super_admin')
    .pluck('ur.admin_user_id');
  for (const source of ['contact', 'quote']) {
    await db('operations_notification_rule').insert({
      code: source + '_followup_review',
      name: 'Minh chứng cần đối soát',
      source_module: source,
      event_types: JSON.stringify(['followup_review']),
      strategy: 'dispatchers',
      priority: 'action_required',
      recipient_ids: JSON.stringify(reviewers),
      active: true,
    });
  }
};
exports.down = async function (db) {
  const ids = await db('operations_notification_rule')
    .whereIn('code', ['contact_followup_review', 'quote_followup_review'])
    .pluck('id');
  await db('operations_notification').whereIn('rule_id', ids).delete();
  await db('operations_notification_rule').whereIn('id', ids).delete();
  await db.schema.alterTable('operations_notification_recipient', (table) =>
    table.dropColumns('email_due', 'email_attempts', 'emailed_at'),
  );
};
