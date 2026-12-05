import { AppError } from '../../common/errors/app-error';

export interface AiConfig {
  provider: 'mock' | 'openai';
  liveEnabled: boolean;
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  maxOutputTokens: number;
}

export function aiError(code: string, message: string, statusCode = 503): AppError {
  return new AppError({ code, message, statusCode });
}

export function parseAiConfig(env: NodeJS.ProcessEnv): AiConfig {
  const provider = env.AI_PROVIDER ?? 'mock';
  if (provider !== 'mock' && provider !== 'openai') throw aiError('AI_CONFIG_INVALID', 'AI_PROVIDER không hợp lệ.');
  // Backend configuration only; never accept a URL or credentials from chat input.
  let base: URL;
  try { base = new URL(env.OPENAI_BASE_URL ?? 'https://apivn.vn/v1'); }
  catch { throw aiError('AI_CONFIG_INVALID', 'OPENAI_BASE_URL phải là địa chỉ HTTPS kết thúc bằng /v1.'); }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname.replace(/\/+$/, '') !== '/v1') {
    throw aiError('AI_CONFIG_INVALID', 'OPENAI_BASE_URL phải là địa chỉ HTTPS kết thúc bằng /v1, không chứa khóa hoặc tham số.');
  }
  return {
    provider, liveEnabled: env.AI_LIVE_REQUESTS_ENABLED === 'true',
    apiKey: env.OPENAI_API_KEY ?? '', model: env.OPENAI_MODEL ?? 'gemini-3.8-flash',
    baseUrl: `${base.origin}/v1`,
    timeoutMs: 30_000, maxOutputTokens: 1600
  };
}

/** The only outbound AI transport must call this before constructing/sending HTTP. */
export function assertAiLiveAllowed(config: AiConfig): void {
  if (!config.liveEnabled || config.provider !== 'openai') {
    throw aiError('AI_LIVE_DISABLED', 'Lời gọi AI thật đang bị khóa. Không có request AI nào được gửi.');
  }
  if (!config.apiKey || !config.model) throw aiError('AI_CONFIG_INVALID', 'Chưa cấu hình model và khóa AI trên backend.');
}
