'use client';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { isCustomerLink } from './customerLink';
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
  const privateLink = isCustomerLink(usePathname());
  const skip = (
    <a
      href="#main-content"
      onClick={
        privateLink
          ? (event) => {
              event.preventDefault();
              document.getElementById('main-content')?.focus();
            }
          : undefined
      }
      className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-secondary focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-white focus:shadow-action"
    >
      Đi đến nội dung chính
    </a>
  );
  if (!privateLink)
    return (
      <>
        {skip}
        {header}
        {children}
        {footer}
      </>
    );
  return (
    <div className="min-h-screen bg-[#f4f6f8] text-slate-900">
      {skip}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-4">
          <SiteBrandLogo
            className="flex h-10 max-w-[46%]"
            companyName={company}
            logoSource={logo}
            ariaLabel="Song Thanh – Trang chủ"
          />
          <Link href="/" className="print:hidden py-3 text-sm font-semibold text-[#164c80] hover:underline">
            Trang chủ
          </Link>
        </div>
      </header>
      {children}
    </div>
  );
}
