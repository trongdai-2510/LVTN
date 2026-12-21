import type { Knex } from 'knex';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { assertUuid } from './product-group.guardrails';
import { revisionError, revisionSnapshot } from './productRevisionPolicy';
import {lockAndAssertActiveProductGroupReferences} from './productGroupTransactionGuard';
import { childRevisionPermissions, childRevisionScope, childRevisionNeedsVariantRead,parseProductChildEdit, productChildFingerprint, type ChildRevisionScope, type ProductChildEdit } from './productChildRevisionPolicy';
import {assertHighlightSource} from './productHighlightSource';
export interface ProductChildSource {
    version: 1;
    scope: ChildRevisionScope;
    group: Record<string, unknown>;
    variant: Record<string, unknown> | null;
    rows: Array<Record<string, unknown>>;
    images: Array<Record<string, unknown>>;
}
export interface StoredChildRevision {
    id: string;
    product_group_id: string;
    author_id: string;
    status: 'pending_review' | 'published' | 'rejected';
    base_snapshot: ProductChildSource;
    patch: {
        child_edit: ProductChildEdit;
    };
    base_fingerprint: string;
    patch_fingerprint: string;
}
type LockMode = 'share' | 'update';
function locked(query: Knex.QueryBuilder, mode: LockMode) { return mode === 'update' ? query.forUpdate() : query.forShare(); }
function isPublished(row: Record<string, unknown> | null) { return !!row && !row.deleted_at && row.review_status === 'approved' && row.publish_status === 'published'; }
/** Parent before variant before child rows. Raw source timestamps enter the hash;
 * public view counters cannot invalidate a business preview. Publication epochs
 * still detect unpublish/republish cycles even when the final fields agree.
 */
export async function loadProductChildSource(trx: Knex.Transaction, groupId: string, scope: ChildRevisionScope, variantId?: string, mode: LockMode = 'update'): Promise<ProductChildSource> {
    const id = assertUuid('product_group_id', groupId).toLowerCase();
    variantId = variantId === undefined ? undefined : assertUuid('product_variant_id', variantId).toLowerCase();
    const group = await locked(trx('product_group').where({ id }).select('*', trx.raw('updated_at::text as exact_updated_at')), mode).first();
    if (!group || group.deleted_at)
        throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED', 'Không tìm thấy sản phẩm đang sử dụng.', 409);
    if(mode==='update'){
        if(group.status!=='active')throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED','Sản phẩm không còn ở trạng thái hoạt động.',409);
        await lockAndAssertActiveProductGroupReferences(trx,{category_id:group.category_id,brand_id:group.brand_id});
    }
    let variant: Record<string, unknown> | null = null;
    if (variantId) {
        variant = await locked(trx('product_variant').where({ id: assertUuid('product_variant_id', variantId), product_group_id: id }).select('*', trx.raw('updated_at::text as exact_updated_at')), mode).first() ?? null;
        if (!variant || variant.deleted_at)
            throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED', 'Biến thể đã thay đổi nhóm hoặc được lưu trữ.', 409);
    }
    if ((scope === 'variant' || scope === 'attributes') && !variant)
        throw revisionError('PRODUCT_CHILD_REVISION_INVALID', 'Cần chọn chính xác biến thể.', 400);
    const query = scope === 'attributes' || scope === 'variant'
        ? trx('variant_attribute').where({ product_variant_id: variantId })
        : scope === 'gallery' ? trx('product_image').where({ product_group_id: id })
            : trx('product_highlight_spec').where({ product_group_id: id }).modify(builder => variantId ? builder.where({ product_variant_id: variantId }) : builder.whereNull('product_variant_id'));
    // Existing imports can have more than 80 images. Read the complete bounded
    // legacy source so an explicit <=80-image revision can repair it safely.
    // The replacement command keeps its 80-image business limit.
    const limit = scope === 'highlights' ? 500 : 5000;
    const rows = await locked(query.whereNull('deleted_at').orderBy('id').limit(limit + 1).select('*', trx.raw('updated_at::text as exact_updated_at')), mode);
    if (rows.length > limit)
        throw revisionError('PRODUCT_CHILD_REVISION_LIMIT', 'Phạm vi dữ liệu quá lớn cho một bản sửa; không thể xem trước một phần.', 413);
    const images = scope === 'variant' ? await locked(trx('product_image').where({ product_variant_id: variantId }).whereNull('deleted_at').orderBy('id').limit(81).select('*', trx.raw('updated_at::text as exact_updated_at')), mode) : [];
    if (images.length > 80)
        throw revisionError('PRODUCT_CHILD_REVISION_LIMIT', 'Số ảnh biến thể vượt giới hạn của một bản sửa.', 413);
    const source: ProductChildSource = { version: 1, scope, group: { ...revisionSnapshot(group), id, publication_epoch: String(group.technical_fact_epoch) }, variant, rows, images };
    productChildFingerprint(source); // Reject oversized sources, never silently truncate.
    return source;
}
export async function readProductChildContext<T>(db: Knex, groupId: string, scope: ChildRevisionScope, variantId: string | undefined, read: (trx: Knex.Transaction, source: ProductChildSource, fingerprint: string) => Promise<T>): Promise<T> {
    return db.transaction(async (trx) => {
        const source = await loadProductChildSource(trx, groupId, scope, variantId, 'share');
        return read(trx, source, productChildFingerprint(source));
    });
}
function assertEditTargets(source: ProductChildSource, edit: ProductChildEdit) {
    if (edit.variant_id !== (source.variant?.id ?? undefined))
        throw revisionError('PRODUCT_CHILD_REVISION_INVALID', 'Biến thể không khớp phạm vi bản sửa.', 400);
    if (edit.record_id && !source.rows.some(row => row.id === edit.record_id))
        throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED', 'Thông số đã thay đổi hoặc không còn trong phạm vi này.', 409);
    if (edit.items?.some(item => !source.rows.some(row => row.id === item.id)))
        throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED', 'Danh sách thông số đã thay đổi. Hãy tải lại trước khi sắp xếp.', 409);
}
/** Read classification and an ordinary draft write share the same transaction.
 * A publication transition cannot slip between the decision and the write.
 * The caller supplies its existing business repository operation for draft data.
 */
