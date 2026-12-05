exports.up = async function (knex) {
  await knex.schema.createTable('product_group_revision', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('product_group_id').notNullable().references('id').inTable('product_group').onDelete('RESTRICT');
    t.uuid('author_id').notNullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.uuid('reviewer_id').nullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.jsonb('base_snapshot').notNullable();
    t.jsonb('patch').notNullable();
    t.string('base_fingerprint', 64).notNullable();
    t.string('patch_fingerprint', 64).notNullable();
    t.string('status', 20).notNullable().defaultTo('pending_review');
    t.text('review_reason').nullable();
    t.timestamp('submitted_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('decided_at', { useTz: true }).nullable();
    t.timestamp('published_at', { useTz: true }).nullable();
    t.index(['product_group_id', 'submitted_at']);
    t.check("status IN ('pending_review','published','rejected')");
  });
  await knex.raw(`CREATE UNIQUE INDEX product_group_revision_pending_payload ON product_group_revision(product_group_id, author_id, base_fingerprint, patch_fingerprint) WHERE status = 'pending_review';
    CREATE FUNCTION product_group_revision_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF ROW(NEW.product_group_id, NEW.author_id, NEW.base_snapshot, NEW.patch, NEW.base_fingerprint, NEW.patch_fingerprint, NEW.submitted_at)
        IS DISTINCT FROM ROW(OLD.product_group_id, OLD.author_id, OLD.base_snapshot, OLD.patch, OLD.base_fingerprint, OLD.patch_fingerprint, OLD.submitted_at)
        OR OLD.status <> 'pending_review'
      THEN RAISE EXCEPTION 'Product revision payload is immutable'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER product_group_revision_immutable BEFORE UPDATE ON product_group_revision FOR EACH ROW EXECUTE FUNCTION product_group_revision_immutable();`);
};
exports.down = async function (knex) {
  // QA only. Export revision history before considering this destructive rollback.
  await knex.schema.dropTable('product_group_revision');
  await knex.raw('DROP FUNCTION product_group_revision_immutable()');
};
