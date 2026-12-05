const {requestEventIntegritySql}=require('./lib/requestEventIntegrity');
const withMedia=requestEventIntegritySql.replace("'product_revision_id'];","'product_revision_id','media_batch_id'];").replace("'product_group_revision'];","'product_group_revision','media_intake_batch'];");
exports.up=async function(knex){
  await knex.schema.alterTable('business_event',t=>{t.uuid('page_content_id').references('id').inTable('page_content').onDelete('SET NULL');t.index(['page_content_id','sequence']);});
  await knex.raw(withMedia.replace("'media_batch_id'];","'media_batch_id','page_content_id'];").replace("'media_intake_batch'];","'media_intake_batch','page_content'];"));
  await knex.raw(`ALTER TABLE business_event DROP CONSTRAINT event_source_module;
    ALTER TABLE business_event ADD CONSTRAINT event_source_module CHECK(source_module IN ('contact','quote','import','product_revision','media','page_content'));
    ALTER TABLE business_event ADD CONSTRAINT event_page_content_reference CHECK(page_content_id IS NULL OR (source_module='page_content' AND page_content_id=source_record_id));`);
  await knex('operations_notification_rule').insert({code:'page_content_creator_results',name:'Kết quả duyệt nội dung của bạn',source_module:'page_content',event_types:JSON.stringify(['review_decided','content_published','content_unpublished']),strategy:'creator',priority:'info',active:true}).onConflict('code').ignore();
};
exports.down=async function(knex){
  const rule=await knex('operations_notification_rule').where({code:'page_content_creator_results'}).first('id');if(rule){await knex('operations_notification').where({rule_id:rule.id}).delete();await knex('operations_notification_rule').where({id:rule.id}).delete();}
  await knex.raw(`ALTER TABLE business_event DROP CONSTRAINT event_page_content_reference; ALTER TABLE business_event DROP CONSTRAINT event_source_module;
    ALTER TABLE business_event ADD CONSTRAINT event_source_module CHECK(source_module IN ('contact','quote','import','product_revision','media')) NOT VALID;`);
  await knex.schema.alterTable('business_event',t=>{t.dropIndex(['page_content_id','sequence']);t.dropColumn('page_content_id');});await knex.raw(withMedia);
};