export async function mutateProductChild<T>(db: Knex, input: {
    group_id: string;
    actor_id: string;
    edit: ProductChildEdit;
    expected_fingerprint?: string;
    require_review?: boolean;
}, apply: (trx: Knex.Transaction, edit: ProductChildEdit, source: ProductChildSource) => Promise<T>): Promise<{
    kind: 'applied';
    result: T;
} | {
    kind: 'pending_review';
    revision: StoredChildRevision;
    source: ProductChildSource;
}> {
    const edit = parseProductChildEdit(input.edit), scope = childRevisionScope(edit.kind);
    return db.transaction(async (trx) => {
        const required=childRevisionPermissions(scope);
        if(childRevisionNeedsVariantRead(edit)&&!required.includes('product_variant.read'))required.push('product_variant.read');
        await authorizeEffectiveActor(trx, input.actor_id, required);
        const source = await loadProductChildSource(trx, input.group_id, scope, edit.variant_id);
        if(childRevisionNeedsVariantRead(edit,source)&&!required.includes('product_variant.read'))await authorizeEffectiveActor(trx,input.actor_id,['product_variant.read']);
        assertEditTargets(source, edit);
        if((edit.kind==='highlight.create'&&source.rows.length>=500)||(edit.kind==='attribute.create'&&source.rows.length>=5000))throw revisionError('PRODUCT_CHILD_REVISION_LIMIT','Phạm vi đã đạt giới hạn thông số. Hãy lưu trữ dòng không còn dùng trước khi thêm.',413);
        await assertHighlightSource(trx,input.group_id,edit,true);
        const fingerprint = productChildFingerprint(source);
        const targetsVariant = scope === 'variant' || scope === 'attributes' || scope === 'highlights' && source.variant !== null;
        const requiresReview = input.require_review || isPublished(targetsVariant ? source.variant : source.group);
        if ((requiresReview || input.expected_fingerprint !== undefined) && input.expected_fingerprint !== fingerprint)
            throw revisionError('PRODUCT_REVISION_STALE', 'Dữ liệu đã thay đổi hoặc thiếu phiên bản xem trước. Hãy tải lại trước khi lưu bản sửa.', 409);
        // Reserve space for the normalized command and new raw-row metadata.
        // This conservative bound prevents a valid preview becoming a permanently
        // unpublishable revision solely because its resulting source exceeds 1 MiB.
        // Archives shrink their source; they must remain available near the cap.
        if(!edit.kind.endsWith('.archive'))productChildFingerprint({source,edit,result_metadata_reserve:' '.repeat(4096+(edit.images?.length??0)*512)});
        if (!requiresReview){
            const result=await apply(trx,edit,source);
            // A draft callback is still a real business write. Re-read the entire
            // result inside this transaction so a limit failure rolls it all back.
            const destination=edit.kind==='variant.update'&&typeof edit.values?.product_group_id==='string'?edit.values.product_group_id:input.group_id;
            await loadProductChildSource(trx,destination,scope,edit.variant_id,'share');
            return {kind:'applied',result};
        }
        const patch = { child_edit: edit }, identity = { product_group_id: assertUuid('product_group_id', input.group_id).toLowerCase(), author_id: input.actor_id, base_fingerprint: fingerprint, patch_fingerprint: productChildFingerprint(patch), status: 'pending_review' };
        const existing = await trx('product_group_revision').where(identity).first();
        if (existing)
            return { kind: 'pending_review', revision: existing as StoredChildRevision, source };
        const [revision] = await trx('product_group_revision').insert({ ...identity, base_snapshot: source, patch }).returning('*');
        await trx('audit_log').insert({ entity_type: 'product_group_revision', entity_id: revision.id, actor_id: input.actor_id, action: 'create', new_value: JSON.stringify({ product_group_id: input.group_id, patch, status: 'pending_review' }), changed_fields: ['child_edit'] });
        const { appendBusinessEvent } = await import('../operations/operationsEvents');
        await appendBusinessEvent(trx, 'product_revision', revision.id, 'review_requested', input.actor_id, { product_group_id: input.group_id, child_kind: edit.kind });
        return { kind: 'pending_review', revision: revision as StoredChildRevision, source };
    });
}
