import type { Metadata } from 'next';
import { FeedbackForm } from './FeedbackForm';
export const metadata: Metadata = { title: 'Đánh giá hỗ trợ', robots: { index: false, follow: false } };
export default function Page() {
  return (
    <main className="mx-auto max-w-xl px-5 py-16">
      <FeedbackForm />
    </main>
  );
}
