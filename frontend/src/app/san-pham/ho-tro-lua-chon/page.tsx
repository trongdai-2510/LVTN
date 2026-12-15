import { Suspense } from 'react';
import { SelectionPage } from '@/features/product-selection/SelectionPage';
import { ProductGuideHeader } from '@/features/product-tools/ProductGuideHeader';
import { getProductToolContent, ProductToolContent, productToolMetadata } from '@/features/product-tools/ProductToolContent';
import styles from '@/features/product-tools/productTools.module.css';
export function generateMetadata() { return productToolMetadata('selection'); }
export default async function Page() {
  const { page } = await getProductToolContent('selection');
  return <ProductToolContent tool="selection"><Suspense fallback={<section className={styles.page}><ProductGuideHeader active="selection" title={page?.title || 'Chọn thiết bị theo nhu cầu'} /><div className={styles.skeleton} role="status"><span /><span /><p>Đang tải công cụ lựa chọn…</p></div></section>}><SelectionPage title={page?.title} description={page?.excerpt} /></Suspense></ProductToolContent>;
}
