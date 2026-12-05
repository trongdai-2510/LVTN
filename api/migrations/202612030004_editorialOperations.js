const {requestEventIntegritySql}=require('./lib/requestEventIntegrity');
const previous=requestEventIntegritySql.replace("'product_revision_id'];","'product_revision_id','media_batch_id','page_content_id'];").replace("'product_group_revision'];","'product_group_revision','media_intake_batch','page_content'];");
exports.up=async function(knex){
  for(const source of ['project','service'])await knex.schema.alterTable('business_event',t=>{t.uuid(`${source}_id`).references('id').inTable(source).onDelete('SET NULL');t.index([`${source}_id`,'sequence']);});
  await knex.raw(previous.replace("'page_content_id'];","'page_content_id','project_id','service_id'];").replace("'page_content'];","'page_content','project','service'];"));
  await knex.raw(`ALTER TABLE business_event DROP CONSTRAINT event_source_module;
    ALTER TABLE business_event ADD CONSTRAINT event_source_module CHECK(source_module IN ('contact','quote','import','product_revision','media','page_content','project','service'));
    ALTER TABLE business_event ADD CONSTRAINT event_project_reference CHECK(project_id IS NULL OR (source_module='project' AND project_id=source_record_id));
    ALTER TABLE business_event ADD CONSTRAINT event_service_reference CHECK(service_id IS NULL OR (source_module='service' AND service_id=source_record_id));`);
  for(const [source,label] of [['project','dự án'],['service','dịch vụ']])await knex('operations_notification_rule').insert({code:`${source}_creator_results`,name:`Kết quả duyệt ${label} của bạn`,source_module:source,event_types:JSON.stringify(['review_decided','content_published','content_unpublished']),strategy:'creator',priority:'info',active:true}).onConflict('code').ignore();
};
exports.down=async function(knex){
  const rules=await knex('operations_notification_rule').whereIn('code',['project_creator_results','service_creator_results']).select('id');if(rules.length){await knex('operations_notification').whereIn('rule_id',rules.map(r=>r.id)).delete();await knex('operations_notification_rule').whereIn('id',rules.map(r=>r.id)).delete();}
  await knex.raw(`ALTER TABLE business_event DROP CONSTRAINT event_project_reference; ALTER TABLE business_event DROP CONSTRAINT event_service_reference; ALTER TABLE business_event DROP CONSTRAINT event_source_module;
    ALTER TABLE business_event ADD CONSTRAINT event_source_module CHECK(source_module IN ('contact','quote','import','product_revision','media','page_content')) NOT VALID;`);
  for(const source of ['service','project'])await knex.schema.alterTable('business_event',t=>{t.dropIndex([`${source}_id`,'sequence']);t.dropColumn(`${source}_id`);});await knex.raw(previous);
};
