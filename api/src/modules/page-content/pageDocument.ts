import { AppError } from '../../common/errors/app-error';
export interface PageDocument { pdf_file_id: string | null; page_file_ids: string[]; }
export function normalizePageDocument(value: unknown): PageDocument | null | undefined {
  if (value === undefined || value === null) return value;
  const fail = (): never => { throw new AppError({ code: 'VALIDATION_ERROR', message: 'Tài liệu trang phải gồm một PDF và tối đa 60 ảnh trang, không trùng.', statusCode: 400, details: { field: 'extra_blocks.document' } }); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const raw = value as Record<string, unknown>;
  const uuid = (id: unknown): id is string => typeof id === 'string' && /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(id);
  if (Object.keys(raw).some(key => !['pdf_file_id', 'page_file_ids'].includes(key)) || raw.pdf_file_id !== null && !uuid(raw.pdf_file_id)
    || !Array.isArray(raw.page_file_ids) || raw.page_file_ids.length > 60 || raw.page_file_ids.some(id => !uuid(id)) || new Set(raw.page_file_ids).size !== raw.page_file_ids.length) return fail();
  return { pdf_file_id: raw.pdf_file_id as string | null, page_file_ids: raw.page_file_ids as string[] };
}
