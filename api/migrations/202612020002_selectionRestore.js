exports.up=async function(knex){
  await knex.schema.alterTable('selection_config_revision',t=>{t.uuid('restored_from_revision_id').references('id').inTable('selection_config_revision').onDelete('RESTRICT');t.text('restore_reason');});
  await knex.raw(`ALTER TABLE selection_config_revision ADD CONSTRAINT selection_restore_shape CHECK((restored_from_revision_id IS NULL AND restore_reason IS NULL) OR (restored_from_revision_id IS NOT NULL AND restore_reason IS NOT NULL AND length(btrim(restore_reason)) BETWEEN 1 AND 2000));
    CREATE FUNCTION selection_restore_origin_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP='UPDATE' AND ROW(NEW.restored_from_revision_id,NEW.restore_reason) IS DISTINCT FROM ROW(OLD.restored_from_revision_id,OLD.restore_reason) THEN RAISE EXCEPTION 'Selection restore origin is immutable'; END IF;
      IF NEW.restored_from_revision_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM selection_config_revision r WHERE r.id=NEW.restored_from_revision_id AND r.category_id=NEW.category_id AND r.status='published' AND r.fingerprint=NEW.fingerprint AND r.profile=NEW.profile) THEN RAISE EXCEPTION 'Selection restore origin must be an approved matching revision in the same category'; END IF;
      RETURN NEW;
    END $$; CREATE TRIGGER selection_restore_origin_guard BEFORE INSERT OR UPDATE ON selection_config_revision FOR EACH ROW EXECUTE FUNCTION selection_restore_origin_guard();`);
};
exports.down=async function(knex){await knex.raw('DROP TRIGGER selection_restore_origin_guard ON selection_config_revision; DROP FUNCTION selection_restore_origin_guard(); ALTER TABLE selection_config_revision DROP CONSTRAINT selection_restore_shape');await knex.schema.alterTable('selection_config_revision',t=>{t.dropColumn('restored_from_revision_id');t.dropColumn('restore_reason');});};
