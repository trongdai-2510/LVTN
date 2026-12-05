const {requestEventIntegritySql}=require('./lib/requestEventIntegrity');
const code='account_security_mandatory';
const types=['account_identity_changed','account_locked','account_password_reset','account_permissions_changed','account_role_changed','account_unlocked'];
const previous=requestEventIntegritySql.replace("'product_revision_id'];","'product_revision_id','media_batch_id','page_content_id','project_id','service_id'];").replace("'product_group_revision'];","'product_group_revision','media_intake_batch','page_content','project','service'];");
exports.up=async function(knex){
  await knex.schema.alterTable('business_event',t=>{t.uuid('account_id').references('id').inTable('admin_user').onDelete('SET NULL');t.index(['account_id','sequence']);});
  await knex.raw(previous.replace("'service_id'];","'service_id','account_id'];").replace("'service'];","'service','admin_user'];"));
  await knex.raw(`ALTER TABLE business_event DROP CONSTRAINT event_source_module;
    ALTER TABLE business_event ADD CONSTRAINT event_source_module CHECK(source_module IN ('contact','quote','import','product_revision','media','page_content','project','service','account'));
    ALTER TABLE business_event ADD CONSTRAINT event_account_reference CHECK(account_id IS NULL OR (source_module='account' AND account_id=source_record_id));
    ALTER TABLE operations_notification_rule DROP CONSTRAINT notification_rule_strategy;
    ALTER TABLE operations_notification_rule ADD CONSTRAINT notification_rule_strategy CHECK(strategy IN ('assignee','creator','reviewers','dispatchers','subject'));
    ALTER TABLE operations_notification_rule ADD CONSTRAINT account_security_policy_shape CHECK(source_module<>'account' OR (code='account_security_mandatory' AND strategy='subject' AND active AND priority='critical' AND recipient_ids='[]'::jsonb));
    ALTER TABLE operations_notification ADD CONSTRAINT account_security_receipt_shape CHECK(source_module<>'account' OR (mandatory AND strategy='subject' AND priority='critical' AND expires_at IS NULL));`);
  await knex('operations_notification_rule').insert({code,name:'Bảo mật tài khoản của bạn — bắt buộc',source_module:'account',event_types:JSON.stringify(types),strategy:'subject',recipient_ids:'[]',priority:'critical',active:true}).onConflict('code').ignore();
  await knex.raw(`CREATE FUNCTION account_security_policy_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF OLD.code='account_security_mandatory' THEN RAISE EXCEPTION 'Mandatory account security policy is immutable'; END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
    END $$;
    CREATE TRIGGER account_security_policy_immutable BEFORE UPDATE OR DELETE ON operations_notification_rule FOR EACH ROW EXECUTE FUNCTION account_security_policy_immutable();`);
};
exports.down=async function(knex){
  await knex.raw('DROP TRIGGER account_security_policy_immutable ON operations_notification_rule; DROP FUNCTION account_security_policy_immutable();');
  // Only derived account inbox state is removed. Immutable business facts stay
  // until the existing QA full rollback rebuilds NIA-only history.
  const policy=await knex('operations_notification_rule').where({code}).first('id');if(policy){await knex('operations_notification').where({rule_id:policy.id}).delete();await knex('operations_notification_rule').where({id:policy.id}).delete();}
  await knex.raw(`ALTER TABLE operations_notification DROP CONSTRAINT account_security_receipt_shape;
    ALTER TABLE operations_notification_rule DROP CONSTRAINT account_security_policy_shape;
    ALTER TABLE operations_notification_rule DROP CONSTRAINT notification_rule_strategy;
    ALTER TABLE operations_notification_rule ADD CONSTRAINT notification_rule_strategy CHECK(strategy IN ('assignee','creator','reviewers','dispatchers')) NOT VALID;
    ALTER TABLE business_event DROP CONSTRAINT event_account_reference;
    ALTER TABLE business_event DROP CONSTRAINT event_source_module;
    ALTER TABLE business_event ADD CONSTRAINT event_source_module CHECK(source_module IN ('contact','quote','import','product_revision','media','page_content','project','service')) NOT VALID;`);
  await knex.schema.alterTable('business_event',t=>{t.dropIndex(['account_id','sequence']);t.dropColumn('account_id');});await knex.raw(previous);
};
