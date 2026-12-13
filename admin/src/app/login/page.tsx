import { Suspense } from 'react';

import { AdminBrand } from '@/components/layout/AdminBrand';
import { LoginForm } from '@/features/auth/LoginForm';

export default function LoginPage() {
  return (
    <main className="admin-login flex min-h-dvh flex-col items-center justify-center bg-[var(--login-canvas)] px-5 py-10 text-[var(--login-ink)]">
      <div className="w-full max-w-[420px]">
        <header className="mb-8 flex justify-center">
          <AdminBrand colorLogo large staticBrand />
        </header>
        <section aria-label="Biểu mẫu đăng nhập" className="rounded-2xl border border-[var(--login-border)] bg-panel p-6 shadow-[0_8px_32px_rgba(16,35,55,0.04)] sm:p-9">
          <h1 className="mb-8 text-2xl font-semibold leading-8 tracking-tight">Đăng nhập quản trị</h1>
          <Suspense>
            <LoginForm />
          </Suspense>
        </section>
        <footer className="pt-7 text-center text-xs text-[var(--login-muted)]">© Song Thành</footer>
      </div>
    </main>
  );
}
