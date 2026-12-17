exports.up = async function(knex) {
  await knex.schema.createTable('page_content_change', table => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('page_content_id').notNullable().references('id').inTable('page_content');
    table.uuid('actor_id').notNullable().references('id').inTable('admin_user');
    table.string('status', 24).notNullable().defaultTo('pending_review');
    table.string('base_fingerprint', 64).notNullable();
    table.jsonb('before_data').notNullable();
    table.jsonb('patch').notNullable();
    table.uuid('reviewed_by').nullable().references('id').inTable('admin_user');
    table.text('reason').nullable();
    table.timestamp('created_at', {useTz:true}).notNullable().defaultTo(knex.fn.now());
    table.timestamp('reviewed_at', {useTz:true}).nullable();
    table.index(['page_content_id','status','created_at']);
  });
  await knex.raw("ALTER TABLE page_content_change ADD CONSTRAINT page_content_change_status CHECK (status IN ('pending_review','approved','rejected'))");
};
exports.down = async function(knex) { await knex.schema.dropTable('page_content_change'); };
