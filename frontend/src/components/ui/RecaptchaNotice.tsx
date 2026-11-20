'use client';

import { recaptchaEnabled } from '../../../../shared/recaptcha';

export function RecaptchaNotice() {
  if (!recaptchaEnabled) return null;
  return (
    <p className="mt-3 text-xs leading-5 text-body">
      Biểu mẫu được bảo vệ bởi reCAPTCHA và áp dụng{' '}
      <a className="underline" href="https://policies.google.com/privacy" rel="noopener noreferrer" target="_blank">Chính sách quyền riêng tư</a> cùng{' '}
      <a className="underline" href="https://policies.google.com/terms" rel="noopener noreferrer" target="_blank">Điều khoản dịch vụ</a> của Google.
    </p>
  );
}
