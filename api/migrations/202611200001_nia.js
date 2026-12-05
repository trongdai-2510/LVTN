/** Additive NIA storage. Run against a QA copy before applying to an existing database. */
exports.up = async function (knex) {
  await knex.schema.createTable('nia_conversation', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('owner_id').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.string('title', 160).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('expires_at', { useTz: true }).notNullable().defaultTo(knex.raw("now() + interval '30 days'"));
    t.index(['owner_id', 'created_at']);
  });
  await knex.schema.createTable('nia_workflow', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('conversation_id').notNullable().references('id').inTable('nia_conversation').onDelete('CASCADE');
    t.uuid('request_key').notNullable();
    t.text('question').notNullable();
    t.jsonb('context').notNullable().defaultTo('{}');
    t.string('status', 32).notNullable().defaultTo('running');
    t.jsonb('result').nullable();
    t.string('error_code', 80).nullable();
    t.jsonb('usage').notNullable().defaultTo('{"input_tokens":0,"output_tokens":0}');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('finished_at', { useTz: true }).nullable();
    t.unique(['conversation_id', 'request_key']);
    t.check("status IN ('running','completed','awaiting_confirmation','failed','cancelled')");
    t.index(['conversation_id', 'created_at']);
  });
  await knex.schema.createTable('nia_tool_execution', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('workflow_id').notNullable().references('id').inTable('nia_workflow').onDelete('CASCADE');
    t.string('tool_name', 80).notNullable();
    t.jsonb('arguments').notNullable();
    t.jsonb('required_permissions').notNullable();
    t.string('fingerprint', 64).nullable();
    t.string('status', 16).notNullable();
    t.string('error_code', 80).nullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['workflow_id', 'created_at']);
  });
  await knex.schema.createTable('nia_action_proposal', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('conversation_id').notNullable().references('id').inTable('nia_conversation').onDelete('CASCADE');
    t.uuid('actor_id').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.uuid('idempotency_key').notNullable();
    t.jsonb('spec').notNullable();
    t.string('fingerprint', 64).notNullable();
    t.jsonb('preview').notNullable();
    t.jsonb('required_permissions').notNullable();
    t.string('status', 16).notNullable().defaultTo('pending');
    t.jsonb('result').nullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('expires_at', { useTz: true }).notNullable().defaultTo(knex.raw("now() + interval '15 minutes'"));
    t.timestamp('executed_at', { useTz: true }).nullable();
    t.unique(['actor_id', 'idempotency_key']);
    t.check("status IN ('pending','completed','cancelled')");
    t.index(['conversation_id', 'created_at']);
  });
  await knex.schema.createTable('nia_feedback', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('workflow_id').notNullable().references('id').inTable('nia_workflow').onDelete('CASCADE');
    t.uuid('actor_id').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.string('rating', 12).notNullable();
    t.string('comment', 1000).nullable();
    t.unique(['workflow_id', 'actor_id']);
    t.check("rating IN ('helpful','incorrect')");
  });
  await knex.raw(`CREATE FUNCTION nia_proposal_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF ROW(NEW.conversation_id, NEW.actor_id, NEW.idempotency_key, NEW.spec, NEW.fingerprint, NEW.preview, NEW.required_permissions, NEW.expires_at, NEW.created_at)
        IS DISTINCT FROM ROW(OLD.conversation_id, OLD.actor_id, OLD.idempotency_key, OLD.spec, OLD.fingerprint, OLD.preview, OLD.required_permissions, OLD.expires_at, OLD.created_at)
      THEN RAISE EXCEPTION 'NIA proposal payload is immutable'; END IF;
      IF OLD.status <> 'pending' THEN RAISE EXCEPTION 'NIA completed proposal is immutable'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER nia_proposal_immutable BEFORE UPDATE ON nia_action_proposal FOR EACH ROW EXECUTE FUNCTION nia_proposal_immutable();`);
  await knex('admin_permission').insert({ id: knex.raw('gen_random_uuid()'), code: 'ai.use', description: 'Sử dụng NIA; vẫn cần quyền nghiệp vụ cho từng công cụ.' }).onConflict('code').ignore();
  // Super Admin already receives all catalog permissions through AuthGuard.
  // No existing staff or custom role is silently granted AI access.
};

exports.down = async function (knex) {
  for (const table of ['nia_feedback', 'nia_action_proposal', 'nia_tool_execution', 'nia_workflow', 'nia_conversation']) await knex.schema.dropTableIfExists(table);
  await knex.raw('DROP FUNCTION IF EXISTS nia_proposal_immutable()');
  const permission = await knex('admin_permission').where({ code: 'ai.use' }).first('id');
  if (permission) {
    await knex('admin_role_permission').where({ admin_permission_id: permission.id }).delete();
    await knex('admin_permission').where({ id: permission.id }).delete();
  }
};
