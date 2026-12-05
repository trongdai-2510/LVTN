import { createHash } from 'node:crypto';
import { assertUuid, PRODUCT_HIGHLIGHT_LABEL_MAX_LENGTH } from './product-group.guardrails';
import { PRODUCT_IMAGE_GALLERY_MAX_IMAGES } from './product-group.types';
import { PRODUCT_VARIANT_MAX_PUBLIC_PRICE_AMOUNT } from '../product-variant/product-variant.types';
import { revisionError } from './productRevisionPolicy';
export type ChildRevisionScope = 'variant' | 'attributes' | 'highlights' | 'gallery';
export type ChildEditKind = 'variant.update' | 'attribute.create' | 'attribute.update' | 'attribute.archive' | 'highlight.create' | 'highlight.update' | 'highlight.archive' | 'highlight.reorder' | 'gallery.replace';
export interface ProductChildEdit {
    kind: ChildEditKind;
    variant_id?: string;
    record_id?: string;
    source_fingerprint?: string;
    thumbnail_file_id?:string;
    values?: Record<string, string | number | null>;
    items?: Array<{
        id: string;
        sort_order: number;
    }>;
    images?: Array<{
        file_id: string;
        product_variant_id: string | null;
        alt_text: string | null;
    }>;
}
export function productChildRevisionSummary(revision:{id:string;status:string;product_group_id:string}){
    return{id:revision.id,status:revision.status,product_group_id:revision.product_group_id};
}
function invalid(message = 'Nội dung bản sửa dữ liệu con không hợp lệ.'): never { throw revisionError('PRODUCT_CHILD_REVISION_INVALID', message, 400); }
function record(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
        return invalid();
    return value as Record<string, unknown>;
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[]) { if (Object.keys(value).some(key => !keys.includes(key)))
    invalid(); }
function order(value: unknown) { if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 32767)
    invalid(); return value; }
function text(value: unknown, max: number, nullable = false) { if (value === null && nullable)
    return null; if (typeof value !== 'string' || value.length > max || !nullable && !value.trim())
    invalid(); return value as string; }
function uuid(field: string, value: unknown) { if (typeof value !== 'string')
    invalid(); return assertUuid(field, value as string).toLowerCase(); }
