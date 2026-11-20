import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError } from '../errors/app-error';
import { RECAPTCHA_CONFIG, type RecaptchaAction, type RecaptchaConfig } from './recaptcha.config';

@Injectable()
export class RecaptchaService {
  private readonly logger = new Logger(RecaptchaService.name);

  constructor(@Inject(RECAPTCHA_CONFIG) private readonly config: RecaptchaConfig) {}

  async verify(token: unknown, action: RecaptchaAction): Promise<void> {
    if (!this.config.enabled) return;
    if (typeof token !== 'string' || !token.trim() || token.length > 4096) {
      throw this.rejected(action, 'missing_or_malformed_token');
    }

    let result: Record<string, unknown>;
    try {
      // Classic v3 keys use siteverify. Cloud assessments/enterprise.js use a
      // different credential contract and must not be mixed into this flow.
      const response = await fetch('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ secret: this.config.secretKey, response: token }),
        signal: AbortSignal.timeout(this.config.timeoutMs),
        redirect: 'error'
      });
      if (!response.ok) throw new Error('upstream_http');
      const json: unknown = await response.json();
      if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('upstream_payload');
      result = json as Record<string, unknown>;
    } catch {
      // Never log the request, raw upstream errors, secret or response token.
      this.logger.warn(JSON.stringify({ event: 'recaptcha_unavailable', action }));
      throw new AppError({ code: 'RECAPTCHA_UNAVAILABLE', statusCode: 503,
        message: 'Dịch vụ xác minh đang bận. Vui lòng thử gửi lại sau.' });
    }

    if (result.success !== true || (result['error-codes'] !== undefined &&
      (!Array.isArray(result['error-codes']) || result['error-codes'].length > 0))) {
      throw this.rejected(action, 'invalid_or_expired_token');
    }
    if (result.action !== action) throw this.rejected(action, 'action_mismatch');
    if (typeof result.hostname !== 'string' || !this.config.allowedHostnames.includes(result.hostname.toLowerCase())) {
      throw this.rejected(action, 'hostname_mismatch');
    }
    const timestamp = typeof result.challenge_ts === 'string' ? Date.parse(result.challenge_ts) : NaN;
    const age = Date.now() - timestamp;
    if (!Number.isFinite(age) || age > 120_000 || age < -30_000) throw this.rejected(action, 'expired_token');
    const threshold = action === 'admin_login' ? this.config.adminMinScore : this.config.minScore;
    if (typeof result.score !== 'number' || !Number.isFinite(result.score) || result.score < threshold || result.score > 1) {
      throw this.rejected(action, 'low_or_invalid_score');
    }
  }

  private rejected(action: RecaptchaAction, reason: string): AppError {
    this.logger.warn(JSON.stringify({ event: 'recaptcha_rejected', action, reason }));
    return new AppError({ code: 'RECAPTCHA_REJECTED', statusCode: 403,
      message: 'Chưa thể xác minh yêu cầu. Vui lòng thử lại. Thông tin đã nhập vẫn được giữ.' });
  }
}
