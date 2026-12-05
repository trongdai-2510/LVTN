exports.up = async function (knex) {
  await knex('admin_permission').insert([
    { id: knex.raw('gen_random_uuid()'), code: 'technical_spec.verify', description: 'Xác minh hoặc loại nguồn thông số; cần quyền đọc nhóm/biến thể và sửa biến thể.' },
    { id: knex.raw('gen_random_uuid()'), code: 'spec_alias.review', description: 'Duyệt, bật/tắt phiên bản quy tắc thông số; cần quyền đọc nhóm/biến thể và sửa biến thể.' }
  ]).onConflict('code').ignore();
  for (const table of ['product_group', 'product_variant']) await knex.schema.alterTable(table, (t) => {
    t.bigInteger('technical_fact_epoch').notNullable().defaultTo(0);
  });
  await knex.raw(`
    CREATE FUNCTION technical_fact_epoch_group() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      NEW.technical_fact_epoch := OLD.technical_fact_epoch;
      IF ROW(NEW.category_id, NEW.brand_id, NEW.status, NEW.review_status, NEW.publish_status, NEW.deleted_at)
         IS DISTINCT FROM ROW(OLD.category_id, OLD.brand_id, OLD.status, OLD.review_status, OLD.publish_status, OLD.deleted_at)
      THEN NEW.technical_fact_epoch := OLD.technical_fact_epoch + 1; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER technical_fact_epoch_group BEFORE UPDATE ON product_group FOR EACH ROW EXECUTE FUNCTION technical_fact_epoch_group();
    CREATE FUNCTION technical_fact_epoch_variant() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      NEW.technical_fact_epoch := OLD.technical_fact_epoch;
      IF ROW(NEW.product_group_id, NEW.model_code, NEW.external_code, NEW.status, NEW.review_status, NEW.publish_status, NEW.deleted_at)
         IS DISTINCT FROM ROW(OLD.product_group_id, OLD.model_code, OLD.external_code, OLD.status, OLD.review_status, OLD.publish_status, OLD.deleted_at)
      THEN NEW.technical_fact_epoch := OLD.technical_fact_epoch + 1; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER technical_fact_epoch_variant BEFORE UPDATE ON product_variant FOR EACH ROW EXECUTE FUNCTION technical_fact_epoch_variant();
  `);
  await knex.schema.createTable('technical_spec_alias_rule', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('family_id').notNullable();
    t.integer('version').notNullable();
    t.string('alias', 512).notNullable();
    t.string('canonical_key', 64).notNullable();
    t.string('unit', 24).nullable();
    t.jsonb('scope').notNullable();
    t.string('status', 20).notNullable().defaultTo('draft');
    t.boolean('is_active').notNullable().defaultTo(true);
    t.bigInteger('activation_epoch').notNullable().defaultTo(0);
    t.uuid('created_by').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.uuid('reviewed_by').nullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.text('review_reason').nullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('reviewed_at', { useTz: true }).nullable();
    t.unique(['family_id', 'version']);
    t.check("version > 0 AND status IN ('draft','approved','rejected') AND jsonb_typeof(scope) = 'object'");
    t.index(['status', 'is_active']);
  });
  await knex.schema.createTable('technical_spec_review', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('product_variant_id').notNullable().references('id').inTable('product_variant').onDelete('RESTRICT');
    t.string('source_kind', 32).notNullable();
    t.uuid('source_id').notNullable();
    t.string('source_fingerprint', 64).notNullable();
    t.jsonb('parsed_snapshot').notNullable();
    t.string('decision', 16).notNullable();
    t.text('reason').nullable();
    t.uuid('reviewer_id').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.uuid('request_key').notNullable();
    t.specificType('sequence', 'bigint generated always as identity').notNullable().unique();
    t.timestamp('reviewed_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.check("source_kind IN ('variant_attribute','variant_spec','product_spec') AND decision IN ('verified','rejected')");
    t.index(['product_variant_id', 'source_kind', 'source_id', 'reviewed_at']);
    t.unique(['reviewer_id', 'request_key']);
  });
  await knex.raw(`CREATE FUNCTION technical_spec_review_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    RAISE EXCEPTION 'Technical verification history is immutable';
  END $$;
  CREATE TRIGGER technical_spec_review_immutable BEFORE UPDATE OR DELETE ON technical_spec_review FOR EACH ROW EXECUTE FUNCTION technical_spec_review_immutable();
  CREATE FUNCTION technical_spec_rule_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    NEW.activation_epoch := OLD.activation_epoch;
    IF ROW(NEW.status, NEW.is_active) IS DISTINCT FROM ROW(OLD.status, OLD.is_active) THEN NEW.activation_epoch := OLD.activation_epoch + 1; END IF;
    IF ROW(NEW.family_id, NEW.version, NEW.alias, NEW.canonical_key, NEW.unit, NEW.scope, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM ROW(OLD.family_id, OLD.version, OLD.alias, OLD.canonical_key, OLD.unit, OLD.scope, OLD.created_by, OLD.created_at)
       OR (OLD.status <> 'draft' AND ROW(NEW.status, NEW.reviewed_by, NEW.review_reason, NEW.reviewed_at) IS DISTINCT FROM ROW(OLD.status, OLD.reviewed_by, OLD.review_reason, OLD.reviewed_at))
    THEN RAISE EXCEPTION 'Technical rule version is immutable'; END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER technical_spec_rule_immutable BEFORE UPDATE ON technical_spec_alias_rule FOR EACH ROW EXECUTE FUNCTION technical_spec_rule_immutable();`);
};
exports.down = async function (knex) {
  // QA only: this removes technical review history, not raw specs or product data.
  await knex.schema.dropTable('technical_spec_review');
  await knex.schema.dropTable('technical_spec_alias_rule');
  await knex.raw(`DROP FUNCTION technical_spec_review_immutable(); DROP FUNCTION technical_spec_rule_immutable();
    DROP TRIGGER technical_fact_epoch_group ON product_group; DROP FUNCTION technical_fact_epoch_group();
    DROP TRIGGER technical_fact_epoch_variant ON product_variant; DROP FUNCTION technical_fact_epoch_variant();`);
  for (const table of ['product_group', 'product_variant']) await knex.schema.alterTable(table, (t) => t.dropColumn('technical_fact_epoch'));
  const permissionIds = knex('admin_permission').whereIn('code', ['technical_spec.verify', 'spec_alias.review']).select('id');
  await knex('admin_role_permission').whereIn('admin_permission_id', permissionIds).delete();
  await knex('admin_permission').whereIn('code', ['technical_spec.verify', 'spec_alias.review']).delete();
};
