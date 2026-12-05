exports.up=async function(knex){
  await knex.schema.createTable('product_variant_attribute_bulk',t=>{
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('actor_id').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.uuid('request_key').notNullable();t.string('input_fingerprint',64).notNullable();
    t.jsonb('input').notNullable();t.jsonb('preview').notNullable();t.jsonb('results').notNullable().defaultTo('{}');
    t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
    t.timestamp('expires_at',{useTz:true}).notNullable();t.timestamp('updated_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
    t.unique(['actor_id','request_key']);t.index(['actor_id','created_at']);
  });
  await knex.raw(`ALTER TABLE product_variant_attribute_bulk ADD CONSTRAINT bulk_attribute_json_shape CHECK(jsonb_typeof(input)='object' AND jsonb_typeof(preview)='array' AND jsonb_array_length(preview) BETWEEN 1 AND 100 AND jsonb_typeof(results)='object' AND octet_length(preview::text)<=4194304 AND expires_at>created_at);
    CREATE FUNCTION variant_attribute_bulk_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF ROW(NEW.id,NEW.actor_id,NEW.request_key,NEW.input_fingerprint,NEW.input,NEW.preview,NEW.created_at,NEW.expires_at) IS DISTINCT FROM ROW(OLD.id,OLD.actor_id,OLD.request_key,OLD.input_fingerprint,OLD.input,OLD.preview,OLD.created_at,OLD.expires_at) THEN RAISE EXCEPTION 'Bulk attribute preview is immutable'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER variant_attribute_bulk_immutable BEFORE UPDATE ON product_variant_attribute_bulk FOR EACH ROW EXECUTE FUNCTION variant_attribute_bulk_immutable();`);
};
exports.down=async function(knex){await knex.schema.dropTable('product_variant_attribute_bulk');await knex.raw('DROP FUNCTION variant_attribute_bulk_immutable()');};
