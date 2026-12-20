export type QuoteRequestFieldName = 'full_name' | 'phone' | 'email';

export type QuoteRequestFieldErrors = Partial<
  Record<QuoteRequestFieldName, string>
>;

export type QuoteRequestValidationInput = {
  full_name: string;
  phone: string;
  email: string;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^0\d{9}$/;

const missingName = 'Bạn cho biết họ và tên nhé.';
const invalidPhone = 'Nhập 10 chữ số, bắt đầu bằng số 0.';
const missingEmail = 'Nhập email để nhận phản hồi.';
const invalidEmail = 'Kiểm tra lại địa chỉ email, ví dụ ten@congty.vn.';

export const QUOTE_REQUEST_FIELD_ORDER: QuoteRequestFieldName[] = [
  'full_name',
  'phone',
  'email'
];

export function sanitizeQuoteRequestPhoneInput(value: string) {
  return value.replace(/\D+/g, '').slice(0, 10);
}

export function validateQuoteRequestFields(
  input: QuoteRequestValidationInput
): QuoteRequestFieldErrors {
  const errors: QuoteRequestFieldErrors = {};
  const fullName = input.full_name.trim();
  const phone = input.phone.trim();
  const email = input.email.trim();

  if (!fullName) {
    errors.full_name = missingName;
  }

  if (!phone) {
    errors.phone = 'Nhập số điện thoại để được gọi lại.';
  } else if (!PHONE_PATTERN.test(phone)) {
    errors.phone = invalidPhone;
  }

  if (!email) {
    errors.email = missingEmail;
  } else if (!EMAIL_PATTERN.test(email)) {
    errors.email = invalidEmail;
  }

  return errors;
}

export function extractQuoteRequestFieldErrors(
  details: unknown
): QuoteRequestFieldErrors {
  const errors: QuoteRequestFieldErrors = {};

  if (!details || typeof details !== 'object') {
    return errors;
  }

  const record = details as Record<string, unknown>;

  if (record.field === 'full_name') {
    errors.full_name = missingName;
  }

  if (record.field === 'phone') {
    errors.phone = invalidPhone;
  }

  if (record.field === 'email') {
    errors.email = invalidEmail;
  }

  if (Array.isArray(record.validation_errors)) {
    for (const message of record.validation_errors) {
      const text = String(message);

      if (text.includes('phone')) {
        errors.phone = invalidPhone;
      }

      if (text.includes('email')) {
        if (!errors.email || text.includes('not be empty')) {
          errors.email = text.includes('not be empty')
            ? missingEmail
            : invalidEmail;
        }
      }

      if (text.includes('full_name')) {
        if (!errors.full_name || text.includes('not be empty')) {
          errors.full_name = text.includes('not be empty')
            ? missingName
            : 'Bạn kiểm tra lại họ và tên nhé.';
        }
      }
    }
  }

  return errors;
}
