// Shared by the two Next.js clients. This module never reads server secrets.
type RecaptchaAction = 'contact_submit' | 'quotation_submit' | 'admin_login';
type RecaptchaApi = {
  ready(callback: () => void): void;
  execute(siteKey: string, options: { action: RecaptchaAction }): Promise<string>;
};
declare global { interface Window { grecaptcha?: RecaptchaApi } }

export const recaptchaEnabled = process.env.NEXT_PUBLIC_RECAPTCHA_ENABLED === 'true';
const siteKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY?.trim();
const failureMessage = 'Chưa thể tải xác minh bảo mật. Vui lòng kiểm tra kết nối và thử gửi lại. Thông tin đã nhập vẫn được giữ.';
let loading: Promise<RecaptchaApi> | undefined;

export function loadRecaptcha(): Promise<RecaptchaApi | undefined> {
  if (!recaptchaEnabled) return Promise.resolve(undefined);
  if (!siteKey || typeof window === 'undefined') return Promise.reject(new Error(failureMessage));
  if (loading) return loading;
  loading = new Promise<RecaptchaApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.id = 'songthanh-recaptcha-v3';
    script.src = `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(siteKey)}`;
    script.async = true;
    let settled = false;
    const finish = (api?: RecaptchaApi) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (api) resolve(api);
      else {
        script.remove();
        loading = undefined;
        reject(new Error(failureMessage));
      }
    };
    const timer = setTimeout(() => finish(), 15_000);
    script.onerror = () => finish();
    script.onload = () => {
      try { window.grecaptcha?.ready(() => finish(window.grecaptcha)); }
      catch { finish(); }
    };
    document.head.appendChild(script);
  });
  return loading;
}

// Warm up on form interaction, never execute on mount/focus. Only submit mints
// a token; every retry calls execute again and no token is stored or reused.
export function prepareRecaptcha(): void {
  void loadRecaptcha().catch(() => { /* The submit path displays a retryable error. */ });
}

export async function executeRecaptcha(action: RecaptchaAction): Promise<string | undefined> {
  const api = await loadRecaptcha();
  if (!api) return undefined;
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(failureMessage)), 15_000);
    Promise.resolve().then(() => api.execute(siteKey!, { action })).then((token) => {
      if (!token) throw new Error(failureMessage);
      resolve(token);
    }).catch(() => reject(new Error(failureMessage))).finally(() => clearTimeout(timer));
  });
}
