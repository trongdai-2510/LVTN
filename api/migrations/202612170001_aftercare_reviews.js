exports.up = async function (db) {
  await db.schema.alterTable('request_followup', (t) => {
    t.text('service_kind');
    t.timestamp('serviced_at');
    t.index(['stage', 'serviced_at']);
  });
  await db.schema.createTable('care_staff_review', (t) => {
    t.bigIncrements('id');
    t.uuid('staff_id').notNullable().references('id').inTable('admin_user');
    t.uuid('manager_id').notNullable().references('id').inTable('admin_user');
    t.date('month').notNullable();
    t.integer('revision').notNullable();
    t.integer('communication').notNullable();
    t.integer('reliability').notNullable();
    t.integer('resolution').notNullable();
    t.text('comment').notNullable();
    t.text('goal').notNullable();
    t.timestamp('created_at').notNullable().defaultTo(db.fn.now());
    t.timestamp('acknowledged_at');
    t.unique(['month', 'staff_id', 'revision']);
    t.check(
      'staff_id <> manager_id AND revision > 0 AND communication BETWEEN 1 AND 5 AND reliability BETWEEN 1 AND 5 AND resolution BETWEEN 1 AND 5',
    );
  });
};
exports.down = async function (db) {
  if (await db('request_followup').whereNotNull('service_kind').first('id'))
    throw Error('Close open aftercare cases before rollback');
  await db.schema.dropTable('care_staff_review');
  await db.schema.alterTable('request_followup', (t) => t.dropColumns('service_kind', 'serviced_at'));
};
