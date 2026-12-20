type ApiSuccessEnvelope<T> = {
  ok: true;
  data: T;
  meta: Record<string, unknown>;
};

type ApiErrorEnvelope = {
  ok: false;
  error: {
    code: string;
    message: string;
    details: unknown;
  };
};

type PublicApiEnvelope<T> = ApiSuccessEnvelope<T> | ApiErrorEnvelope;

const IMPLICIT_LOCAL_API_BASE_URL = 'http://localhost:4000';

export class PublicApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(
    _message: string,
    status: number,
    code: string,
    details: unknown
  ) {
    super(code === 'PUBLIC_REQUEST_DUPLICATE'
      ? 'Song Thành đã nhận được yêu cầu này. Bạn không cần gửi lại.'
      : code === 'PUBLIC_PRICE_CHANGED'
      ? 'Giá tham khảo đã thay đổi. Vui lòng chọn lại mã sản phẩm trước khi gửi.'
      : code === 'RECAPTCHA_REJECTED'
      ? 'Chưa xác minh được yêu cầu. Bạn tải lại trang rồi thử lại nhé.'
      : code === 'RECAPTCHA_UNAVAILABLE'
        ? 'Dịch vụ xác minh đang bận. Bạn đợi một chút rồi thử lại nhé.'
      : status === 429
        ? 'Có nhiều yêu cầu gửi liên tiếp. Bạn đợi một lát rồi thử lại nhé.'
      : status === 0
      ? 'Bạn kiểm tra kết nối mạng rồi thử lại nhé.'
      : 'Chưa thể hoàn tất yêu cầu. Bạn thử lại sau ít phút nhé.');
    this.name = 'PublicApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function resolvePublicApiUrl(pathname: string): string {
  if (typeof window !== 'undefined') {
    return pathname;
  }

  const baseUrl =
    process.env.API_BASE_URL ??
    process.env.NEXT_PUBLIC_API_BASE_URL ??
    IMPLICIT_LOCAL_API_BASE_URL;

  return `${baseUrl}${pathname}`;
}

function hasConfiguredServerApiBaseUrl(): boolean {
  return Boolean(process.env.API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL);
}

function shouldBlockImplicitLocalApiFetch(): boolean {
  return typeof window === 'undefined' && process.env.NODE_ENV === 'production' && !hasConfiguredServerApiBaseUrl();
}

export async function publicFetcher<T>(pathname: string, init?: RequestInit): Promise<T> {
  if (shouldBlockImplicitLocalApiFetch()) {
    throw new PublicApiError(
      'Public API base URL is not configured for production server rendering.',
      0,
      'PUBLIC_API_BASE_URL_MISSING',
      null
    );
  }

  const fetchInit: RequestInit & { next?: { revalidate?: number | false; tags?: string[] } } = {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {})
    }
  };

  const hasCacheOverride = init && ('cache' in init || 'next' in (init as Record<string, unknown>));

  if (!hasCacheOverride) {
    fetchInit.cache = 'no-store';
  }

  let response: Response;
  try {
    response = await fetch(resolvePublicApiUrl(pathname), fetchInit);
  } catch {
    throw new PublicApiError('Public API is unavailable.', 0, 'PUBLIC_API_UNAVAILABLE', null);
  }

  let payload: PublicApiEnvelope<T> | null = null;
  try {
    payload = (await response.json()) as PublicApiEnvelope<T>;
  } catch {
    payload = null;
  }

  if (!response.ok || !payload || !payload.ok) {
    const code = payload && !payload.ok ? payload.error.code : 'HTTP_ERROR';
    const message =
      payload && !payload.ok ? payload.error.message : `HTTP ${response.status} ${response.statusText}`.trim();
    const details = payload && !payload.ok ? payload.error.details : null;

    throw new PublicApiError(message, response.status, code, details);
  }

  return payload.data;
}
