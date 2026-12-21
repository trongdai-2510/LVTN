import { Suspense } from 'react';
import DashboardPage from '@/features/dashboard/DashboardPage';

export default function Page() {
  return (
    <Suspense fallback={<p role="status" className="p-5 text-sm">Đang tải tổng quan…</p>}>
      <DashboardPage />
    </Suspense>
  );
}
