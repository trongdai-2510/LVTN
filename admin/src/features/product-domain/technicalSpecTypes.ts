export interface ParsedTechnicalSpec {
  display_label?: string; typed_value?: string | string[] | boolean;
  key: string | null; status: 'candidate' | 'unknown' | 'invalid' | 'ambiguous'; reasons: string[];
  quantity: { min: number | null; max: number | null; unit: string; relation: 'eq' | 'range' | 'gte' | 'lte' | 'gt' | 'lt' } | null;
  text: string | null; qualifiers: { voltage_v?: number; current_type?: 'AC' | 'DC' };
  rule_id: string | null; rule_version: number | null;
}
export interface TechnicalFact {
  source: { id: string; kind: 'variant_attribute' | 'variant_spec' | 'product_spec'; label: string; value: string; updated_at: string };
  parsed: ParsedTechnicalSpec; status: ParsedTechnicalSpec['status'] | 'verified' | 'rejected' | 'stale' | 'conflict';
  source_fingerprint: string; review_key: string; review: { reviewed_at: string } | null;
}
export interface TechnicalFacts {
  variant_id: string; model_code: string | null; is_complete: boolean; source_limit: number;
  public_eligible: boolean; facts: TechnicalFact[];
}
export interface TechnicalCatalogItem { key: string; label: string; unit: string; allowed_units: string[]; voltage_context_required: boolean }
export type RuleScope = 'brand_category' | 'category' | 'brand';
export interface TechnicalRule {
  id: string; family_id: string; version: number; alias: string; canonical_key: string; unit: string | null;
  status: 'draft' | 'approved' | 'rejected'; is_active: boolean; activation_epoch: string;
  author_name: string; scope: { brand_id?: string; category_id?: string; source_kind: string }; review_reason: string | null;
}
export interface TechnicalRules { items: TechnicalRule[]; scope_options: RuleScope[] }
export interface RulePreview { rule_id: string; source: TechnicalFact['source']; interpreted: ParsedTechnicalSpec; expected_review_key: string; is_complete: boolean }
export const technicalRoot = '/song-thanh/technical-specs';
export const factStatus: Record<TechnicalFact['status'], string> = {
  candidate: 'Ứng viên — chưa xác minh', unknown: 'Chưa rõ nghĩa', invalid: 'Dữ liệu không hợp lệ', ambiguous: 'Cần làm rõ',
  verified: 'Đã xác minh', rejected: 'Đã loại nguồn', stale: 'Nguồn thay đổi — cần xác minh lại', conflict: 'Xung đột giữa các nguồn'
};
export const sourceKindLabel: Record<string, string> = { variant_attribute: 'Thuộc tính biến thể', variant_spec: 'Bảng thông số biến thể', product_spec: 'Thông số chung của nhóm' };
export const scopeLabel: Record<RuleScope, string> = { brand_category: 'Cùng hãng và danh mục', category: 'Cùng danh mục', brand: 'Cùng hãng' };
const reasonLabels: Record<string, string> = {
  UNRESOLVED_LABEL: 'Tên gọi chưa có nghĩa kỹ thuật rõ ràng hoặc quy tắc đã duyệt trong phạm vi này.',
  MISSING_UNIT: 'Nguồn chưa có đơn vị; cần đối chiếu tài liệu gốc.', UNKNOWN_UNIT: 'Đơn vị trong nguồn chưa được hỗ trợ.',
  AMBIGUOUS_NUMBER_FORMAT: 'Cách viết số có thể bị hiểu nhầm dấu thập phân hoặc phân cách hàng nghìn.',
  BREAKING_CAPACITY_VOLTAGE_REQUIRED: 'Khả năng cắt cần kèm điện áp thử nghiệm; chưa đủ ngữ cảnh để đối chiếu.',
  CONFLICTING_ALIAS_RULES: 'Có nhiều quy tắc cùng phạm vi diễn giải nguồn khác nhau.',
  CONFLICTING_CURRENT_TYPE: 'Ngữ cảnh dòng xoay chiều và một chiều mâu thuẫn.',
  INVALID_BOUNDS: 'Giới hạn hoặc khoảng giá trị không hợp lệ.',
  LABEL_UNIT_DIMENSION_MISMATCH: 'Đơn vị trong tên cột không cùng đại lượng với dữ liệu.',
  UNIT_DIMENSION_MISMATCH: 'Đơn vị không cùng đại lượng kỹ thuật với tên nguồn.',
  QUANTITY_OUT_OF_DOMAIN: 'Giá trị vượt giới hạn hợp lệ hoặc không thể giữ chính xác khi chuyển đổi.',
  SOURCE_SIZE_OR_EMPTY: 'Nguồn trống hoặc vượt giới hạn xử lý.',
  STANDARD_LABEL_CANNOT_CHANGE_DIMENSION: 'Không được đổi nghĩa tên kỹ thuật chuẩn sang đại lượng khác.',
  UNKNOWN_LABEL_QUALIFIER: 'Ngữ cảnh đơn vị trong tên cột cần được làm rõ.',
  UNRESOLVED_IP_CODE: 'Mã cấp bảo vệ IP chưa đầy đủ hoặc không hợp lệ.',
  UNRESOLVED_POLE_CONFIGURATION: 'Chưa diễn giải được cấu hình cực; không tự coi 1P+N là 2P.',
  UNRESOLVED_VOLTAGE_CONTEXT: 'Điện áp đi kèm chưa rõ ràng.',
  UNSUPPORTED_VALUE_FORMAT: 'Giá trị chưa có định dạng rõ để chuẩn hóa; dữ liệu gốc vẫn được giữ.'
};
export function technicalReason(code: string) { return reasonLabels[code] || 'Nguồn cần được đối chiếu lại trước khi sử dụng.'; }
export function canonicalDisplay(parsed: ParsedTechnicalSpec) {
  const q = parsed.quantity;
  const number = (n: number | null) => n == null ? '?' : new Intl.NumberFormat('vi-VN', { maximumSignificantDigits: 15 }).format(n);
  const operator = { eq: '', range: '', gte: '≥ ', lte: '≤ ', gt: '> ', lt: '< ' };
  const value = q ? `${operator[q.relation]}${q.relation === 'range' ? `${number(q.min)} – ${number(q.max)}` : number(q.min ?? q.max)}${q.unit === '1' ? '' : ` ${q.unit}`}` : typeof parsed.typed_value === 'boolean' ? parsed.typed_value ? 'Có' : 'Không' : Array.isArray(parsed.typed_value) ? parsed.typed_value.join('; ') : parsed.text || 'Chưa diễn giải được';
  return `${value}${parsed.qualifiers.voltage_v != null ? ` tại ${number(parsed.qualifiers.voltage_v)} V` : ''}${parsed.qualifiers.current_type ? ` ${parsed.qualifiers.current_type}` : ''}`;
}
