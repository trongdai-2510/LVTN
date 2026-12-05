'use client';

import { useEffect, useState } from 'react';
import { useAuthState } from '@/features/auth/useAuthState';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { FormFeedback } from '@/components/form/FormFeedback';
import { apiClient } from '@/lib/api-client';
import { TechnicalFactRow } from './TechnicalFactRow';
import { TechnicalSpecRules } from './TechnicalSpecRules';
import { technicalRoot, type TechnicalCatalogItem, type TechnicalFacts, type TechnicalRules } from './technicalSpecTypes';

export function TechnicalFactsPanel({ variantId, refreshKey }: { variantId: string; refreshKey: string }) {
  const auth = useAuthState();
  const allowed = auth.hydrated && ['product_group.read', 'product_variant.read'].every((permission) => auth.permissions.includes(permission));
  if (!allowed) return null;
  const permissionKey = `${auth.user?.id}:${[...auth.roles].sort().join(',')}:${[...auth.permissions].sort().join(',')}`;
  const canWrite = auth.permissions.includes('product_variant.update');
  return <FactsContent key={`${variantId}:${permissionKey}`} variantId={variantId} refreshKey={refreshKey} canWrite={canWrite} canReview={canWrite && auth.permissions.includes('technical_spec.verify')} canReviewRules={canWrite && auth.permissions.includes('spec_alias.review')} />;
}
function FactsContent({ variantId, refreshKey, canWrite, canReview, canReviewRules }: { variantId: string; refreshKey: string; canWrite: boolean; canReview: boolean; canReviewRules: boolean }) {
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ facts: TechnicalFacts; catalog: TechnicalCatalogItem[]; rules: TechnicalRules } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const reload = () => setVersion((value) => value + 1);
  useEffect(() => {
    if (!open) return;
    let current = true;
    setLoading(true); setError(null);
    Promise.all([apiClient.get<TechnicalFacts>(`${technicalRoot}/variants/${variantId}`), apiClient.get<{ items: TechnicalCatalogItem[] }>(`${technicalRoot}/catalog`), apiClient.get<TechnicalRules>(`${technicalRoot}/variants/${variantId}/alias-rules`)])
      .then(([facts, catalog, rules]) => { if (current) setResult({ facts, catalog: catalog.items, rules }); })
      .catch((cause) => { if (current) { setError(cause); setResult(null); } }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [open, variantId, refreshKey, version]);
  const facts = result?.facts.facts.filter((fact) => filter === 'all' || (filter === 'pending' ? fact.status !== 'verified' && fact.status !== 'rejected' : fact.status === filter)) ?? [];
  const pageCount = Math.max(1, Math.ceil(facts.length / 20));
  const currentPage = Math.min(page, pageCount);
  return <details className="my-4 min-w-0 rounded-sm border border-border bg-panel p-4" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Thông số kỹ thuật có kiểm chứng</summary>
    {open && <section className="mt-4 min-w-0 space-y-4" aria-label="Thông số kỹ thuật có kiểm chứng" aria-busy={loading}>
      <p className="text-sm text-muted-foreground">Đối chiếu dữ liệu đã lưu của đúng model. Chuẩn hóa chỉ tạo ứng viên; người có quyền duyệt phải kiểm chứng nguồn riêng. Có thông số đã xác minh chưa đồng nghĩa sản phẩm đáp ứng mọi yêu cầu lựa chọn.</p>
      <Button type="button" size="sm" variant="secondary" disabled={loading} onClick={reload}>Đọc lại nguồn kỹ thuật</Button>
      <FormFeedback error={error} context="module-action" />
      {loading && <p role="status" className="text-sm">Đang đối chiếu nguồn và lịch sử xác minh…</p>}
      {result && <div className="space-y-4" inert={loading || undefined}>
        <p className="break-words text-sm">Model: <strong>{result.facts.model_code || 'Chưa có model'}</strong> · {result.facts.facts.length} nguồn · {result.facts.public_eligible ? 'Đang đủ điều kiện hiển thị công khai' : 'Chưa đủ điều kiện hiển thị công khai'}</p>
        {!result.facts.is_complete && <p role="alert" className="rounded-sm border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Chưa đọc đủ tất cả nguồn hoặc quy tắc. Giới hạn {result.facts.source_limit} nguồn; không xác minh hay kết luận lựa chọn từ bản đọc thiếu này.</p>}
        <label className="block max-w-sm text-sm">Lọc tình trạng nguồn<Select value={filter} onChange={(event) => { setFilter(event.target.value); setPage(1); }}><option value="all">Tất cả nguồn</option><option value="pending">Cần kiểm chứng</option><option value="verified">Đã xác minh</option><option value="conflict">Xung đột</option><option value="rejected">Đã loại nguồn</option></Select></label>
        {!facts.length && <p className="text-sm text-muted-foreground">Chưa có nguồn phù hợp bộ lọc. Thêm hoặc chỉnh dữ liệu trong phần thông số biến thể rồi đọc lại.</p>}
        <div className="space-y-3">{facts.slice((currentPage - 1) * 20, currentPage * 20).map((fact) => <TechnicalFactRow key={`${fact.source.kind}:${fact.source.id}:${fact.review_key}`} fact={fact} variantId={variantId} catalog={result.catalog} canReview={canReview} complete={result.facts.is_complete} onChanged={reload} />)}</div>
        {pageCount > 1 && <nav className="flex flex-wrap items-center gap-3 text-sm" aria-label="Trang nguồn kỹ thuật"><Button type="button" size="sm" variant="secondary" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Trang trước</Button><span>{currentPage} / {pageCount}</span><Button type="button" size="sm" variant="secondary" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Trang sau</Button></nav>}
        <TechnicalSpecRules variantId={variantId} facts={result.facts.facts} catalog={result.catalog} rules={result.rules} canWrite={canWrite} canReview={canReviewRules} onChanged={reload} />
      </div>}
    </section>}
  </details>;
}
