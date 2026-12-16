exports.up = async function (db) {
  for (const source of ['contact', 'quote']) {
    await db('operations_notification_rule').insert({
      code: source + '_followup',
      name: 'Kết quả chăm sóc hồ sơ được giao',
      source_module: source,
      event_types: JSON.stringify(['followup_updated']),
      strategy: 'assignee',
      priority: 'action_required',
      active: true,
    });
  }
  await db.schema.createTable('request_followup', (table) => {
    table.uuid('id').primary().defaultTo(db.raw('gen_random_uuid()'));
    for (const source of ['contact', 'quote'])
      table
        .uuid(source + '_id')
        .unique()
        .references('id')
        .inTable(source + '_request')
        .onDelete('CASCADE');
    table.integer('version').notNullable().defaultTo(0);
    table.text('stage').notNullable().defaultTo('open');
    table.timestamp('appointment').nullable();
    table.text('next_step');
    table.text('order_ref').unique();
    table.integer('beneficiary');
    table.bigInteger('amount');
    table.integer('rate_bp');
    table.bigInteger('commission');
    table.text('token_hash').unique();
    table.timestamp('expires_at');
    table.integer('score');
    table.boolean('callback');
    table.text('feedback');
    table.timestamp('rated_at');
    table.index(['stage', 'appointment']);
  });
  await db.raw('ALTER TABLE request_followup ADD CHECK (num_nonnulls(contact_id,quote_id)=1)');
  await db.schema.createTable('request_followup_entry', (table) => {
    table.bigIncrements('id');
    table.uuid('followup_id').notNullable().references('id').inTable('request_followup').onDelete('CASCADE');
    table.text('action').notNullable();
    table.jsonb('details').notNullable();
    table.uuid('actor_id').references('id').inTable('admin_user');
    table.timestamp('created_at').notNullable().defaultTo(db.fn.now());
    table.index(['followup_id', 'id']);
  });
  await db.schema.createTable('request_followup_proof', (table) => {
    table
      .bigInteger('entry_id')
      .primary()
      .references('id')
      .inTable('request_followup_entry')
      .onDelete('CASCADE');
    table.binary('image').notNullable();
  });
};
exports.down = async function (db) {
  const rules = await db('operations_notification_rule')
    .whereIn('code', ['contact_followup', 'quote_followup'])
    .pluck('id');
  await db('operations_notification').whereIn('rule_id', rules).delete();
  await db('operations_notification_rule').whereIn('id', rules).delete();
  for (const table of ['request_followup_proof', 'request_followup_entry', 'request_followup'])
    await db.schema.dropTable(table);
};
