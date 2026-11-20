export const RECAPTCHA_CONFIG = Symbol('RECAPTCHA_CONFIG');
export type RecaptchaAction = 'contact_submit' | 'quotation_submit' | 'admin_login';

export interface RecaptchaConfig {
  enabled: boolean;
  secretKey: string;
  allowedHostnames: string[];
  minScore: number;
  adminMinScore: number;
  timeoutMs: number;
}

export function parseRecaptchaConfig(env: NodeJS.ProcessEnv): RecaptchaConfig {
  const mode = env.NODE_ENV ?? 'development';
  const rawEnabled = env.RECAPTCHA_ENABLED ?? (mode === 'production' ? 'true' : 'false');
  if (!['true', 'false'].includes(rawEnabled)) throw new Error('[env] RECAPTCHA_ENABLED must be true or false.');
  const enabled = rawEnabled === 'true';
  if (!enabled && !['development', 'test'].includes(mode)) {
    throw new Error('[env] RECAPTCHA_ENABLED can only be false in development/test.');
  }
  const number = (name: string, fallback: number, min: number, max: number) => {
    const value = env[name] === undefined ? fallback : Number(env[name]);
    if ((env[name] !== undefined && !env[name]?.trim()) || !Number.isFinite(value) || value < min || value > max) {
      throw new Error(`[env] ${name} must be between ${min} and ${max}.`);
    }
    return value;
  };
  const allowedHostnames = (env.RECAPTCHA_ALLOWED_HOSTNAMES ?? '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);
  for (const host of allowedHostnames) {
    if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(host) || host.includes('..')) {
      throw new Error('[env] RECAPTCHA_ALLOWED_HOSTNAMES requires exact hostnames without protocol, port, path or wildcard.');
    }
  }
  const secretKey = env.RECAPTCHA_SECRET_KEY?.trim() ?? '';
  if (enabled && !secretKey) throw new Error('[env] RECAPTCHA_SECRET_KEY is required when reCAPTCHA is enabled.');
  if (enabled && !allowedHostnames.length) throw new Error('[env] RECAPTCHA_ALLOWED_HOSTNAMES is required when reCAPTCHA is enabled.');
  const timeoutMs = number('RECAPTCHA_TIMEOUT_MS', 5000, 100, 30000);
  if (!Number.isInteger(timeoutMs)) throw new Error('[env] RECAPTCHA_TIMEOUT_MS must be an integer.');
  return { enabled, secretKey, allowedHostnames, timeoutMs,
    minScore: number('RECAPTCHA_MIN_SCORE', 0.5, 0, 1),
    adminMinScore: number('RECAPTCHA_ADMIN_MIN_SCORE', 0.5, 0, 1) };
}
