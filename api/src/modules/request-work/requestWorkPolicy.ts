import { createHash } from 'node:crypto';
import { AppError } from '../../common/errors/app-error';

export type RequestSource = 'contact' | 'quote';
export function requestTimelineCursor(input:string|undefined):string|undefined {
  if(input===undefined)return undefined;
  if(typeof input!=='string'||!/^[1-9]\d{0,18}$/.test(input)||BigInt(input)>9223372036854775807n)throw requestError('VALIDATION_ERROR','Cursor lịch sử chưa hợp lệ.');
  return input;
}
export function requestError(code: string, message: string, statusCode = 400): AppError { return new AppError({ code, message, statusCode }); }
export function assertRequestVersion(actual: number, expected: unknown): void {
  if (!Number.isInteger(expected) || Number(expected) < 1 || expected !== actual) throw requestError('REQUEST_VERSION_CONFLICT', 'Yêu cầu đã thay đổi hoặc thiếu phiên bản. Nạp lại dữ liệu trước khi lưu.', 409);
}
function text(input: unknown, field: string, max: number, required = false): string | null {
  if (input == null && !required) return null;
  if (typeof input !== 'string' || input.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(input) || (required && !input.trim())) throw requestError('VALIDATION_ERROR', `${field} chưa hợp lệ.`);
  return input.trim() || null;
}
export function requestKey(input: unknown): string {
  if (typeof input !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input)) throw requestError('VALIDATION_ERROR', 'Thiếu mã xác nhận thao tác hợp lệ.');
  return input.toLowerCase();
}
export function normalizeInteraction(input: Record<string, unknown>, now = new Date()) {
  const allowed = ['request_key','channel','outcome','occurred_at','confirmed','summary','needed_info','next_step'];
  if (Object.keys(input).some(key => !allowed.includes(key)) || input.confirmed !== true || !['phone','email','in_person','other'].includes(String(input.channel)) || !['connected','no_response','waiting_customer','resolved','other'].includes(String(input.outcome))) throw requestError('VALIDATION_ERROR', 'Cần xác nhận tương tác thực tế, kênh và kết quả hợp lệ.');
  const match = typeof input.occurred_at === 'string' && input.occurred_at.match(/^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/);
  const instant = new Date(String(input.occurred_at));
  const day = match && new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (!match || !day || day.getUTCFullYear() !== Number(match[1]) || day.getUTCMonth() + 1 !== Number(match[2]) || day.getUTCDate() !== Number(match[3]) || !Number.isFinite(instant.getTime()) || instant.getTime() > now.getTime() + 300_000) throw requestError('VALIDATION_ERROR', 'Thời điểm tương tác phải có múi giờ, ngày hợp lệ và không ở tương lai.');
  return { request_key: requestKey(input.request_key), channel: String(input.channel), outcome: String(input.outcome), occurred_at: instant.toISOString(), summary: text(input.summary, 'Tóm tắt', 10000, true)!, needed_info: text(input.needed_info, 'Thông tin cần bổ sung', 2000), next_step: text(input.next_step, 'Bước tiếp theo', 2000) };
}
export function operationHash(source: RequestSource, id: string, operation: string, content: unknown) { return createHash('sha256').update(JSON.stringify([source, id.toLowerCase(), operation, content])).digest('hex'); }
export function interactionHash(source: RequestSource, id: string, content: ReturnType<typeof normalizeInteraction>) { return operationHash(source, id, 'interaction_recorded', content); }
