// Compare the entire immutable event, including columns introduced by later
// additive migrations. Only FK-driven tombstones may change source references.
exports.requestEventIntegritySql = `CREATE OR REPLACE FUNCTION business_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE keys text[] := ARRAY['contact_id','quote_id','import_batch_id','product_revision_id'];
        tables text[] := ARRAY['contact_request','quote_request','import_batch','product_group_revision'];
        previous_ref text; next_ref text; parent_exists boolean; i integer;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Business events are append-only'; END IF;
  IF (to_jsonb(NEW)-keys) IS DISTINCT FROM (to_jsonb(OLD)-keys) THEN RAISE EXCEPTION 'Business events are append-only'; END IF;
  FOR i IN 1..array_length(keys,1) LOOP
    previous_ref := to_jsonb(OLD)->>keys[i]; next_ref := to_jsonb(NEW)->>keys[i];
    IF previous_ref IS DISTINCT FROM next_ref THEN
      IF previous_ref IS NULL OR next_ref IS NOT NULL THEN RAISE EXCEPTION 'Cannot rewire a business event'; END IF;
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE id=$1)', tables[i]) INTO parent_exists USING previous_ref::uuid;
      IF parent_exists THEN RAISE EXCEPTION 'Cannot rewire a business event'; END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;`;
