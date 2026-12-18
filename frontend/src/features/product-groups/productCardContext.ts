import type { QuoteContextItem } from '@/features/site-shell/SiteShellProvider';
import type { PublicProductGroupListItem } from '@/types/contracts/public-product-groups';

// The first code is normally a sample. Only an exact search match selects a variant.
export function productCardContext(product: PublicProductGroupListItem & { href?: string }) {
  const first = product.model_code_summary?.codes[0];
  const variant = first?.match ? { id: first.id, model_code: first.code } : null;
  const quoteItem: QuoteContextItem = {
    product_group_id: product.id,
    product_name: product.name,
    product_variant_id: variant?.id,
    variant_name: first?.match?.name,
    model_code: variant?.model_code,
    request_kind: variant ? 'quote' : 'general'
  };

  return {
    variant,
    quoteItem,
    name: first?.match?.name || product.name,
    priceSummary: first?.match?.price ?? product.public_price_summary,
    href: product.href?.trim() || `/san-pham/${encodeURIComponent(product.slug)}` +
      (variant ? `?variant=${encodeURIComponent(variant.id)}` : '')
  };
}
