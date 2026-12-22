// Keep the existing write interfaces as updatable, scope-checked views. No
// application role needs access to notes or specifications in the other scope.
const notes = 'note_text,added_by,created_at,updated_at,deleted_at';
const groups = 'group_name,sort_order,created_by,created_at,updated_at,deleted_at';
const items = 'spec_name,spec_value,sort_order,created_by,created_at,updated_at,deleted_at';

exports.up = async function (knex) {
  await knex.raw(`
    SET LOCAL lock_timeout='8s';
    LOCK TABLE contact_internal_note,quote_internal_note,spec_group,product_spec,
      variant_spec_group,variant_spec IN ACCESS EXCLUSIVE MODE;

    ALTER TABLE contact_internal_note RENAME TO request_internal_note;
    ALTER TABLE request_internal_note ALTER COLUMN contact_id DROP NOT NULL,
      ADD COLUMN quote_id uuid REFERENCES quote_request(id) ON DELETE CASCADE,
      ADD CONSTRAINT note_one_request CHECK (num_nonnulls(contact_id,quote_id)=1);
    INSERT INTO request_internal_note(id,quote_id,${notes}) SELECT id,quote_id,${notes} FROM quote_internal_note;
    DROP TABLE quote_internal_note;
    CREATE INDEX idx_request_note_quote ON request_internal_note(quote_id) WHERE quote_id IS NOT NULL;
    CREATE VIEW contact_internal_note AS SELECT id,contact_id,${notes}
      FROM request_internal_note WHERE contact_id IS NOT NULL WITH LOCAL CHECK OPTION;
    CREATE VIEW quote_internal_note AS SELECT id,quote_id,${notes}
      FROM request_internal_note WHERE quote_id IS NOT NULL WITH LOCAL CHECK OPTION;

    ALTER TABLE spec_group RENAME TO specification_group;
    ALTER TABLE product_spec RENAME TO specification_item;
    ALTER TABLE specification_group ALTER COLUMN product_group_id DROP NOT NULL,
      ADD COLUMN product_variant_id uuid REFERENCES product_variant(id) ON DELETE CASCADE,
      ADD CONSTRAINT spec_one_owner CHECK (num_nonnulls(product_group_id,product_variant_id)=1);
    INSERT INTO specification_group(id,product_variant_id,${groups})
      SELECT id,product_variant_id,${groups} FROM variant_spec_group;
    INSERT INTO specification_item(id,spec_group_id,${items})
      SELECT id,variant_spec_group_id,${items} FROM variant_spec;
    DROP TABLE variant_spec,variant_spec_group;
    CREATE UNIQUE INDEX uq_variant_spec_group_name_active ON specification_group(product_variant_id,group_name)
      WHERE deleted_at IS NULL AND product_variant_id IS NOT NULL;
    CREATE INDEX idx_specification_variant ON specification_group(product_variant_id) WHERE product_variant_id IS NOT NULL;

    CREATE VIEW spec_group AS SELECT id,product_group_id,${groups}
      FROM specification_group WHERE product_group_id IS NOT NULL WITH LOCAL CHECK OPTION;
    CREATE VIEW variant_spec_group AS SELECT id,product_variant_id,${groups}
      FROM specification_group WHERE product_variant_id IS NOT NULL WITH LOCAL CHECK OPTION;
    CREATE VIEW product_spec AS SELECT id,spec_group_id,${items} FROM specification_item i
      WHERE EXISTS (SELECT FROM spec_group g WHERE g.id=i.spec_group_id) WITH LOCAL CHECK OPTION;
    CREATE VIEW variant_spec AS SELECT id,spec_group_id AS variant_spec_group_id,${items} FROM specification_item i
      WHERE EXISTS (SELECT FROM variant_spec_group g WHERE g.id=i.spec_group_id) WITH LOCAL CHECK OPTION;
  `);
};