export function childRevisionScope(kind: ChildEditKind): ChildRevisionScope {
    if (kind.startsWith('attribute.'))
        return 'attributes';
    if (kind.startsWith('highlight.'))
        return 'highlights';
    if (kind === 'gallery.replace')
        return 'gallery';
    if (kind === 'variant.update')
        return 'variant';
    return invalid();
}
export function childRevisionPermissions(scope: ChildRevisionScope) { return scope === 'variant' || scope === 'attributes' ? ['product_variant.read', 'product_variant.update'] : ['product_group.read', 'product_group.update']; }
export function childRevisionNeedsVariantRead(edit:ProductChildEdit,source?:{rows:Array<Record<string,unknown>>}){
    return !!edit.variant_id||edit.kind==='gallery.replace'&&(!!edit.images?.some(image=>image.product_variant_id)||!!source?.rows.some(row=>row.product_variant_id));
}
/** A closed business command schema. No table names, SQL, paths or provider calls. */
export function parseProductChildEdit(input: unknown): ProductChildEdit {
    const raw = record(input), kind = raw.kind as ChildEditKind;
    if (!['variant.update', 'attribute.create', 'attribute.update', 'attribute.archive', 'highlight.create', 'highlight.update', 'highlight.archive', 'highlight.reorder', 'gallery.replace'].includes(kind))
        invalid();
    const scope = childRevisionScope(kind), needsVariant = scope === 'variant' || scope === 'attributes';
    const needsRecord = ['attribute.update', 'attribute.archive', 'highlight.update', 'highlight.archive'].includes(kind);
    const hasValues = ['variant.update', 'attribute.create', 'attribute.update', 'highlight.create', 'highlight.update'].includes(kind);
    exactKeys(raw, ['kind', ...(needsVariant ? ['variant_id'] : scope === 'highlights' ? ['variant_id'] : []), ...(needsRecord ? ['record_id'] : []), ...(hasValues ? ['values'] : []), ...(kind === 'highlight.create' ? ['source_fingerprint'] : []), ...(kind === 'highlight.reorder' ? ['items'] : []), ...(kind === 'gallery.replace' ? ['images','thumbnail_file_id'] : [])]);
    const result: ProductChildEdit = { kind };
    if (needsVariant || raw.variant_id !== undefined)
        result.variant_id = uuid('product_variant_id', raw.variant_id);
    if (needsRecord)
        result.record_id = uuid('record_id', raw.record_id);
    if (hasValues) {
        const values = record(raw.values), allowed = scope === 'variant' ? ['product_group_id', 'external_code', 'model_code', 'variant_name', 'detailed_description', 'public_price_mode', 'public_price_amount', 'sort_order', 'image_file_id'] : scope === 'attributes' ? ['attribute_name', 'attribute_value', 'display_order'] : kind === 'highlight.create' ? ['product_variant_id', 'source_type', 'source_id', 'display_label', 'display_value', 'sort_order'] : ['display_label', 'display_value', 'sort_order'];
        exactKeys(values, allowed);
        if (!Object.keys(values).length)
            invalid();
        const parsed: Record<string, string | number | null> = {};
        for (const [key, value] of Object.entries(values)) {
            if (key === 'sort_order' || key === 'display_order')
                parsed[key] = order(value);
            else if (key === 'public_price_amount') {
                if (value !== null && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > PRODUCT_VARIANT_MAX_PUBLIC_PRICE_AMOUNT))
                    invalid();
                parsed[key] = value as number | null;
            }
            else if (key.endsWith('_id'))
                parsed[key] = value === null && key !== 'product_group_id' ? null : uuid(key, value);
            else if (key === 'public_price_mode') {
                if (value !== 'public_price' && value !== 'contact_for_quote')
                    invalid();
                parsed[key] = value;
            }
            else if (key === 'source_type') {
                if (typeof value !== 'string' || !['manual', 'product_spec', 'variant_spec', 'variant_attribute'].includes(value))
                    invalid();
                parsed[key] = value as string;
            }
            else
                parsed[key] = text(value, key === 'display_label' ? PRODUCT_HIGHLIGHT_LABEL_MAX_LENGTH : key === 'attribute_name' || key === 'model_code' || key === 'external_code' ? 128 : key === 'variant_name' ? 255 : key === 'detailed_description' ? 200000 : 4000, ['model_code', 'external_code', 'detailed_description'].includes(key));
        }
        if (kind === 'attribute.create' && (!parsed.attribute_name || !parsed.attribute_value))
            invalid();
        if (kind === 'highlight.create' && (!parsed.source_type || !parsed.display_label || !parsed.display_value))
            invalid();
        if (kind === 'highlight.create' && (parsed.source_type === 'manual' ? parsed.source_id !== null && parsed.source_id !== undefined : !parsed.source_id))
            invalid();
        if (kind === 'highlight.create' && (parsed.product_variant_id ?? undefined) !== result.variant_id)
            invalid('Phạm vi thông số nổi bật không khớp biến thể.');
        if(kind==='highlight.create'&&parsed.source_type!=='manual'){
            if(typeof raw.source_fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(raw.source_fingerprint))invalid('Thiếu phiên bản nguồn thông số nổi bật.');
            result.source_fingerprint=raw.source_fingerprint;
        }else if(raw.source_fingerprint!==undefined)invalid();
        result.values = parsed;
    }
    if (kind === 'highlight.reorder') {
        if (!Array.isArray(raw.items) || !raw.items.length || raw.items.length > 500)
            invalid();
        result.items = raw.items.map(item => { const row = record(item); exactKeys(row, ['id', 'sort_order']); return { id: uuid('highlight_id', row.id), sort_order: order(row.sort_order) }; });
        if (new Set(result.items.map(item => item.id)).size !== result.items.length)
            invalid();
    }
    if (kind === 'gallery.replace') {
        if(raw.thumbnail_file_id!==undefined)result.thumbnail_file_id=uuid('thumbnail_file_id',raw.thumbnail_file_id);
        if (!Array.isArray(raw.images) || raw.images.length > PRODUCT_IMAGE_GALLERY_MAX_IMAGES)
            invalid();
        result.images = raw.images.map(item => { const row = record(item); exactKeys(row, ['file_id', 'product_variant_id', 'alt_text']); return { file_id: uuid('file_id', row.file_id), product_variant_id: row.product_variant_id == null ? null : uuid('product_variant_id', row.product_variant_id), alt_text: row.alt_text == null ? null : text(row.alt_text, 4000, true) }; });
        if (new Set(result.images.map(item => item.file_id)).size !== result.images.length)
            invalid();
        if(result.thumbnail_file_id&&!result.images.some(image=>image.file_id===result.thumbnail_file_id))invalid('Ảnh đại diện phải thuộc thư viện đề xuất.');
    }
    return result;
}
/** JSONB may reorder nested keys. Fingerprints remain stable after persistence. */
export function productChildFingerprint(value: unknown): string {
    function canonical(input: unknown): unknown {
        if (input instanceof Date)
            return input.toISOString();
        if (Array.isArray(input))
            return input.map(canonical);
        if (input && typeof input === 'object')
            return Object.fromEntries(Object.entries(input).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]));
        return input;
    }
    const serialized = JSON.stringify(canonical(value));
    if (serialized === undefined || Buffer.byteLength(serialized, 'utf8') > 1048576)
        throw revisionError('PRODUCT_CHILD_REVISION_LIMIT', 'Dữ liệu vượt giới hạn của một bản sửa. Hãy chia nhỏ phạm vi.', 413);
    return createHash('sha256').update(serialized).digest('hex');
}
