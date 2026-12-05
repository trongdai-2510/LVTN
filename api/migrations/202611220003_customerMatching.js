exports.up=async function(knex){
  await knex.schema.createTable('customer_match_review',t=>{
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('contact_id').unique().references('id').inTable('contact_request').onDelete('CASCADE');
    t.uuid('quote_id').unique().references('id').inTable('quote_request').onDelete('CASCADE');
    t.string('reason',40).notNullable();t.boolean('candidates_truncated').notNullable().defaultTo(false);
    t.string('status',16).notNullable().defaultTo('pending');t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
    t.uuid('resolved_by').references('id').inTable('admin_user').onDelete('RESTRICT');t.timestamp('resolved_at',{useTz:true});
    t.uuid('resolved_customer_id').references('id').inTable('customer_profile').onDelete('SET NULL');
    t.index(['status','created_at']);
  });
  await knex.schema.createTable('customer_match_candidate',t=>{
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));t.uuid('review_id').notNullable().references('id').inTable('customer_match_review').onDelete('CASCADE');
    t.uuid('original_customer_id').notNullable();t.uuid('customer_id').references('id').inTable('customer_profile').onDelete('SET NULL');
    t.unique(['review_id','original_customer_id']);
  });
  await knex.raw(`ALTER TABLE customer_match_review ADD CONSTRAINT match_review_one_source CHECK((contact_id IS NOT NULL)::int+(quote_id IS NOT NULL)::int=1);
    ALTER TABLE customer_match_review ADD CONSTRAINT match_review_reason CHECK(reason IN ('ambiguous_identifiers','conflicting_identifiers','insufficient_identifiers'));
    ALTER TABLE customer_match_review ADD CONSTRAINT match_review_status CHECK(status IN ('pending','resolved'));
    ALTER TABLE customer_match_review ADD CONSTRAINT match_review_confirmation CHECK((status='pending' AND resolved_by IS NULL AND resolved_at IS NULL AND resolved_customer_id IS NULL) OR (status='resolved' AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL));
    ALTER TABLE customer_match_candidate ADD CONSTRAINT match_candidate_identity CHECK(customer_id IS NULL OR customer_id=original_customer_id);
    CREATE FUNCTION customer_match_review_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP='DELETE' THEN
        IF (OLD.contact_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM contact_request WHERE id=OLD.contact_id)) OR (OLD.quote_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM quote_request WHERE id=OLD.quote_id)) THEN RETURN OLD; END IF;
        RAISE EXCEPTION 'Customer matching evidence is immutable';
      END IF;
      IF ROW(NEW.id,NEW.contact_id,NEW.quote_id,NEW.reason,NEW.candidates_truncated,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.contact_id,OLD.quote_id,OLD.reason,OLD.candidates_truncated,OLD.created_at) OR (OLD.status='resolved' AND NOT(NEW.status=OLD.status AND NEW.resolved_by=OLD.resolved_by AND NEW.resolved_at=OLD.resolved_at AND OLD.resolved_customer_id IS NOT NULL AND NEW.resolved_customer_id IS NULL AND NOT EXISTS(SELECT 1 FROM customer_profile WHERE id=OLD.resolved_customer_id))) THEN RAISE EXCEPTION 'Customer matching evidence is immutable'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER customer_match_review_immutable BEFORE UPDATE OR DELETE ON customer_match_review FOR EACH ROW EXECUTE FUNCTION customer_match_review_immutable();
    CREATE FUNCTION customer_match_candidate_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP='DELETE' AND NOT EXISTS(SELECT 1 FROM customer_match_review WHERE id=OLD.review_id) THEN RETURN OLD; END IF;
      IF TG_OP='UPDATE' AND ROW(NEW.id,NEW.review_id,NEW.original_customer_id) IS NOT DISTINCT FROM ROW(OLD.id,OLD.review_id,OLD.original_customer_id) AND OLD.customer_id IS NOT NULL AND NEW.customer_id IS NULL AND NOT EXISTS(SELECT 1 FROM customer_profile WHERE id=OLD.customer_id) THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Customer matching candidates are immutable';
    END $$;
    CREATE TRIGGER customer_match_candidate_immutable BEFORE UPDATE OR DELETE ON customer_match_candidate FOR EACH ROW EXECUTE FUNCTION customer_match_candidate_immutable();`);
  await knex('admin_permission').insert({id:knex.raw('gen_random_uuid()'),code:'customer_match.resolve',description:'Xác nhận hồ sơ khách liên kết với yêu cầu có thông tin định danh mâu thuẫn; không gộp hoặc sửa hồ sơ.'}).onConflict('code').ignore();
};
exports.down=async function(knex){
  await knex.schema.dropTableIfExists('customer_match_candidate');await knex.schema.dropTableIfExists('customer_match_review');
  await knex.raw('DROP FUNCTION IF EXISTS customer_match_candidate_immutable(); DROP FUNCTION IF EXISTS customer_match_review_immutable();');
};
