exports.up = async function (db) {
  const managers = await db('admin_user_role as ur')
    .join('admin_role as r', 'r.id', 'ur.admin_role_id')
    .where('r.code', 'super_admin')
    .pluck('ur.admin_user_id');
  for (const source of ['contact', 'quote']) {
    const events = JSON.stringify(['followup_callback', 'followup_due']);
    await db('operations_notification_rule').insert([
      {
        code: source + '_care_staff',
        name: 'Nhắc hẹn và gọi lại',
        source_module: source,
        event_types: events,
        strategy: 'assignee',
        active: true,
        priority: 'action_required',
        recipient_ids: '[]',
      },
      {
        code: source + '_care_dispatch',
        name: 'Tiếp nhận và theo dõi chăm sóc',
        source_module: source,
        event_types: JSON.stringify(['created', 'followup_callback', 'followup_due']),
        strategy: 'dispatchers',
        active: true,
        priority: 'action_required',
        recipient_ids: JSON.stringify(managers),
      },
    ]);
  }
};
exports.down = async function (db) {
  const ids = await db('operations_notification_rule')
    .whereIn('code', [
      'contact_care_staff',
      'contact_care_dispatch',
      'quote_care_staff',
      'quote_care_dispatch',
    ])
    .pluck('id');
  await db('operations_notification').whereIn('rule_id', ids).delete();
  await db('operations_notification_rule').whereIn('id', ids).delete();
};
