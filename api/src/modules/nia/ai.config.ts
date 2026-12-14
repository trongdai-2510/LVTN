import { AppError } from '../../common/errors/app-error';

export interface AiConfig {
  provider: 'openai';
  liveEnabled: boolean;
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  maxOutputTokens: number;
  structuredOutput: 'json_schema' | 'json_object';
  visionEnabled: boolean;
}

export function aiError(code: string, message: string, statusCode = 503): AppError {
  return new AppError({ code, message, statusCode });
}

export function parseAiConfig(env: NodeJS.ProcessEnv): AiConfig {
  const provider = env.AI_PROVIDER ?? 'openai';
  if (provider !== 'openai') throw aiError('AI_CONFIG_INVALID', 'NIA chỉ sử dụng AI_PROVIDER=openai. Mock không được hỗ trợ trong vận hành.');
  if (env.AI_LIVE_REQUESTS_ENABLED && !['true', 'false'].includes(env.AI_LIVE_REQUESTS_ENABLED)) throw aiError('AI_CONFIG_INVALID', 'AI_LIVE_REQUESTS_ENABLED phải là true hoặc false.');
  const structuredOutput = env.AI_STRUCTURED_OUTPUT ?? 'json_schema';
  if (!['json_schema', 'json_object'].includes(structuredOutput)) throw aiError('AI_CONFIG_INVALID', 'AI_STRUCTURED_OUTPUT không hợp lệ.');
  // Backend configuration only; never accept a URL or credentials from chat input.
  let base: URL;
  try { base = new URL(env.OPENAI_BASE_URL ?? 'https://apivn.vn/v1'); }
  catch { throw aiError('AI_CONFIG_INVALID', 'OPENAI_BASE_URL phải là địa chỉ HTTPS kết thúc bằng /v1.'); }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname.replace(/\/+$/, '') !== '/v1') {
    throw aiError('AI_CONFIG_INVALID', 'OPENAI_BASE_URL phải là địa chỉ HTTPS kết thúc bằng /v1, không chứa khóa hoặc tham số.');
  }
  return {
    provider, liveEnabled: env.AI_LIVE_REQUESTS_ENABLED !== 'false',
    apiKey: (env.OPENAI_API_KEY ?? '').trim(), model: (env.OPENAI_MODEL ?? 'gemini-3.8-flash').trim(),
    baseUrl: `${base.origin}/v1`,
    timeoutMs: aiInteger(env, 'AI_TIMEOUT_MS', 120_000, 1000, 120_000),
    maxOutputTokens: aiInteger(env, 'AI_MAX_OUTPUT_TOKENS', 4000, 64, 8000),
    structuredOutput: structuredOutput as AiConfig['structuredOutput'], visionEnabled: env.AI_VISION_ENABLED === 'true'
  };
}

export function aiInteger(env: NodeJS.ProcessEnv, key: string, fallback: number, min: number, max: number): number {
  const value = env[key] === undefined ? fallback : Number(env[key]);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw aiError('AI_CONFIG_INVALID', `${key} nằm ngoài giới hạn cho phép.`);
  return value;
}

/** The only outbound AI transport must call this before constructing/sending HTTP. */
export function assertAiLiveAllowed(config: AiConfig): void {
  if (!config.liveEnabled || config.provider !== 'openai') {
    throw aiError('AI_LIVE_DISABLED', 'Lời gọi AI thật đang bị khóa. Không có request AI nào được gửi.');
  }
  if (!config.apiKey || !config.model) throw aiError('AI_CONFIG_INVALID', 'Chưa cấu hình model và khóa AI trên backend.');
}
