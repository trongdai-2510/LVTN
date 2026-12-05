exports.up = async function (knex) {
  for (const table of ['contact_request', 'quote_request']) {
    await knex.schema.alterTable(table, t => { t.integer('version').notNullable().defaultTo(1); });
    await knex.raw(`CREATE FUNCTION ${table}_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.version := OLD.version + 1; RETURN NEW; END $$;
      CREATE TRIGGER ${table}_version BEFORE UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION ${table}_version();`);
  }
  await knex.schema.createTable('business_event', t => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.bigIncrements('sequence', { primaryKey: false }).unique();
    t.string('source_module', 32).notNullable(); t.uuid('source_record_id').notNullable();
    t.uuid('contact_id').references('id').inTable('contact_request').onDelete('SET NULL');
    t.uuid('quote_id').references('id').inTable('quote_request').onDelete('SET NULL');
    t.string('type', 80).notNullable();
    t.uuid('actor_id').references('id').inTable('admin_user').onDelete('RESTRICT');
    t.jsonb('payload').notNullable().defaultTo('{}');
    t.timestamp('occurred_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['source_module', 'source_record_id', 'sequence']);
  });
  await knex.schema.createTable('event_outbox', t => {
    t.uuid('event_id').primary().references('id').inTable('business_event').onDelete('CASCADE');
    t.string('state', 16).notNullable().defaultTo('pending'); t.integer('attempts').notNullable().defaultTo(0);
    t.timestamp('available_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('lease_until', { useTz: true }); t.uuid('lease_token'); t.string('error_code', 80);
    t.timestamp('completed_at', { useTz: true }); t.index(['state', 'available_at']);
  });
  await knex.schema.createTable('request_interaction', t => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('contact_id').references('id').inTable('contact_request').onDelete('CASCADE');
    t.uuid('quote_id').references('id').inTable('quote_request').onDelete('CASCADE');
    t.uuid('actor_id').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.uuid('request_key').notNullable(); t.string('content_hash', 64).notNullable();
    t.string('channel', 24).notNullable(); t.string('outcome', 32).notNullable();
    t.text('summary').notNullable(); t.text('needed_info'); t.text('next_step');
    t.timestamp('occurred_at', { useTz: true }).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['actor_id', 'request_key']); t.index(['contact_id', 'occurred_at']); t.index(['quote_id', 'occurred_at']);
  });
  await knex.schema.createTable('request_mutation', t => {
    t.uuid('actor_id').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.uuid('request_key').notNullable(); t.string('content_hash', 64).notNullable();
    t.uuid('result_id').notNullable(); t.string('operation', 40).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.primary(['actor_id', 'request_key']);
  });
  await knex.raw(`ALTER TABLE request_interaction ADD CONSTRAINT interaction_one_source CHECK ((contact_id IS NOT NULL)::int + (quote_id IS NOT NULL)::int = 1);
    ALTER TABLE business_event ADD CONSTRAINT event_payload_bound CHECK (octet_length(payload::text) <= 12000);
    ALTER TABLE event_outbox ADD CONSTRAINT event_outbox_state CHECK (state IN ('pending','processing','completed','failed'));
    ALTER TABLE business_event ADD CONSTRAINT event_contact_reference CHECK (contact_id IS NULL OR (source_module='contact' AND contact_id=source_record_id));
    ALTER TABLE business_event ADD CONSTRAINT event_quote_reference CHECK (quote_id IS NULL OR (source_module='quote' AND quote_id=source_record_id));
    ALTER TABLE request_interaction ADD CONSTRAINT interaction_channel CHECK (channel IN ('phone','email','in_person','other'));
    ALTER TABLE request_interaction ADD CONSTRAINT interaction_outcome CHECK (outcome IN ('connected','no_response','waiting_customer','resolved','other'));
    CREATE FUNCTION business_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Business events are append-only'; END IF;
      IF ROW(NEW.id,NEW.sequence,NEW.source_module,NEW.source_record_id,NEW.type,NEW.actor_id,NEW.payload,NEW.occurred_at)
         IS DISTINCT FROM ROW(OLD.id,OLD.sequence,OLD.source_module,OLD.source_record_id,OLD.type,OLD.actor_id,OLD.payload,OLD.occurred_at)
      THEN RAISE EXCEPTION 'Business events are append-only'; END IF;
      IF NEW.contact_id IS DISTINCT FROM OLD.contact_id AND NOT (OLD.contact_id IS NOT NULL AND NEW.contact_id IS NULL AND NOT EXISTS(SELECT 1 FROM contact_request WHERE id=OLD.contact_id))
      THEN RAISE EXCEPTION 'Cannot rewire a business event'; END IF;
      IF NEW.quote_id IS DISTINCT FROM OLD.quote_id AND NOT (OLD.quote_id IS NOT NULL AND NEW.quote_id IS NULL AND NOT EXISTS(SELECT 1 FROM quote_request WHERE id=OLD.quote_id))
      THEN RAISE EXCEPTION 'Cannot rewire a business event'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER business_event_immutable BEFORE UPDATE OR DELETE ON business_event FOR EACH ROW EXECUTE FUNCTION business_event_immutable();
    CREATE FUNCTION request_binding_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Request identity bindings are immutable'; END $$;
    CREATE TRIGGER request_binding_immutable BEFORE UPDATE OR DELETE ON request_mutation FOR EACH ROW EXECUTE FUNCTION request_binding_immutable();
    CREATE FUNCTION request_interaction_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP='DELETE' AND ((OLD.contact_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM contact_request WHERE id=OLD.contact_id)) OR (OLD.quote_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM quote_request WHERE id=OLD.quote_id))) THEN RETURN OLD; END IF;
      RAISE EXCEPTION 'Confirmed interactions are immutable';
    END $$;
    CREATE TRIGGER request_interaction_immutable BEFORE UPDATE OR DELETE ON request_interaction FOR EACH ROW EXECUTE FUNCTION request_interaction_immutable();`);
  await knex('admin_permission').insert(['contact_interaction.read','contact_interaction.create','quote_interaction.read','quote_interaction.create'].map(code => ({ id: knex.raw('gen_random_uuid()'), code, description: 'Lịch sử tương tác đã được nhân viên xác nhận; cần quyền đọc yêu cầu nguồn.' }))).onConflict('code').ignore();
};

exports.down = async function (knex) {
  await knex.schema.dropTableIfExists('request_mutation');
  await knex.schema.dropTableIfExists('request_interaction');
  await knex.schema.dropTableIfExists('event_outbox');
  await knex.schema.dropTableIfExists('business_event');
  await knex.raw('DROP FUNCTION IF EXISTS business_event_immutable()');
  await knex.raw('DROP FUNCTION IF EXISTS request_binding_immutable(); DROP FUNCTION IF EXISTS request_interaction_immutable()');
  for (const table of ['contact_request', 'quote_request']) {
    await knex.raw(`DROP TRIGGER IF EXISTS ${table}_version ON ${table}; DROP FUNCTION IF EXISTS ${table}_version()`);
    await knex.schema.alterTable(table, t => { t.dropColumn('version'); });
  }
};
