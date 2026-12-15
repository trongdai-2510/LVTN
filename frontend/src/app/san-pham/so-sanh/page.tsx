import { ComparisonPage } from '@/features/product-comparison/ComparisonPage';
import { getProductToolContent, ProductToolContent, productToolMetadata } from '@/features/product-tools/ProductToolContent';
export function generateMetadata() { return productToolMetadata('compare'); }
export default async function Page() {
  const { page } = await getProductToolContent('compare');
  return <ProductToolContent tool="compare"><ComparisonPage title={page?.title} description={page?.excerpt} /></ProductToolContent>;
}
