'use client';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SiteBrandLogo } from './SiteBrandLogo';

export function PublicFrame({
  header,
  footer,
  children,
  company,
  logo,
}: {
  header: ReactNode;
  footer: ReactNode;
  children: ReactNode;
  company: string;
  logo: string | null;
}) {
  const path = usePathname()?.replace(/\/$/, '');
  if (path !== '/danh-gia-ho-tro' && path !== '/phan-hoi-bao-gia')
    return (
      <>
        {header}
        {children}
        {footer}
      </>
    );
  return (
    <div className="min-h-screen bg-[#f0f5fa] text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-5 py-4">
          <SiteBrandLogo
            className="flex h-10 max-w-[46%]"
            companyName={company}
            logoSource={logo}
            ariaLabel="Song Thanh – Trang chủ"
          />
          <Link href="/" className="py-3 text-sm font-semibold text-[#164c80] hover:underline">Trang chủ</Link>
        </div>
      </header>
      {children}
    </div>
  );
}
