const { requestEventIntegritySql } = require('./lib/requestEventIntegrity');
exports.up = async function (knex) {
  await knex.schema.alterTable('business_event',t=>{
    t.uuid('import_batch_id').references('id').inTable('import_batch').onDelete('SET NULL');
    t.uuid('product_revision_id').references('id').inTable('product_group_revision').onDelete('SET NULL');
    t.index(['contact_id','sequence']);t.index(['quote_id','sequence']);t.index(['import_batch_id','sequence']);t.index(['product_revision_id','sequence']);
  });
  await knex.raw(requestEventIntegritySql);
  await knex.raw(`ALTER TABLE business_event ADD CONSTRAINT event_source_module CHECK (source_module IN ('contact','quote','import','product_revision'));
    ALTER TABLE business_event ADD CONSTRAINT event_import_reference CHECK (import_batch_id IS NULL OR (source_module='import' AND import_batch_id=source_record_id));
    ALTER TABLE business_event ADD CONSTRAINT event_revision_reference CHECK (product_revision_id IS NULL OR (source_module='product_revision' AND product_revision_id=source_record_id));`);
  await knex.schema.createTable('operations_notification_rule',t=>{
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));t.string('code',120).notNullable().unique();t.string('name',200).notNullable();
    t.string('source_module',32).notNullable();t.jsonb('event_types').notNullable();t.string('strategy',24).notNullable();t.jsonb('recipient_ids').notNullable().defaultTo('[]');
    t.string('priority',24).notNullable().defaultTo('info');t.boolean('active').notNullable().defaultTo(false);t.integer('version').notNullable().defaultTo(1);
    t.timestamp('updated_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
  });
  await knex.schema.createTable('operations_notification',t=>{
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));t.bigIncrements('sequence',{primaryKey:false}).unique();t.uuid('event_id').notNullable().references('id').inTable('business_event').onDelete('RESTRICT');
    t.uuid('rule_id').notNullable().references('id').inTable('operations_notification_rule').onDelete('RESTRICT');
    t.string('source_module',32).notNullable();t.uuid('source_record_id').notNullable();t.string('type',80).notNullable();t.string('strategy',24).notNullable();t.jsonb('recipient_ids').notNullable().defaultTo('[]');
    t.string('priority',24).notNullable();t.boolean('mandatory').notNullable().defaultTo(false);t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());t.timestamp('expires_at',{useTz:true});
    t.unique(['event_id','rule_id']);t.index(['source_module','source_record_id']);
  });
  await knex.schema.createTable('operations_notification_recipient',t=>{
    t.uuid('notification_id').notNullable().references('id').inTable('operations_notification').onDelete('CASCADE');t.uuid('admin_user_id').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.timestamp('read_at',{useTz:true});t.timestamp('archived_at',{useTz:true});t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
    t.primary(['notification_id','admin_user_id']);t.index(['admin_user_id','archived_at','read_at','created_at']);
  });
  await knex.schema.createTable('operations_notification_preference',t=>{
    t.uuid('admin_user_id').notNullable().references('id').inTable('admin_user').onDelete('CASCADE');t.string('source_module',32).notNullable();t.string('event_type',80).notNullable().defaultTo('*');t.boolean('enabled').notNullable().defaultTo(true);t.primary(['admin_user_id','source_module','event_type']);
  });
  await knex.schema.createTable('operations_sla_rule',t=>{
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));t.string('name',200).notNullable();t.string('source_module',32).notNullable();t.jsonb('config').notNullable();t.boolean('enabled').notNullable().defaultTo(false);
    t.integer('version').notNullable().defaultTo(1);t.uuid('updated_by').references('id').inTable('admin_user').onDelete('RESTRICT');t.timestamp('updated_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
  });
  await knex.schema.createTable('operations_event_dedupe',t=>{
    t.string('dedupe_key',300).primary();t.uuid('event_id').notNullable().references('id').inTable('business_event').onDelete('RESTRICT');
  });
  await knex.schema.createTable('operations_deadline',t=>{
    t.uuid('rule_id').notNullable().references('id').inTable('operations_sla_rule').onDelete('CASCADE');t.string('source_module',32).notNullable();t.uuid('source_record_id').notNullable();
    t.string('source_version',300).notNullable();t.integer('rule_version').notNullable();t.string('state',24).notNullable();t.timestamp('due_at',{useTz:true});t.timestamp('anchor_at',{useTz:true});
    t.timestamp('evaluated_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());t.primary(['rule_id','source_module','source_record_id']);t.index(['state','due_at']);
  });
  await knex.raw(`CREATE TRIGGER operations_event_dedupe_immutable BEFORE UPDATE OR DELETE ON operations_event_dedupe FOR EACH ROW EXECUTE FUNCTION request_binding_immutable();
    ALTER TABLE operations_notification_rule ADD CONSTRAINT notification_rule_strategy CHECK(strategy IN ('assignee','creator','reviewers','dispatchers'));
    ALTER TABLE operations_notification_rule ADD CONSTRAINT notification_rule_priority CHECK(priority IN ('info','action_required','critical'));
    ALTER TABLE operations_notification ADD CONSTRAINT notification_priority CHECK(priority IN ('info','action_required','critical'));`);
  for(const source of ['contact','quote']) {
    await knex('operations_notification_rule').insert([
      {code:`${source}_assigned`,name:'Yêu cầu được giao cho bạn',source_module:source,event_types:JSON.stringify(['assignee_changed']),strategy:'assignee',priority:'action_required',active:true},
      {code:`${source}_updates`,name:'Cập nhật yêu cầu bạn phụ trách',source_module:source,event_types:JSON.stringify(['status_changed','internal_note_added','archived','restored']),strategy:'assignee',priority:'info',active:true},
      {code:`${source}_sla`,name:'Nhắc hạn được công ty cấu hình',source_module:source,event_types:JSON.stringify(['sla_reminder']),strategy:'assignee',priority:'action_required',active:true}
    ]);
  }
  await knex('operations_notification_rule').insert([
    {code:'import_creator_updates',name:'Kết quả lô nhập của bạn',source_module:'import',event_types:JSON.stringify(['review_decided','applied','conflict_detected']),strategy:'creator',priority:'info',active:true},
    {code:'product_revision_author',name:'Kết quả bản sửa của bạn',source_module:'product_revision',event_types:JSON.stringify(['review_decided']),strategy:'creator',priority:'info',active:true}
  ]);
  await knex('admin_permission').insert({id:knex.raw('gen_random_uuid()'),code:'operations.manage_rules',description:'Cấu hình notification/SLA, bật quy tắc sau xác nhận và xem sự kiện lỗi trong phạm vi quyền nguồn.'}).onConflict('code').ignore();
};
exports.down = async function(knex) {
  for(const table of ['operations_deadline','operations_event_dedupe','operations_sla_rule','operations_notification_preference','operations_notification_recipient','operations_notification','operations_notification_rule'])await knex.schema.dropTableIfExists(table);
  await knex.raw('ALTER TABLE business_event DROP CONSTRAINT IF EXISTS event_source_module; ALTER TABLE business_event DROP CONSTRAINT IF EXISTS event_import_reference; ALTER TABLE business_event DROP CONSTRAINT IF EXISTS event_revision_reference');
  await knex.schema.alterTable('business_event',t=>{t.dropIndex(['contact_id','sequence']);t.dropIndex(['quote_id','sequence']);t.dropColumn('import_batch_id');t.dropColumn('product_revision_id');});
};
