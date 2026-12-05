import { AppError } from '../../common/errors/app-error';

export interface AiConfig {
  provider: 'mock' | 'openai';
  liveEnabled: boolean;
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxOutputTokens: number;
}

export function aiError(code: string, message: string, statusCode = 503): AppError {
  return new AppError({ code, message, statusCode });
}

export function parseAiConfig(env: NodeJS.ProcessEnv): AiConfig {
  const provider = env.AI_PROVIDER ?? 'mock';
  if (provider !== 'mock' && provider !== 'openai') throw aiError('AI_CONFIG_INVALID', 'AI_PROVIDER không hợp lệ.');
  return {
    provider, liveEnabled: env.AI_LIVE_REQUESTS_ENABLED === 'true',
    apiKey: env.OPENAI_API_KEY ?? '', model: env.OPENAI_MODEL ?? '',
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
