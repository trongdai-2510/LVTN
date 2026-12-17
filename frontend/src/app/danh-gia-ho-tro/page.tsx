import type { Metadata } from 'next';
import { FeedbackForm } from './FeedbackForm';
export const metadata: Metadata = {
  title: 'Đánh giá hỗ trợ',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};
export default function Page() {
  return (
    <div className="mx-auto max-w-xl px-4 py-8 sm:py-14">
      <FeedbackForm />
    </div>
  );
}
