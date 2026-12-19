import { mailBody } from './mailBrand';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Knex } from 'knex';
import { createTransport } from 'nodemailer';
import { isEmail } from 'class-validator';
import { AppError } from '../../common/errors/app-error';
import { COMPANY_INFO_TABLE } from '../website-settings/website-settings.types';

export function publicSite() {
  const value = process.env.OPERATIONS_PUBLIC_URL || '';
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.origin !== value.replace(/\/$/, '') ||
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  )
    return null;
  return url.origin;
}
// A loopback URL is only usable for a local rehearsal sent to the configured sender.
export function customerSite(sender: string | null, recipient: string | null) {
  const site = publicSite();
  if (site) return site;
  const local = process.env.OPERATIONS_PUBLIC_URL || '';
  if (
    process.env.NODE_ENV !== 'development' ||
    !sender ||
    recipient !== sender ||
    !/^http:\/\/(localhost|127\.0\.0\.1):\d{1,5}$/.test(local) ||
    !URL.canParse(local)
  )
    return null;
  return local;
}
export const settingsTable = 'operations_mail_settings';
export function problem(message: string, statusCode = 400): never {
  throw new AppError({ code: 'MAIL_ERROR', statusCode, message });
}
export const validAddress = (email: unknown): email is string =>
  typeof email === 'string' && !/[\r\n,;<>]/.test(email) && isEmail(email);
function masterKey() {
  const key = Buffer.from(process.env.OPERATIONS_MAIL_KEY || '', 'base64');
  if (key.length !== 32) problem('Máy chủ chưa có khóa mã hóa email.', 503);
  return key;
}
const identity = (sender: string) =>
  Buffer.from([process.env.SMTP_HOST, process.env.SMTP_PORT, sender].join(':'));
