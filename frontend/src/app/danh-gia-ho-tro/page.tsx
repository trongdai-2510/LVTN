import type { Metadata } from 'next';
import { FeedbackForm } from './FeedbackForm';
export const metadata: Metadata = {
  title: 'Đánh giá hỗ trợ',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};
export default function Page() {
  return (
    <div className="mx-auto max-w-xl py-4 sm:px-4 sm:py-12">
      <FeedbackForm />
    </div>
  );
}
