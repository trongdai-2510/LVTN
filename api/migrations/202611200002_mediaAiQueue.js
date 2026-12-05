exports.up = async function (knex) {
  await knex.schema.createTable('media_analysis_revision', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('item_id').notNullable().references('id').inTable('media_intake_item').onDelete('CASCADE');
    t.jsonb('analysis').notNullable();
    t.string('provenance', 80).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['item_id', 'created_at']);
  });
  await knex.raw("INSERT INTO media_analysis_revision(item_id, analysis, provenance) SELECT id, local_analysis, 'legacy-preserved' FROM media_intake_item WHERE local_analysis IS NOT NULL");
  await knex.schema.createTable('media_ai_job', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('batch_id').notNullable().references('id').inTable('media_intake_batch').onDelete('CASCADE');
    t.uuid('item_id').notNullable().references('id').inTable('media_intake_item').onDelete('CASCADE');
    t.uuid('actor_id').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.uuid('request_key').notNullable();
    t.string('status', 16).notNullable().defaultTo('queued');
    t.integer('attempt').notNullable().defaultTo(1);
    t.string('error_code', 80).nullable();
    t.uuid('lease').nullable();
    t.timestamp('started_at', { useTz: true }).nullable();
    t.timestamp('finished_at', { useTz: true }).nullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['actor_id', 'request_key']);
    t.check("status IN ('queued','running','completed','failed','cancelled')");
    t.index(['batch_id', 'actor_id', 'created_at']);
    t.index(['status', 'created_at']);
  });
};
exports.down = async function (knex) {
  await knex.schema.dropTableIfExists('media_ai_job');
  await knex.schema.dropTableIfExists('media_analysis_revision');
};
