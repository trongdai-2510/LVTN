import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { parseProductChildEdit, productChildFingerprint, childRevisionPermissions, childRevisionScope } from '../../src/modules/product-group/productChildRevisionPolicy';
const variant = randomUUID(), attribute = randomUUID(), file = randomUUID();
test('child revisions use closed commands and preserve full manufacturer model values', () => {
    const edit = { kind: 'variant.update', variant_id: variant, values: { model_code: 'Maker-001-Long/AC-400V', detailed_description: 'Proposed description' } };
    assert.deepEqual(parseProductChildEdit(edit), edit);
    assert.equal(parseProductChildEdit({ ...edit, variant_id: variant.toUpperCase() }).variant_id, variant);
    for (const key of ['sql', 'table', 'publish_status', 'review_status', 'sku'])
        assert.throws(() => parseProductChildEdit({ ...edit, values: { [key]: 'injected' } }), { code: 'PRODUCT_CHILD_REVISION_INVALID' });
    assert.throws(() => parseProductChildEdit({ ...edit, extra: true }), { code: 'PRODUCT_CHILD_REVISION_INVALID' });
});
test('attributes require exact source IDs and typed nonempty values without promoting raw data to verified facts', () => {
    assert.deepEqual(parseProductChildEdit({ kind: 'attribute.update', variant_id: variant, record_id: attribute, values: { attribute_value: '150 W', display_order: 2 } }).values, { attribute_value: '150 W', display_order: 2 });
    for (const patch of [{ variant_id: 'bad' }, { record_id: 'bad' }, { values: { attribute_value: '' } }, { values: { display_order: -1 } }, { values: { display_order: 1.5 } }, { values: { verified: true } }])
        assert.throws(() => parseProductChildEdit({ kind: 'attribute.update', variant_id: variant, record_id: attribute, values: { attribute_value: '150 W' }, ...patch }));
    assert.throws(() => parseProductChildEdit({ kind: 'attribute.create', variant_id: variant, values: { attribute_name: 'IP' } }));
});
test('highlight source and variant scopes must agree; reorder commands cannot repeat IDs', () => {
    const edit = { kind: 'highlight.create', variant_id: variant,source_fingerprint:'a'.repeat(64), values: { product_variant_id: variant, source_type: 'variant_attribute', source_id: attribute, display_label: 'Công suất', display_value: '100 W', sort_order: 0 } };
    assert.equal(parseProductChildEdit(edit).variant_id, variant);
    assert.throws(() => parseProductChildEdit({ ...edit, variant_id: randomUUID() }));
    assert.throws(() => parseProductChildEdit({ ...edit, values: { ...edit.values, display_label: 'x'.repeat(129) } }));
    assert.throws(() => parseProductChildEdit({ ...edit, values: { ...edit.values, source_type: 'manual' } }));
    assert.throws(() => parseProductChildEdit({ ...edit, values: { ...edit.values, source_type: ['variant_attribute'] } }));
    assert.throws(() => parseProductChildEdit({ kind: 'highlight.reorder', items: [{ id: attribute, sort_order: 0 }, { id: attribute, sort_order: 1 }] }));
});
test('gallery replacement has explicit empty/delete semantics, bounded images and no duplicate or foreign command fields', () => {
    assert.deepEqual(parseProductChildEdit({ kind: 'gallery.replace', images: [] }).images, []);
    const image = { file_id: file, product_variant_id: variant, alt_text: 'Exact manufacturer model' };
    assert.deepEqual(parseProductChildEdit({ kind: 'gallery.replace', images: [image] }).images, [image]);
    assert.equal(parseProductChildEdit({kind:'gallery.replace',images:[image],thumbnail_file_id:image.file_id}).thumbnail_file_id,image.file_id);
    for(const thumbnail_file_id of [randomUUID(),'bad',null])assert.throws(()=>parseProductChildEdit({kind:'gallery.replace',images:[image],thumbnail_file_id}));
    for (const images of [[image, image], Array.from({ length: 81 }, () => ({ ...image, file_id: randomUUID() })), [{ ...image, sql: 'injected' }]])
        assert.throws(() => parseProductChildEdit({ kind: 'gallery.replace', images }));
});
test('variant commands do not smuggle invalid prices, order values or extra workflow transitions', () => {
    for (const values of [{ public_price_amount: Infinity }, { public_price_amount: 0 }, { public_price_mode: 'free' }, { sort_order: 32768 }, { image_file_id: 'bad' }, { product_group_id: null }])
        assert.throws(() => parseProductChildEdit({ kind: 'variant.update', variant_id: variant, values }));
    assert.equal(parseProductChildEdit({ kind: 'variant.update', variant_id: variant, values: { image_file_id: null } }).values?.image_file_id, null);
});
test('child author permissions follow the actual edited business module', () => {
    assert.deepEqual(childRevisionPermissions(childRevisionScope('attribute.update')), ['product_variant.read', 'product_variant.update']);
    assert.deepEqual(childRevisionPermissions(childRevisionScope('gallery.replace')), ['product_group.read', 'product_group.update']);
});
test('child fingerprints survive nested JSONB key ordering and Date serialization while detecting actual changes', () => {
    const first = { variant: { id: variant, updated_at: new Date('2026-11-22T00:00:00Z') }, rows: [{ value: '100 W', id: attribute }] };
    const reordered = { rows: [{ id: attribute, value: '100 W' }], variant: { updated_at: '2026-11-22T00:00:00.000Z', id: variant } };
    assert.equal(productChildFingerprint(first), productChildFingerprint(reordered));
    assert.notEqual(productChildFingerprint(first), productChildFingerprint({ ...first, rows: [{ value: '150 W', id: attribute }] }));
    assert.notEqual(productChildFingerprint([1, 2]), productChildFingerprint([2, 1]));
});
test('oversized child snapshots reject explicitly instead of hashing a partial scope', () => {
    assert.throws(() => productChildFingerprint({ value: 'x'.repeat(1048577) }), { code: 'PRODUCT_CHILD_REVISION_LIMIT' });
});
