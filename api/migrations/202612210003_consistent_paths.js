// Only paths that identify the SAME owner must agree. For example a banner
// and a brand can both reference files without using the same file.
const relations = [
  ['quote_item', 'product_variant_id', 'product_group_id', 'product_variant', 'product_group_id'],
  ['technical_document', 'product_variant_id', 'product_group_id', 'product_variant', 'product_group_id'],
  ['pending_variant', 'pending_product_group_id', 'import_batch_id', 'pending_product_group', 'import_batch_id'],
  ['pending_variant', 'conflict_id', 'import_batch_id', 'data_conflict', 'import_batch_id'],
  ['pending_product_group', 'conflict_id', 'import_batch_id', 'data_conflict', 'import_batch_id'],
  ['import_pending_source', 'pending_variant_id', 'import_batch_id', 'pending_variant', 'import_batch_id'],
  ['import_pending_source', 'raw_data_id', 'import_batch_id', 'raw_data', 'import_batch_id'],
  ['import_error_log', 'raw_data_id', 'import_batch_id', 'raw_data', 'import_batch_id'],
  ['media_ai_job', 'item_id', 'batch_id', 'media_intake_item', 'batch_id'],
  ['media_analysis_revision', 'job_id', 'item_id', 'media_ai_job', 'item_id'],
  ['menu_item', 'parent_id', 'menu_id', 'menu_item', 'menu_id'],
];
const unique = new Map(relations.filter(r => r[3] !== 'product_variant').map(r => [r[3], r[4]]));
const parents = [
  ['menu_item', 'parent_id'],
  ['product_category', 'parent_id'],
  ['sales_tax', 'previous_id'],
  ['selection_config_revision', 'restored_from_revision_id'],
];

// Lock the actual ancestors. Two concurrent moves cannot both commit a loop.
// Check after the statement so a multi-row move sees the final tree.
function hierarchyGuard(table, parent) {
  return `
    DO $$ BEGIN
      IF EXISTS (
        WITH RECURSIVE ancestors(origin,id) AS (
          SELECT id,${parent} FROM ${table} WHERE ${parent} IS NOT NULL
          UNION
          SELECT a.origin,p.${parent} FROM ancestors a JOIN ${table} p ON p.id=a.id
            WHERE p.${parent} IS NOT NULL
        ) SELECT FROM ancestors WHERE origin=id
      ) THEN RAISE EXCEPTION 'Existing cycle in ${table}'; END IF;
    END $$;
    CREATE FUNCTION guard_${table}_chain() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE ancestor ${table}.id%TYPE := NEW.${parent};
    BEGIN
      WHILE ancestor IS NOT NULL LOOP
        IF ancestor=NEW.id THEN
          RAISE EXCEPTION 'Cycle in ${table}' USING ERRCODE='23514';
        END IF;
        SELECT p.${parent} INTO ancestor FROM ${table} p WHERE p.id=ancestor FOR SHARE;
      END LOOP;
      RETURN NULL;
    END $$;
    CREATE TRIGGER guard_chain AFTER INSERT OR UPDATE OF ${parent},id ON ${table}
      FOR EACH ROW WHEN (NEW.${parent} IS NOT NULL) EXECUTE FUNCTION guard_${table}_chain();
  `;
}

exports.up = async function (knex) {
  await knex.raw(`
    SET LOCAL lock_timeout='8s';
    ${Array.from(unique, ([table, field]) =>
      `CREATE UNIQUE INDEX uq_${table}_owner ON ${table}(id,${field});`).join('\n')}
    ${relations.map(([table, ref, owner, target, field]) =>
      `ALTER TABLE ${table} ADD CONSTRAINT fk_${table}_${ref}_owner
       FOREIGN KEY (${ref},${owner}) REFERENCES ${target}(id,${field}) DEFERRABLE INITIALLY DEFERRED;`).join('\n')}
    ${parents.map(([table, field]) => hierarchyGuard(table, field)).join('\n')}
  `);
};

exports.down = async function (knex) {
  await knex.raw(`
    ${parents.map(([table]) =>
      `DROP TRIGGER guard_chain ON ${table}; DROP FUNCTION guard_${table}_chain();`).join('\n')}
    ${relations.map(([table, ref]) =>
      `ALTER TABLE ${table} DROP CONSTRAINT fk_${table}_${ref}_owner;`).join('\n')}
    ${Array.from(unique.keys(), table => `DROP INDEX uq_${table}_owner;`).join('\n')}
  `);
};
