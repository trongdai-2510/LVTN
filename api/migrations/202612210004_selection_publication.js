// A published revision occupies exactly one epoch in one category. Derive
// the current revision from that pair instead of a second FK back to it.
exports.up = async function (knex) {
  await knex.raw(`
    SET LOCAL lock_timeout='8s';
    LOCK TABLE selection_category_config,selection_config_revision IN ACCESS EXCLUSIVE MODE;
    CREATE UNIQUE INDEX uq_selection_published_epoch
      ON selection_config_revision(category_id,base_epoch) WHERE status='published';
    CREATE VIEW selection_publication AS
      SELECT c.category_id,c.epoch,r.id,r.revision_no,r.profile
        FROM selection_category_config c JOIN selection_config_revision r
        ON r.category_id=c.category_id AND r.base_epoch=c.epoch-1
        WHERE r.status='published' AND c.epoch>0;
    DO $$ BEGIN
      IF EXISTS (SELECT FROM selection_category_config c LEFT JOIN selection_publication p USING(category_id)
        WHERE c.published_revision_id IS DISTINCT FROM p.id OR (c.epoch>0 AND p.id IS NULL)) THEN
        RAISE EXCEPTION 'Published revision does not match category epoch';
      END IF;
    END $$;
    DROP TRIGGER selection_config_pointer_guard ON selection_category_config;
    DROP FUNCTION selection_config_pointer_guard();
    ALTER TABLE selection_category_config DROP COLUMN published_revision_id;

    CREATE FUNCTION check_selection_publication() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP='DELETE' THEN
        IF OLD.status='published' THEN
          RAISE EXCEPTION 'Published history cannot be deleted' USING ERRCODE='23503';
        END IF;
      ELSIF TG_TABLE_NAME='selection_category_config' THEN
        IF (TG_OP='UPDATE' AND NEW.epoch<OLD.epoch) OR (NEW.epoch>0 AND NOT EXISTS (
          SELECT FROM selection_config_revision WHERE category_id=NEW.category_id
          AND base_epoch=NEW.epoch-1 AND status='published'
        )) THEN RAISE EXCEPTION 'Invalid publication epoch' USING ERRCODE='23514'; END IF;
      ELSIF NEW.status='published' AND NOT EXISTS (
        SELECT FROM selection_category_config WHERE category_id=NEW.category_id AND epoch>NEW.base_epoch
      ) THEN RAISE EXCEPTION 'Publication missing epoch advance' USING ERRCODE='23514';
      END IF;
      RETURN NULL;
    END $$;
    CREATE TRIGGER check_publication_epoch AFTER INSERT OR UPDATE OF epoch ON selection_category_config
      FOR EACH ROW EXECUTE FUNCTION check_selection_publication();
    CREATE CONSTRAINT TRIGGER check_publication_revision AFTER INSERT OR UPDATE OR DELETE
      ON selection_config_revision DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION check_selection_publication();
  `);
};

exports.down = async function (knex) {
  await knex.raw(`
    DROP TRIGGER check_publication_epoch ON selection_category_config;
    DROP TRIGGER check_publication_revision ON selection_config_revision;
    DROP FUNCTION check_selection_publication();
    ALTER TABLE selection_category_config ADD COLUMN published_revision_id uuid
      CONSTRAINT selection_category_config_published_revision_id_foreign
      REFERENCES selection_config_revision(id) ON DELETE RESTRICT;
    UPDATE selection_category_config c SET published_revision_id=p.id FROM selection_publication p
      WHERE c.category_id=p.category_id;
    DROP VIEW selection_publication;
    DROP INDEX uq_selection_published_epoch;
    CREATE FUNCTION selection_config_pointer_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.published_revision_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM selection_config_revision r WHERE r.id=NEW.published_revision_id
          AND r.category_id=NEW.category_id AND r.status='published'
      ) THEN RAISE EXCEPTION 'Selection publication must reference an approved revision in the same category'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER selection_config_pointer_guard BEFORE INSERT OR UPDATE ON selection_category_config
      FOR EACH ROW EXECUTE FUNCTION selection_config_pointer_guard();
  `);
};
