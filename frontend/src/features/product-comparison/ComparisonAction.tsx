"use client";
import { ProductToolIcon } from '@/features/product-tools/ProductToolIcon';
import type { ComparisonGroup } from './comparison.types';
import { comparisonKey } from './comparisonState';
import { useComparison } from './ComparisonProvider';

export function ComparisonAction({ group, variant, disabled = false }: {
  disabled?: boolean; group: ComparisonGroup; variant?: { id: string; model_code: string | null } | null;
}) {
  const comparison = useComparison();
  const selectedItems = comparison.result?.items.filter(item => item.product_group_id === group.id
    && comparison.references.some(reference => comparisonKey(reference) === comparisonKey(item))) ?? [];
  const count = group.variant_count ?? group.model_code_summary?.count;
  const reference = variant ? { scope: 'variant' as const, id: variant.id }
    : count !== undefined && count <= 1 ? selectedItems[0] : selectedItems.find(item => item.scope === 'group');
  const selected = Boolean(reference && comparison.references.some(item => comparisonKey(item) === comparisonKey(reference)));
  const preparing = comparison.preparingGroupId === group.id;
  const label = preparing ? 'Đang kiểm tra…' : selected ? 'Bỏ khỏi so sánh'
    : selectedItems.length ? `Đã chọn ${selectedItems.length} mã · Chọn thêm` : 'So sánh';
  return <button disabled={disabled || comparison.loading} type="button"
    className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-primaryStrong transition-colors hover:bg-subtle focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-wait disabled:opacity-60"
    aria-label={`${selected ? 'Bỏ so sánh' : 'So sánh'} ${variant?.model_code ?? group.name}`}
    aria-pressed={reference ? selected : undefined} aria-busy={preparing}
    onClick={() => selected && reference ? comparison.remove(comparisonKey(reference))
      : variant ? comparison.addVariant(variant.id) : comparison.chooseGroup(group)}>
    <ProductToolIcon name={selected ? 'check' : 'compare'} size={17} />{label}
  </button>;
}
