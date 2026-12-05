exports.up=async function(knex){
  await knex.schema.createTable('selection_category_config',t=>{
    t.uuid('category_id').primary().references('id').inTable('product_category').onDelete('RESTRICT');
    t.bigInteger('epoch').notNullable().defaultTo(0);t.integer('next_revision').notNullable().defaultTo(1);t.uuid('published_revision_id');
    t.timestamp('updated_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
  });
  await knex.schema.createTable('selection_config_revision',t=>{
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));t.uuid('category_id').notNullable().references('category_id').inTable('selection_category_config').onDelete('RESTRICT');
    t.integer('revision_no').notNullable();t.bigInteger('base_epoch').notNullable();t.string('base_effective_fingerprint',64).notNullable();t.uuid('author_id').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.uuid('request_key').notNullable();t.jsonb('profile').notNullable();t.string('fingerprint',64).notNullable();t.string('status',24).notNullable().defaultTo('pending_review');
    t.uuid('reviewer_id').references('id').inTable('admin_user').onDelete('RESTRICT');t.text('review_reason');t.timestamp('submitted_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());t.timestamp('decided_at',{useTz:true});
    t.unique(['author_id','request_key']);t.unique(['category_id','revision_no']);t.index(['category_id','submitted_at']);
  });
  await knex.schema.alterTable('selection_category_config',t=>{t.foreign('published_revision_id').references('id').inTable('selection_config_revision').onDelete('RESTRICT');});
  await knex.raw(`ALTER TABLE selection_category_config ADD CONSTRAINT selection_config_epoch CHECK(epoch>=0 AND next_revision>0);
    ALTER TABLE selection_config_revision ADD CONSTRAINT selection_revision_shape CHECK (status IN ('pending_review','published','rejected') AND revision_no>0 AND base_epoch>=0 AND jsonb_typeof(profile)='object' AND profile->>'schema_version'='1' AND profile->>'mode' IN ('basic','guided') AND jsonb_typeof(profile->'questions')='array' AND jsonb_array_length(profile->'questions')<=20 AND octet_length(profile::text)<=65536);
    CREATE FUNCTION selection_revision_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF OLD.status<>'pending_review' OR ROW(NEW.id,NEW.category_id,NEW.revision_no,NEW.base_epoch,NEW.base_effective_fingerprint,NEW.author_id,NEW.request_key,NEW.profile,NEW.fingerprint,NEW.submitted_at) IS DISTINCT FROM ROW(OLD.id,OLD.category_id,OLD.revision_no,OLD.base_epoch,OLD.base_effective_fingerprint,OLD.author_id,OLD.request_key,OLD.profile,OLD.fingerprint,OLD.submitted_at) THEN RAISE EXCEPTION 'Selection configuration revision is immutable'; END IF;
      RETURN NEW;
    END $$; CREATE TRIGGER selection_revision_immutable BEFORE UPDATE ON selection_config_revision FOR EACH ROW EXECUTE FUNCTION selection_revision_immutable();
    CREATE FUNCTION selection_config_pointer_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.published_revision_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM selection_config_revision r WHERE r.id=NEW.published_revision_id AND r.category_id=NEW.category_id AND r.status='published') THEN RAISE EXCEPTION 'Selection publication must reference an approved revision in the same category'; END IF; RETURN NEW;
    END $$; CREATE TRIGGER selection_config_pointer_guard BEFORE INSERT OR UPDATE ON selection_category_config FOR EACH ROW EXECUTE FUNCTION selection_config_pointer_guard();`);
};
exports.down=async function(knex){await knex.schema.alterTable('selection_category_config',t=>t.dropForeign('published_revision_id'));await knex.schema.dropTable('selection_config_revision');await knex.schema.dropTable('selection_category_config');await knex.raw('DROP FUNCTION selection_revision_immutable(); DROP FUNCTION selection_config_pointer_guard()');};
