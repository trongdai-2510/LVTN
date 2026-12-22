'use client';

import { FormEvent, useEffect, useId, useRef, useState } from 'react';
import { prepareRecaptcha } from '../../../../shared/recaptcha';
import { RecaptchaNotice } from '@/components/ui/RecaptchaNotice';
import { Eye, EyeOff, Loader2 } from '@/components/icons';
import { useRouter, useSearchParams } from 'next/navigation';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { authApi } from './auth.api';

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const email = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const submitLock = useRef(false);
  const emailId = useId();
  const passwordId = useId();
  const errorId = useId();

  useEffect(() => { setReady(true); }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!ready || submitLock.current || !email.current || !password.current) return;
    submitLock.current = true;
    setLoading(true);
    setError('');
    try {
      // Autofill may populate both fields before React attaches its change handlers.
      await authApi.login(email.current.value.trim(), password.current.value);
      const returnTo = searchParams.get('returnTo');
      router.replace(isSafeAdminReturnTo(returnTo) ? returnTo : '/dashboard');
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Không thể đăng nhập.';
      setError(reason);
    } finally {
      submitLock.current = false;
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} onFocusCapture={prepareRecaptcha} aria-busy={loading} className="space-y-5">
      <div>
        <label className="mb-2 block text-sm font-medium text-[var(--login-ink)]" htmlFor={emailId}>
          Email
        </label>
        <Input
          id={emailId}
          className="h-12 rounded-md border-[var(--login-border)] bg-white px-4 text-base focus:border-[var(--login-brand)] focus:ring-blue-100"
          autoFocus
          autoComplete="username"
          type="email"
          ref={email}
          onChange={() => setError('')}
          disabled={loading}
          required
        />
      </div>
      <div>
        <label className="mb-2 block text-sm font-medium text-[var(--login-ink)]" htmlFor={passwordId}>
          Mật khẩu
        </label>
        <div className="relative">
          <Input
            id={passwordId}
            className="h-12 rounded-md border-[var(--login-border)] bg-white px-4 pr-12 text-base focus:border-[var(--login-brand)] focus:ring-blue-100"
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            autoComplete="current-password"
            type={showPassword ? 'text' : 'password'}
            ref={password}
            onChange={() => setError('')}
            disabled={loading}
            required
          />
          <button
            type="button"
            className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            onClick={() => setShowPassword((value) => !value)}
            disabled={loading}
            aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          >
            {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>
      </div>
      {error ? <p id={errorId} role="alert" className="text-sm text-red-700">{error}</p> : null}
      <Button className="!mt-7 h-12 w-full rounded-md bg-[var(--login-brand)] text-base font-semibold hover:bg-[#003c92] focus:ring-[var(--login-brand)]" type="submit" disabled={!ready || loading}>
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {loading ? 'Đang đăng nhập…' : 'Đăng nhập'}
      </Button>
      <RecaptchaNotice />
    </form>
  );
}

function isSafeAdminReturnTo(value: string | null): value is string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return false;
  }

  try {
    const parsed = new URL(value, 'https://admin.songthanh.invalid');
    return (
      parsed.origin === 'https://admin.songthanh.invalid' &&
      parsed.pathname !== '/login' &&
      !parsed.pathname.startsWith('/login/')
    );
  } catch {
    return false;
  }
}
