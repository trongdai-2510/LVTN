exports.up = async function(knex) {
  await knex.raw("ALTER TABLE nia_workflow DROP CONSTRAINT IF EXISTS nia_workflow_status_check");
  // The original Knex check uses a generated name; locate it without assuming its suffix.
  const checks = await knex.raw("SELECT conname FROM pg_constraint WHERE conrelid='nia_workflow'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%status%'");
  for (const row of checks.rows) await knex.raw('ALTER TABLE nia_workflow DROP CONSTRAINT ??', [row.conname]);
  await knex.schema.alterTable('nia_workflow', t => {
    t.jsonb('plan').nullable(); t.jsonb('checkpoint').notNullable().defaultTo('{}');
    t.string('profile',16).notNullable().defaultTo('quick');
    t.timestamp('heartbeat_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
    t.integer('resume_count').notNullable().defaultTo(0);
    t.uuid('lease_id').notNullable().defaultTo(knex.raw('gen_random_uuid()'));
    t.check("status IN ('running','completed','awaiting_confirmation','failed','cancelled','paused','partial')", [], 'nia_workflow_agent_status_check');
  });
  await knex.schema.createTable('nia_ai_call', t => {
    t.uuid('id').primary(); t.uuid('actor_id').nullable().references('id').inTable('admin_user');
    t.uuid('workflow_id').nullable().references('id').inTable('nia_workflow').onDelete('SET NULL');
    t.string('model',160).notNullable(); t.string('status',16).notNullable();
    t.integer('reserved_tokens').notNullable(); t.integer('input_tokens').nullable(); t.integer('output_tokens').nullable();
    t.string('error_code',80).nullable(); t.integer('duration_ms').nullable();
    t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
    t.timestamp('finished_at',{useTz:true}).nullable(); t.index(['actor_id','created_at']); t.index('created_at');
  });
  await knex.schema.alterTable('nia_tool_execution', t => {
    t.string('call_id',160).nullable(); t.jsonb('output').nullable(); t.unique(['workflow_id','call_id']);
  });
  await knex.schema.createTable('nia_memory', t => {
    t.uuid('id').primary(); t.uuid('owner_id').notNullable().references('id').inTable('admin_user');
    t.string('title',160).notNullable(); t.text('body').notNullable(); t.jsonb('sources').notNullable();
    t.integer('version').notNullable().defaultTo(1); t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
    t.timestamp('expires_at',{useTz:true}).notNullable(); t.timestamp('revoked_at',{useTz:true}).nullable();
    t.index(['owner_id','expires_at']);
  });
};
exports.down = async function(knex) {
  const name=(await knex.raw('select current_database() as name')).rows[0].name;
  if(!/_qa_nia_\d{13}$/.test(name)) throw new Error('NIA history rollback is allowed only in isolated QA. Restore an approved backup for operational recovery.');
  await knex.schema.dropTable('nia_memory'); await knex.schema.dropTable('nia_ai_call');
  await knex.schema.alterTable('nia_tool_execution',t=>{t.dropUnique(['workflow_id','call_id']);t.dropColumn('call_id');t.dropColumn('output');});
  await knex.raw('ALTER TABLE nia_workflow DROP CONSTRAINT nia_workflow_agent_status_check');
  await knex.schema.alterTable('nia_workflow',t=>{for(const key of ['plan','checkpoint','profile','heartbeat_at','resume_count','lease_id'])t.dropColumn(key);});
  await knex.raw("UPDATE nia_workflow SET status='failed' WHERE status IN ('paused','partial')");
  await knex.raw("ALTER TABLE nia_workflow ADD CONSTRAINT nia_workflow_status_check CHECK(status IN ('running','completed','awaiting_confirmation','failed','cancelled'))");
};