function seal(password: string, sender: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', masterKey(), iv);
  cipher.setAAD(identity(sender));
  return Buffer.concat([iv, cipher.update(password, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString(
    'base64',
  );
}
function open(value: string, sender: string) {
  try {
    const b = Buffer.from(value, 'base64');
    const cipher = createDecipheriv('aes-256-gcm', masterKey(), b.subarray(0, 12));
    cipher.setAAD(identity(sender));
    cipher.setAuthTag(b.subarray(-16));
    return Buffer.concat([cipher.update(b.subarray(12, -16)), cipher.final()]).toString('utf8');
  } catch {
    problem('Không đọc được mật khẩu đã lưu. Nhập lại mật khẩu ứng dụng.', 503);
  }
}
export type Config = {
  version: number;
  sender: string;
  display_name: string;
  sealed_password: string | null;
  enabled: boolean;
  customer_enabled: boolean;
  reply_website: boolean;
};
export function initial(): Config {
  const env = process.env;
  return {
    version: 0,
    sender: env.SMTP_USER || '',
    display_name: env.SMTP_FROM?.includes('<')
      ? env.SMTP_FROM.split('<')[0].trim().replace(/"/g, '') || 'Song Thanh'
      : 'Song Thanh',
    sealed_password: null,
    enabled: !!(
      env.SMTP_HOST &&
      env.SMTP_FROM &&
      (!env.SMTP_USER || env.SMTP_PASSWORD) &&
      env.OPERATIONS_EMAIL_ENABLED === 'true'
    ),
    customer_enabled: false,
    reply_website: env.OPERATIONS_REPLY_TO_WEBSITE === 'true',
  };
}
export async function readMail(db: Knex, lock = false): Promise<Config> {
  const query = db(settingsTable).where({ id: 1 });
  const row = await (lock ? query.forShare() : query).first();
  if (!row) return { ...initial(), enabled: false, customer_enabled: false };
  return row.version ? row : initial();
}
export async function websiteMail(db: Knex) {
  const company = await db(COMPANY_INFO_TABLE)
    .whereNull('deleted_at')
    .orderBy('created_at', 'asc')
    .first('email');
  return validAddress(company?.email) ? company.email : null;
}
export function hasPassword(c: Config) {
  return !!(
    c.sealed_password ||
    (!c.version && process.env.SMTP_PASSWORD && c.sender === process.env.SMTP_USER)
  );
}
export function draft(previous: Config, input: Record<string, unknown>): Config {
  if (input?.version !== previous.version) problem('Cài đặt đã thay đổi. Tải lại trang trước khi lưu.', 409);
  const { sender, display_name, enabled, customer_enabled, reply_website, password } = input;
  if (
    typeof enabled !== 'boolean' ||
    typeof customer_enabled !== 'boolean' ||
    typeof reply_website !== 'boolean' ||
    typeof sender !== 'string' ||
    typeof display_name !== 'string' ||
    !display_name.trim() ||
    display_name.length > 80 ||
    /[\r\n<>]/.test(display_name) ||
    typeof password !== 'string' ||
    password.length > 256 ||
    /[\r\n]/.test(password)
  )
    problem('Kiểm tra tên người gửi và thông tin tài khoản.');
  const address = sender.trim();
  const changed = address !== previous.sender;
  if ((address || enabled || customer_enabled) && !validAddress(address))
    problem('Nhập một địa chỉ email gửi hợp lệ.');
  if (changed && !password.trim()) problem('Cần mật khẩu ứng dụng của địa chỉ gửi mới.');
  if (password && !password.trim()) problem('Mật khẩu ứng dụng không được chỉ gồm khoảng trắng.');
  if (
    process.env.SMTP_HOST === 'smtp.gmail.com' &&
    password &&
    !/^[a-zA-Z0-9]{16}$/.test(password.replace(/ /g, ''))
  )
    problem('Dùng mật khẩu ứng dụng 16 ký tự do Google cấp.');
  const secret =
    (process.env.SMTP_HOST === 'smtp.gmail.com' ? password.replace(/ /g, '') : password) ||
    (!previous.version && !changed ? process.env.SMTP_PASSWORD : '');
  return {
    version: previous.version + 1,
    sender: address,
    display_name: display_name.trim(),
    enabled,
    customer_enabled,
    reply_website,
    sealed_password: secret ? seal(secret, address) : previous.sealed_password,
  };
}
export function operationsTransport(c: Config = initial()) {
  const secure = process.env.SMTP_SECURE === 'true';
  if (!process.env.SMTP_HOST) problem('Chưa cấu hình máy chủ SMTP.');
  if ((!c.version && !process.env.SMTP_FROM) || (c.version && !c.sender)) problem('Nhập địa chỉ email gửi.');
  if (c.sender && !hasPassword(c)) problem('Nhập mật khẩu ứng dụng của hộp thư gửi.');
  return createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || (secure ? 465 : 587)),
    secure,
    requireTLS: !secure,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
    disableFileAccess: true,
    disableUrlAccess: true,
    auth: c.sender
      ? {
          user: c.sender,
          pass: c.sealed_password ? open(c.sealed_password, c.sender) : process.env.SMTP_PASSWORD,
        }
      : undefined,
  });
}
export async function deliver(
  db: Knex,
  c: Config,
  to: string,
  letter: { subject: string; text: string; html: string },
  messageId?: string,
) {
  if (!validAddress(to)) problem('Địa chỉ nhận thư không hợp lệ.');
  const transport = operationsTransport(c);
  const replyTo = c.reply_website ? await websiteMail(db) : undefined;
  try {
    const result = await transport.sendMail({
      from: c.version ? { name: c.display_name, address: c.sender } : process.env.SMTP_FROM,
      replyTo: replyTo || undefined,
      to,
      messageId,
      ...(await mailBody(letter)),
    });
    if (!result.accepted.length) problem('Máy chủ chưa nhận thư.', 502);
  } catch {
    problem('Máy chủ chưa xác nhận gửi thư. Kiểm tra hộp thư trước khi thử lại.', 502);
  } finally {
    transport.close();
  }
}