exports.down = async function (knex) {
  await knex.raw(`
    SET LOCAL lock_timeout='8s';
    LOCK TABLE request_internal_note,specification_group,specification_item IN ACCESS EXCLUSIVE MODE;
    DROP VIEW product_spec,variant_spec;
    DROP VIEW spec_group,variant_spec_group,contact_internal_note,quote_internal_note;

    CREATE TABLE quote_internal_note (LIKE request_internal_note INCLUDING DEFAULTS);
    ALTER TABLE quote_internal_note DROP COLUMN contact_id, ALTER COLUMN quote_id SET NOT NULL,
      ADD PRIMARY KEY(id), ADD CONSTRAINT fk_quote_internal_note_quote FOREIGN KEY(quote_id)
        REFERENCES quote_request(id) ON DELETE CASCADE,
      ADD CONSTRAINT chk_quote_internal_note_not_blank CHECK (btrim(note_text)<>'');
    INSERT INTO quote_internal_note(id,quote_id,${notes})
      SELECT id,quote_id,${notes} FROM request_internal_note WHERE quote_id IS NOT NULL;
    DELETE FROM request_internal_note WHERE quote_id IS NOT NULL;
    ALTER TABLE request_internal_note DROP COLUMN quote_id, ALTER COLUMN contact_id SET NOT NULL;
    ALTER TABLE request_internal_note RENAME TO contact_internal_note;
    CREATE INDEX st_fk_quote_internal_note_quote_id_idx ON quote_internal_note(quote_id);

    ALTER TABLE specification_group RENAME TO spec_group;
    ALTER TABLE specification_item RENAME TO product_spec;
    CREATE TABLE variant_spec_group (LIKE spec_group INCLUDING DEFAULTS);
    ALTER TABLE variant_spec_group DROP COLUMN product_group_id, ALTER COLUMN product_variant_id SET NOT NULL,
      ADD PRIMARY KEY(id), ADD CONSTRAINT fk_variant_spec_group_variant FOREIGN KEY(product_variant_id)
        REFERENCES product_variant(id) ON DELETE CASCADE,
      ADD CONSTRAINT chk_variant_spec_group_name_not_blank CHECK (btrim(group_name)<>'');
    CREATE TABLE variant_spec (LIKE product_spec INCLUDING DEFAULTS);
    ALTER TABLE variant_spec RENAME COLUMN spec_group_id TO variant_spec_group_id;
    ALTER TABLE variant_spec ADD PRIMARY KEY(id),
      ADD CONSTRAINT fk_variant_spec_group FOREIGN KEY(variant_spec_group_id)
        REFERENCES variant_spec_group(id) ON DELETE CASCADE,
      ADD CONSTRAINT chk_variant_spec_name_not_blank CHECK (btrim(spec_name)<>''),
      ADD CONSTRAINT chk_variant_spec_value_not_blank CHECK (btrim(spec_value)<>'');
    INSERT INTO variant_spec_group(id,product_variant_id,${groups})
      SELECT id,product_variant_id,${groups} FROM spec_group WHERE product_variant_id IS NOT NULL;
    INSERT INTO variant_spec SELECT * FROM product_spec WHERE spec_group_id IN (SELECT id FROM variant_spec_group);
    DELETE FROM spec_group WHERE product_variant_id IS NOT NULL;
    ALTER TABLE spec_group DROP COLUMN product_variant_id, ALTER COLUMN product_group_id SET NOT NULL;
    CREATE UNIQUE INDEX uq_variant_spec_group_name_active ON variant_spec_group(product_variant_id,group_name)
      WHERE deleted_at IS NULL;
    CREATE INDEX idx_variant_spec_group_variant ON variant_spec_group(product_variant_id) WHERE deleted_at IS NULL;
    CREATE INDEX idx_variant_spec_group ON variant_spec(variant_spec_group_id) WHERE deleted_at IS NULL;
    CREATE INDEX st_fk_variant_spec_group_product_variant_id_idx ON variant_spec_group(product_variant_id);
    CREATE INDEX st_fk_variant_spec_variant_spec_group_id_idx ON variant_spec(variant_spec_group_id);
    ${['quote_internal_note','variant_spec_group','variant_spec'].map(table =>
      `CREATE TRIGGER trg_${table}_updated_at BEFORE UPDATE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION st_set_updated_at();`).join('\n')}
  `);
};
