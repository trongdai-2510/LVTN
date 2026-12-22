// Product imports, gallery edits and restores must protect the same files.
// Historical usages remain available. Only live, exact references count.
exports.up = async function (knex) {
  await knex.raw(`
    SET LOCAL lock_timeout = '8s';
    LOCK TABLE product_group, product_image, file_metadata, file_usage IN SHARE ROW EXCLUSIVE MODE;

    CREATE VIEW product_file_reference AS
      SELECT 'product_image'::text AS entity_type, id AS entity_id, 'file_id'::text AS field_name, file_id
        FROM product_image WHERE deleted_at IS NULL
      UNION ALL
      SELECT 'product_group', id, 'thumbnail_file_id', thumbnail_file_id
        FROM product_group WHERE deleted_at IS NULL AND thumbnail_file_id IS NOT NULL
      UNION ALL
      SELECT 'product_group', id, 'seo_og_image_file_id', seo_og_image_file_id
        FROM product_group WHERE deleted_at IS NULL AND seo_og_image_file_id IS NOT NULL;

    CREATE UNIQUE INDEX uq_active_product_file_usage
      ON file_usage (entity_type, entity_id, field_name, file_id)
      WHERE deleted_at IS NULL AND (entity_type = 'product_image' AND field_name = 'file_id'
        OR entity_type = 'product_group' AND field_name IN ('thumbnail_file_id','seo_og_image_file_id'));

    DO $$ BEGIN
      IF EXISTS (SELECT FROM product_file_reference r JOIN file_metadata f ON f.id=r.file_id
                 WHERE f.deleted_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Active product references archived media. Review before migrating.';
      END IF;
    END $$;

    CREATE TEMP TABLE affected_product_files ON COMMIT DROP AS
      SELECT file_id FROM product_file_reference UNION
      SELECT file_id FROM file_usage WHERE deleted_at IS NULL AND
        (entity_type='product_image' AND field_name='file_id' OR
         entity_type='product_group' AND field_name IN ('thumbnail_file_id','seo_og_image_file_id'));

    UPDATE file_usage u SET deleted_at=now() WHERE u.deleted_at IS NULL AND
      (u.entity_type='product_image' AND u.field_name='file_id' OR
       u.entity_type='product_group' AND u.field_name IN ('thumbnail_file_id','seo_og_image_file_id'))
      AND NOT EXISTS (SELECT FROM product_file_reference r WHERE
        (r.entity_type,r.entity_id,r.field_name,r.file_id)=(u.entity_type,u.entity_id,u.field_name,u.file_id));

    INSERT INTO file_usage(entity_type,entity_id,field_name,file_id)
      SELECT entity_type,entity_id,field_name,file_id FROM product_file_reference ON CONFLICT DO NOTHING;

    WITH flags AS (
      SELECT a.file_id, NOT EXISTS(SELECT FROM file_usage u WHERE u.file_id=a.file_id
        AND u.deleted_at IS NULL) AS unused FROM affected_product_files a
    )
    UPDATE file_metadata f SET is_orphan=flags.unused FROM flags
      WHERE f.id=flags.file_id AND f.deleted_at IS NULL AND f.is_orphan IS DISTINCT FROM flags.unused;

    CREATE FUNCTION sync_product_file() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      prev_id uuid;
      next_id uuid;
      owner_id uuid;
      field text;
    BEGIN
      FOREACH field IN ARRAY TG_ARGV LOOP
        prev_id := NULL;
        next_id := NULL;
        IF TG_OP <> 'INSERT' AND OLD.deleted_at IS NULL THEN
          prev_id := (to_jsonb(OLD)->>field)::uuid;
        END IF;
        IF TG_OP <> 'DELETE' AND NEW.deleted_at IS NULL THEN
          next_id := (to_jsonb(NEW)->>field)::uuid;
        END IF;
        IF prev_id IS NOT DISTINCT FROM next_id THEN CONTINUE; END IF;
        owner_id := CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
        PERFORM id FROM file_metadata WHERE id IN (prev_id,next_id) ORDER BY id FOR UPDATE;
        IF prev_id IS NOT NULL THEN
          UPDATE file_usage SET deleted_at=now() WHERE entity_type=TG_TABLE_NAME AND entity_id=owner_id
            AND field_name=field AND file_id=prev_id AND deleted_at IS NULL;
          UPDATE file_metadata SET is_orphan=true WHERE id=prev_id AND NOT is_orphan
            AND NOT EXISTS (SELECT FROM file_usage WHERE file_id=prev_id AND deleted_at IS NULL);
        END IF;
        IF next_id IS NOT NULL THEN
          IF NOT EXISTS (SELECT FROM file_metadata WHERE id=next_id AND deleted_at IS NULL) THEN
            RAISE EXCEPTION 'Product file is archived or missing' USING ERRCODE='23503';
          END IF;
          UPDATE file_usage SET deleted_at=NULL WHERE id=(
            SELECT id FROM file_usage WHERE entity_type=TG_TABLE_NAME AND entity_id=owner_id
              AND field_name=field AND file_id=next_id ORDER BY deleted_at DESC NULLS FIRST LIMIT 1
          );
          IF NOT FOUND THEN
            INSERT INTO file_usage(entity_type,entity_id,field_name,file_id)
              VALUES (TG_TABLE_NAME,owner_id,field,next_id);
          END IF;
          UPDATE file_metadata SET is_orphan=false WHERE id=next_id AND is_orphan;
        END IF;
      END LOOP;
      RETURN NULL;
    END $$;

    CREATE TRIGGER sync_gallery_file AFTER INSERT OR UPDATE OF file_id,deleted_at OR DELETE ON product_image
      FOR EACH ROW EXECUTE FUNCTION sync_product_file('file_id');
    CREATE TRIGGER sync_group_files AFTER INSERT OR UPDATE OF thumbnail_file_id,seo_og_image_file_id,deleted_at
      OR DELETE ON product_group FOR EACH ROW EXECUTE FUNCTION sync_product_file('thumbnail_file_id','seo_og_image_file_id');

    CREATE FUNCTION protect_product_file() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (SELECT FROM product_file_reference WHERE file_id=NEW.id) THEN
        IF NEW.deleted_at IS NOT NULL THEN
          RAISE EXCEPTION 'Cannot archive a referenced product file' USING ERRCODE='23503';
        END IF;
        NEW.is_orphan := false;
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER protect_product_file BEFORE UPDATE OF deleted_at,is_orphan ON file_metadata
      FOR EACH ROW WHEN (NEW.deleted_at IS NOT NULL OR NEW.is_orphan) EXECUTE FUNCTION protect_product_file();
  `);
};

exports.down = async function (knex) {
  // Keep repaired links. Removing them on rollback would make live photos archivable.
  await knex.raw(`
    DROP TRIGGER protect_product_file ON file_metadata;
    DROP FUNCTION protect_product_file();
    DROP TRIGGER sync_gallery_file ON product_image;
    DROP TRIGGER sync_group_files ON product_group;
    DROP FUNCTION sync_product_file();
    DROP INDEX uq_active_product_file_usage;
    DROP VIEW product_file_reference;
  `);
};
