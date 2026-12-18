import type { Metadata } from 'next';
import { QuoteResponse } from './QuoteResponse';
export const metadata: Metadata = {
  title: 'Phản hồi báo giá',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};
export default function Page() {
  return (
    <div className="mx-auto max-w-4xl py-3 sm:px-6 sm:py-9">
      <QuoteResponse />
    </div>
  );
}
