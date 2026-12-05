exports.up=async function(knex){
  await knex.schema.createTable('import_pending_source',t=>{
    t.uuid('pending_variant_id').primary().references('id').inTable('pending_variant').onDelete('CASCADE');
    t.uuid('raw_data_id').notNullable().references('id').inTable('raw_data').onDelete('CASCADE');
    t.uuid('import_batch_id').notNullable().references('id').inTable('import_batch').onDelete('CASCADE');
    t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());t.index('import_batch_id');
  });
  await knex.raw(`CREATE FUNCTION import_pending_source_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF TG_OP='UPDATE' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Import source association is immutable'; END IF;
    IF NOT EXISTS(SELECT 1 FROM pending_variant p JOIN raw_data r ON r.import_batch_id=p.import_batch_id WHERE p.id=NEW.pending_variant_id AND r.id=NEW.raw_data_id AND p.import_batch_id=NEW.import_batch_id) THEN RAISE EXCEPTION 'Import source association must stay inside its batch'; END IF;
    RETURN NEW;
  END $$; CREATE TRIGGER import_pending_source_guard BEFORE INSERT OR UPDATE ON import_pending_source FOR EACH ROW EXECUTE FUNCTION import_pending_source_guard();`);
  await knex.schema.createTable('import_field_preview',t=>{
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('import_batch_id').notNullable().references('id').inTable('import_batch').onDelete('CASCADE');
    t.uuid('actor_id').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.uuid('request_key').notNullable();t.string('source_fingerprint',64).notNullable();
    t.jsonb('snapshot').notNullable();t.jsonb('selected_keys').notNullable().defaultTo('[]');
    t.integer('version').notNullable().defaultTo(1);t.string('status',16).notNullable().defaultTo('preview');
    t.uuid('reviewed_by').references('id').inTable('admin_user').onDelete('RESTRICT');
    t.timestamp('reviewed_at',{useTz:true});t.jsonb('result');
    t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
    t.timestamp('expires_at',{useTz:true}).notNullable();t.timestamp('updated_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
    t.unique(['actor_id','request_key']);t.index(['import_batch_id','actor_id','created_at']);
  });
  await knex.raw(`ALTER TABLE import_field_preview ADD CONSTRAINT import_field_preview_shape CHECK (
    status IN ('preview','reviewed','applied') AND version>0 AND expires_at>created_at
    AND jsonb_typeof(snapshot)='object' AND octet_length(snapshot::text)<=16777216
    AND jsonb_typeof(selected_keys)='array' AND jsonb_array_length(selected_keys)<=5000
    AND ((status='preview' AND reviewed_by IS NULL AND reviewed_at IS NULL AND result IS NULL)
      OR (status='reviewed' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND result IS NULL)
      OR (status='applied' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND jsonb_typeof(result)='object')));
    CREATE FUNCTION import_field_preview_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF ROW(NEW.id,NEW.import_batch_id,NEW.actor_id,NEW.request_key,NEW.source_fingerprint,NEW.snapshot,NEW.created_at,NEW.expires_at) IS DISTINCT FROM ROW(OLD.id,OLD.import_batch_id,OLD.actor_id,OLD.request_key,OLD.source_fingerprint,OLD.snapshot,OLD.created_at,OLD.expires_at) THEN RAISE EXCEPTION 'Import field preview source is immutable'; END IF;
      IF OLD.status='applied' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Applied import field preview is immutable'; END IF;
      IF OLD.status='reviewed' AND NEW.status='preview' THEN RAISE EXCEPTION 'Import field review cannot be discarded'; END IF;
      IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'Import field version must advance exactly once'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER import_field_preview_immutable BEFORE UPDATE ON import_field_preview FOR EACH ROW EXECUTE FUNCTION import_field_preview_immutable();`);
};
exports.down=async function(knex){await knex.schema.dropTable('import_field_preview');await knex.raw('DROP FUNCTION import_field_preview_immutable()');await knex.schema.dropTableIfExists('import_pending_source');await knex.raw('DROP FUNCTION IF EXISTS import_pending_source_guard()');};
