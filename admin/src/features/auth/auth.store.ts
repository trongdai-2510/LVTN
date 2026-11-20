'use client';

import type { AuthState, LoginResponse, MeResponse } from './auth.types';
import { executeRecaptcha } from '../../../../shared/recaptcha';

const STORAGE_KEY = 'song-thanh-admin-auth';
const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') || 'http://localhost:4000';

type Listener = (state: AuthState) => void;

export class AuthRequestError extends Error {
  constructor(readonly status: number, readonly code?: string) {
    super(code === 'RECAPTCHA_REJECTED'
      ? 'Chưa thể xác minh đăng nhập. Vui lòng thử lại; tài khoản của bạn không bị khóa.'
      : code === 'RECAPTCHA_UNAVAILABLE'
        ? 'Dịch vụ xác minh đang bận. Vui lòng thử đăng nhập lại sau.'
      : status === 429
        ? 'Bạn đã thử quá nhiều lần. Vui lòng đợi một phút rồi thử lại.'
      : status === 0
      ? 'Không thể kết nối hệ thống. Vui lòng kiểm tra mạng và thử lại.'
      : status === 401
        ? 'Email hoặc mật khẩu không đúng, hoặc phiên đăng nhập đã hết hạn.'
        : status === 403
          ? 'Tài khoản chưa được cấp quyền thực hiện thao tác này.'
          : status >= 500
            ? 'Hệ thống đang gặp lỗi xử lý. Vui lòng thử lại sau.'
            : 'Không thể hoàn tất thao tác. Vui lòng thử lại.');
  }
}

const emptyState: AuthState = {
  hydrated: false,
  accessToken: null,
  refreshToken: null,
  user: null,
  permissions: [],
  roles: []
};

function readStoredState(): AuthState {
  if (typeof window === 'undefined') return emptyState;
  const raw =
    window.sessionStorage.getItem(STORAGE_KEY) ??
    window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return { ...emptyState, hydrated: true };
  try {
    const storedState = {
      ...emptyState,
      ...(JSON.parse(raw) as Partial<AuthState>),
      hydrated: true
    };
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(storedState));
    window.localStorage.removeItem(STORAGE_KEY);
    return storedState;
  } catch {
    window.sessionStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(STORAGE_KEY);
    return { ...emptyState, hydrated: true };
  }
}

function writeStoredState(state: AuthState) {
  if (typeof window === 'undefined') return;
  if (!state.accessToken && !state.refreshToken) {
    window.sessionStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(STORAGE_KEY);
    return;
  }
  const { hydrated: _hydrated, ...persisted } = state;
  window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
  window.localStorage.removeItem(STORAGE_KEY);
}

async function postEnvelope<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  }).catch(() => {
    throw new AuthRequestError(0);
  });
  return readEnvelope<T>(response);
}

async function getEnvelope<T>(path: string, accessToken: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  }).catch(() => {
    throw new AuthRequestError(0);
  });
  return readEnvelope<T>(response);
}

async function readEnvelope<T>(response: Response): Promise<T> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AuthRequestError(response.status);
  }
  if (!response.ok || !payload || typeof payload !== 'object' || !('ok' in payload) || payload.ok !== true || !('data' in payload)) {
    const error = payload && typeof payload === 'object' && 'error' in payload ? payload.error : null;
    const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
    throw new AuthRequestError(response.status, code);
  }
  return payload.data as T;
}

class AuthStore {
  private state: AuthState = emptyState;
  private listeners = new Set<Listener>();

  hydrate() {
    if (this.state.hydrated) return this.state;
    this.state = readStoredState();
    this.listeners.forEach((listener) => listener(this.state));
    return this.state;
  }

  getState() {
    return this.state;
  }

  subscribe(listener: Listener) {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getAccessToken() {
    return this.getState().accessToken;
  }

  getRefreshToken() {
    return this.getState().refreshToken;
  }

  hasPermission(permission?: string) {
    return !permission || this.getState().permissions.includes(permission);
  }

  setState(next: AuthState) {
    this.state = { ...next, hydrated: true };
    writeStoredState(next);
    this.listeners.forEach((listener) => listener(this.state));
  }

  async login(email: string, password: string) {
    const recaptcha_token = await executeRecaptcha('admin_login');
    const data = await postEnvelope<LoginResponse>('/auth/login', { email, password, recaptcha_token });
    this.setState({
      hydrated: true,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      user: data.user,
      permissions: data.permissions,
      roles: data.roles
    });
    return data;
  }

  async refresh() {
    const refreshToken = this.getRefreshToken();
    if (!refreshToken) return false;
    try {
      const data = await postEnvelope<
        MeResponse & { access_token: string; refresh_token: string }
      >('/auth/refresh', {
        refresh_token: refreshToken
      });
      this.setState({
        hydrated: true,
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        user: data.user,
        permissions: data.permissions,
        roles: data.roles
      });
      return true;
    } catch {
      this.clear();
      return false;
    }
  }

  async loadMe() {
    const accessToken = this.getAccessToken();
    if (!accessToken) return null;
    const data = await getEnvelope<MeResponse>('/auth/me', accessToken);
    this.setState({
      ...this.getState(),
      hydrated: true,
      user: data.user,
      permissions: data.permissions,
      roles: data.roles
    });
    return data;
  }

  async logout() {
    const refreshToken = this.getRefreshToken();
    if (refreshToken) {
      try {
        await postEnvelope('/auth/logout', { refresh_token: refreshToken });
      } catch {
        // Local session cleanup is still required if the network request fails.
      }
    }
    this.clear();
  }

  clear() {
    this.setState({ ...emptyState, hydrated: true });
  }
}

export const authStore = new AuthStore();
