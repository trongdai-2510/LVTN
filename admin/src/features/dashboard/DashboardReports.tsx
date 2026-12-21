'use client';

import { useSearchParams, useRouter } from 'next/navigation';
import { TaxOverview } from '../contact/TaxOverview';
import { ArrowUpRight } from '@/components/icons';
import Link from 'next/link';
import { canSeeSales } from '../contact/careMetrics';
import { type ReactNode } from 'react';
import { useAuthState } from '@/features/auth/useAuthState';
import {
  canReadOperationsSource,
  sourceLabels,
  type WorkSource,
} from '@/features/operations/operations.types';
import { DashboardRequestReport } from './DashboardRequestReport';
import { DashboardOperationsReport } from './DashboardOperationsReport';
import { DashboardProductReport } from './DashboardProductReport';
import styles from './reports.module.css';

export function DashboardReports({
  overview,
  website,
  refresh,
}: {
  overview: ReactNode;
  website: ReactNode;
  refresh: number;
}) {
  const { roles, permissions, user } = useAuthState();
  const params = useSearchParams();
  const router = useRouter();
  const manager = roles.includes('super_admin');
  const sales = canSeeSales(roles, permissions);
  const products = permissions.includes('product_group.read');
  const reports = [
    { id: 'summary', label: 'Tổng hợp', allowed: true, body: overview },
    { id: 'tax', label: 'Thuế GTGT', allowed: manager, body: <TaxOverview refresh={refresh} /> },
    {
      id: 'requests',
      label: 'Liên hệ & báo giá',
      allowed: permissions.some((p) => ['contact.read', 'quote.read'].includes(p)),
      body: <DashboardRequestReport refreshKey={refresh} />,
    },
    {
      id: 'operations',
      label: 'Tiến độ công việc',
      allowed: (Object.keys(sourceLabels) as WorkSource[]).some((key) =>
        canReadOperationsSource(permissions, key),
      ),
      body: <DashboardOperationsReport refreshKey={refresh} />,
    },
    {
      id: 'products',
      label: 'Sản phẩm',
      allowed: products,
      body: <DashboardProductReport refreshKey={refresh} />,
    },
    { id: 'website', label: 'Website', allowed: products, body: website },
  ].filter((tab) => tab.allowed);
  const active = reports.find((r) => r.id === params.get('report')) ?? reports[0];
  const links = [
    ...reports.map((r) => ({ ...r, href: r.id === 'summary' ? '/dashboard' : '/dashboard?report=' + r.id })),
    ...(sales
      ? [
          {
            id: 'business',
            label: manager ? 'Báo cáo kinh doanh' : 'Kết quả của tôi',
            href: '/work?performance=month',
          },
          {
            id: 'reviews',
            label: manager ? 'Đánh giá nhân viên' : 'Đánh giá của tôi',
            href: '/work?performance=month&tab=reviews',
          },
        ]
      : []),
  ];
  return (
    <section className={styles.reports} aria-label="Tổng quan và báo cáo">
      {links.length > 1 && (
        <nav aria-label="Chọn báo cáo" className={styles.sections}>
          <select
            aria-label="Xem báo cáo"
            value={active.id}
            onChange={(event) => {
              const next = links.find((r) => r.id === event.target.value);
              if (next) router.push(next.href);
            }}
          >
            {links.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          {links.map((r) => (
            <Link key={r.id} href={r.href} aria-current={active.id === r.id ? 'page' : undefined}>
              {r.label}
              {r.href.startsWith('/work') && <ArrowUpRight size={14} />}
            </Link>
          ))}
        </nav>
      )}
      <div key={[user?.id, roles.join(), permissions.join(), active.id].join(':')}>{active.body}</div>
    </section>
  );
}
