import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SelectionPage } from '@/features/product-selection/SelectionPage';
import { ProductGuideHeader } from '@/features/product-tools/ProductGuideHeader';
import styles from '@/features/product-tools/productTools.module.css';
export const metadata: Metadata = {
  title: 'Hỗ trợ lựa chọn thiết bị | Song Thanh',
  description:
    'Đối chiếu yêu cầu với thông số đã xác minh trên từng model; nhận diện điều kiện còn thiếu.',
};
export default function Page() {
  return (
    <Suspense
      fallback={
        <section className={styles.page}>
          <ProductGuideHeader
            active="selection"
            title="Chọn thiết bị theo nhu cầu"
          />
          <div className={styles.skeleton} role="status">
            <span />
            <span />
            <p>Đang tải công cụ lựa chọn…</p>
          </div>
        </section>
      }
    >
      <SelectionPage />
    </Suspense>
  );
}
