// A mandatory parent already guarantees the batch through its composite FK.
// Keep the shared batch column: it prevents linking records from different imports.
const batchEdges = [
  ['pending_variant', 'fk_pending_variant_batch', 'import_batch_id', 'import_batch'],
  ['import_pending_source', 'import_pending_source_import_batch_id_foreign', 'import_batch_id', 'import_batch'],
  ['media_ai_job', 'media_ai_job_batch_id_foreign', 'batch_id', 'media_intake_batch'],
];

// Every scope column is NOT NULL. A nullable reference can be absent, but when
// present the pair enforces both identity and scope. Preserve the delete action
// of the original single-column FK, including which column may be set to NULL.
// table, reference, scope, parent, parent scope, original FK, delete action, optional pair name
const scopedEdges = [
  ['pending_variant', 'pending_product_group_id', 'import_batch_id', 'pending_product_group', 'import_batch_id', 'fk_pending_variant_group', 'CASCADE'],
  ['pending_variant', 'conflict_id', 'import_batch_id', 'data_conflict', 'import_batch_id', 'fk_pending_variant_conflict', 'SET NULL'],
  ['pending_product_group', 'conflict_id', 'import_batch_id', 'data_conflict', 'import_batch_id', 'fk_pending_product_group_conflict', 'SET NULL'],
  ['import_pending_source', 'pending_variant_id', 'import_batch_id', 'pending_variant', 'import_batch_id', 'import_pending_source_pending_variant_id_foreign', 'CASCADE'],
  ['import_pending_source', 'raw_data_id', 'import_batch_id', 'raw_data', 'import_batch_id', 'import_pending_source_raw_data_id_foreign', 'CASCADE'],
  ['import_error_log', 'raw_data_id', 'import_batch_id', 'raw_data', 'import_batch_id', 'fk_import_error_log_raw_data', 'SET NULL'],
  ['media_ai_job', 'item_id', 'batch_id', 'media_intake_item', 'batch_id', 'media_ai_job_item_id_foreign', 'CASCADE'],
  ['media_analysis_revision', 'job_id', 'item_id', 'media_ai_job', 'item_id', 'media_analysis_revision_job_id_foreign', 'SET NULL'],
  ['menu_item', 'parent_id', 'menu_id', 'menu_item', 'menu_id', 'fk_menu_item_parent', 'RESTRICT'],
  ['product_image', 'product_variant_id', 'product_group_id', 'product_variant', 'product_group_id', 'fk_product_image_variant', 'RESTRICT', 'fk_product_image_variant_group'],
  ['product_highlight_spec', 'product_variant_id', 'product_group_id', 'product_variant', 'product_group_id', 'fk_product_highlight_spec_variant', 'CASCADE', 'fk_product_highlight_spec_variant_group'],
  ['quote_item', 'product_variant_id', 'product_group_id', 'product_variant', 'product_group_id', 'fk_quote_item_variant', 'RESTRICT'],
  ['technical_document', 'product_variant_id', 'product_group_id', 'product_variant', 'product_group_id', 'fk_technical_document_variant', 'RESTRICT'],
];

function rebuildKeys(rollback) {
  return scopedEdges.map(([table, ref, scope, parent, owner, single, action, name]) => {
    const pair = name ?? `fk_${table}_${ref}_owner`;
    const onDelete = action === 'SET NULL' ? `SET NULL (${ref})` : action;
    // Variant moves update the parent and children in separate statements.
    const timing = rollback || parent === 'product_variant' ? 'DEFERRED' : 'IMMEDIATE';
    return `ALTER TABLE ${table}
      DROP CONSTRAINT ${pair},
      ${rollback
        ? `ADD CONSTRAINT ${single} FOREIGN KEY (${ref}) REFERENCES ${parent}(id) ON DELETE ${action}`
        : `DROP CONSTRAINT ${single}`},
      ADD CONSTRAINT ${pair} FOREIGN KEY (${ref},${scope}) REFERENCES ${parent}(id,${owner})
        ${rollback ? '' : 'ON DELETE ' + onDelete} DEFERRABLE INITIALLY ${timing};`;
  }).join('\n');
}

// The two composite FKs check both sides of an import source on insert.
// Only the immutability rule still needs a trigger.
function sourceGuard(rollback) {
  const checkBatch = `
    IF NOT EXISTS (
      SELECT FROM pending_variant p JOIN raw_data r USING (import_batch_id)
      WHERE p.id = NEW.pending_variant_id AND r.id = NEW.raw_data_id
        AND p.import_batch_id = NEW.import_batch_id
    ) THEN RAISE EXCEPTION 'Import source association must stay inside its batch'; END IF;`;
  return `
    CREATE OR REPLACE FUNCTION import_pending_source_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP='UPDATE' AND NEW IS DISTINCT FROM OLD THEN
        RAISE EXCEPTION 'Import source association is immutable';
      END IF;
      ${rollback ? checkBatch : ''}
      RETURN NEW;
    END $$;
    CREATE OR REPLACE TRIGGER import_pending_source_guard
      BEFORE ${rollback ? 'INSERT OR ' : ''}UPDATE ON import_pending_source
      FOR EACH ROW EXECUTE FUNCTION import_pending_source_guard();`;
}

exports.up = async function (knex) {
  await knex.raw(`
    SET LOCAL lock_timeout = '8s';
    ${rebuildKeys(false)}
    ${sourceGuard(false)}
    ${batchEdges.map(([table, name]) => `ALTER TABLE ${table} DROP CONSTRAINT ${name};`).join('\n')}

    -- The conversation owner is authoritative. Keep actor_id for the per-user
    -- idempotency key, but a proposal must never belong to someone else's chat.
    CREATE UNIQUE INDEX uq_nia_conversation_owner ON nia_conversation(id,owner_id);
    ALTER TABLE nia_action_proposal
      DROP CONSTRAINT nia_action_proposal_conversation_id_foreign,
      DROP CONSTRAINT nia_action_proposal_actor_id_foreign,
      ADD CONSTRAINT fk_nia_proposal_conversation_owner FOREIGN KEY (conversation_id,actor_id)
        REFERENCES nia_conversation(id,owner_id) ON DELETE CASCADE;
  `);
};

exports.down = async function (knex) {
  await knex.raw(`
    SET LOCAL lock_timeout = '8s';
    ALTER TABLE nia_action_proposal DROP CONSTRAINT fk_nia_proposal_conversation_owner,
      ADD CONSTRAINT nia_action_proposal_conversation_id_foreign FOREIGN KEY (conversation_id)
        REFERENCES nia_conversation(id) ON DELETE CASCADE,
      ADD CONSTRAINT nia_action_proposal_actor_id_foreign FOREIGN KEY (actor_id)
        REFERENCES admin_user(id) ON DELETE RESTRICT;
    DROP INDEX uq_nia_conversation_owner;
    ${sourceGuard(true)}
    ${batchEdges.map(([table, name, ref, parent]) =>
      `ALTER TABLE ${table} ADD CONSTRAINT ${name} FOREIGN KEY (${ref}) REFERENCES ${parent}(id) ON DELETE CASCADE;`
    ).join('\n')}
    ${rebuildKeys(true)}
  `);
};
