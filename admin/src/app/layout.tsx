import type { Metadata } from 'next';
import { Manrope, Nunito_Sans } from 'next/font/google';

import '@/styles/globals.css';
import { ToastProvider } from '@/components/feedback/ToastProvider';

export const metadata: Metadata = {
  title: 'Song Thanh Admin',
  description: 'Standalone content administration for Song Thanh'
};

const bodyFont = Nunito_Sans({
  subsets: ['latin', 'vietnamese'],
  display: 'swap',
  variable: '--font-nunito'
});

const headingFont = Manrope({
  subsets: ['latin', 'vietnamese'],
  display: 'swap',
  variable: '--font-manrope'
});

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html className={`${bodyFont.variable} ${headingFont.variable}`} lang="vi">
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
