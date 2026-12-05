exports.up=async function(knex){
  await knex.schema.createTable('operations_sla_scan',t=>{
    t.uuid('rule_id').primary().references('id').inTable('operations_sla_rule').onDelete('CASCADE');
    t.uuid('last_source_id');t.timestamp('next_scan_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
    t.timestamp('last_evaluated_at',{useTz:true});t.string('error_code',80);
  });
  await knex.schema.alterTable('business_event',t=>{t.integer('schema_version').notNullable().defaultTo(1);t.uuid('correlation_id');});
};
exports.down=async function(knex){
  await knex.schema.dropTableIfExists('operations_sla_scan');
  await knex.schema.alterTable('business_event',t=>{t.dropColumn('schema_version');t.dropColumn('correlation_id');});
};
