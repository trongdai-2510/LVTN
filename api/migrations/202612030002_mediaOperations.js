const {requestEventIntegritySql}=require('./lib/requestEventIntegrity');
const ruleCodes=['media_creator_attention','media_creator_completed'];
exports.up=async function(knex){
  await knex.schema.alterTable('business_event',t=>{
    t.uuid('media_batch_id').references('id').inTable('media_intake_batch').onDelete('SET NULL');
    t.index(['media_batch_id','sequence']);
  });
  const integrity=requestEventIntegritySql
    .replace("'product_revision_id'];","'product_revision_id','media_batch_id'];")
    .replace("'product_group_revision'];","'product_group_revision','media_intake_batch'];");
  if(integrity===requestEventIntegritySql)throw new Error('Media event integrity extension missing');
  await knex.raw(integrity);
  await knex.raw(`ALTER TABLE business_event DROP CONSTRAINT event_source_module;
    ALTER TABLE business_event ADD CONSTRAINT event_source_module CHECK(source_module IN ('contact','quote','import','product_revision','media'));
    ALTER TABLE business_event ADD CONSTRAINT event_media_reference CHECK(media_batch_id IS NULL OR (source_module='media' AND media_batch_id=source_record_id));`);
  await knex('operations_notification_rule').insert([
    {code:ruleCodes[0],name:'Đợt media của bạn có tệp cần kiểm tra',source_module:'media',event_types:JSON.stringify(['media_attention']),strategy:'creator',priority:'action_required',active:true},
    {code:ruleCodes[1],name:'Đợt media của bạn đã xử lý xong',source_module:'media',event_types:JSON.stringify(['media_completed']),strategy:'creator',priority:'info',active:false}
  ]).onConflict('code').ignore();
};
exports.down=async function(knex){
  const rules=await knex('operations_notification_rule').whereIn('code',ruleCodes).pluck('id');
  await knex('operations_notification').whereIn('rule_id',rules).delete();await knex('operations_notification_rule').whereIn('id',rules).delete();
  await knex.raw(`ALTER TABLE business_event DROP CONSTRAINT event_media_reference;
    ALTER TABLE business_event DROP CONSTRAINT event_source_module;
    ALTER TABLE business_event ADD CONSTRAINT event_source_module CHECK(source_module IN ('contact','quote','import','product_revision')) NOT VALID;`);
  // Preserve existing immutable facts during a local downgrade; the CHECK
  // still rejects new media facts. Full QA rehearsal later drops the bus.
  await knex.schema.alterTable('business_event',t=>{t.dropIndex(['media_batch_id','sequence']);t.dropColumn('media_batch_id');});
  await knex.raw(requestEventIntegritySql);
};
