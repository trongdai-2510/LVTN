'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { FormFeedback } from '@/components/form/FormFeedback';
import { apiClient } from '@/lib/api-client';
import { TechnicalRuleReview } from './TechnicalRuleReview';
import { scopeLabel, technicalRoot, type RuleScope, type TechnicalCatalogItem, type TechnicalFact, type TechnicalRule, type TechnicalRules } from './technicalSpecTypes';

export function TechnicalSpecRules({ variantId, facts, catalog, rules, canWrite, canReview, onChanged }: {
  variantId: string; facts: TechnicalFact[]; catalog: TechnicalCatalogItem[]; rules: TechnicalRules; canWrite: boolean; canReview: boolean; onChanged: () => void;
}) {
  const [source, setSource] = useState('');
  const [key, setKey] = useState(catalog[0]?.key || '');
  const [unit, setUnit] = useState('');
  const [scope, setScope] = useState<RuleScope>(rules.scope_options[0] || 'category');
  const [family, setFamily] = useState<TechnicalRule | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const selected = facts.find((fact) => `${fact.source.kind}:${fact.source.id}` === source);
  async function create() {
    if (!selected || busy) return;
    setBusy(true); setError(null); setNotice('');
    try {
      await apiClient.post(`${technicalRoot}/variants/${variantId}/alias-rules`, { source_kind: selected.source.kind, source_id: selected.source.id, key,
        unit: unit || undefined, scope_kind: scope, family_id: family?.family_id });
      setFamily(null); setNotice('Đã gửi quy tắc nháp. Quy tắc chỉ được áp dụng sau khi duyệt đối chiếu nguồn mẫu.'); onChanged();
    } catch (cause) { setError(cause); } finally { setBusy(false); }
  }
  function revise(rule: TechnicalRule) {
    const sample = facts.find((fact) => fact.source.label === rule.alias && fact.source.kind === rule.scope.source_kind);
    setSource(sample ? `${sample.source.kind}:${sample.source.id}` : ''); setKey(rule.canonical_key); setUnit(rule.unit || ''); setFamily(rule);
    setScope(rule.scope.brand_id && rule.scope.category_id ? 'brand_category' : rule.scope.brand_id ? 'brand' : 'category');
  }
  return <details className="min-w-0 border-t border-border pt-4">
    <summary className="cursor-pointer text-sm font-semibold">Quy tắc tên gọi và đơn vị theo phạm vi</summary>
    <p className="mt-3 text-sm text-muted-foreground">Quy tắc diễn giải tên cột trong cùng hãng hoặc danh mục. Duyệt quy tắc không xác minh hàng loạt dữ liệu. Mỗi lần bật lại hoặc thay phiên bản đều cần kiểm chứng lại các nguồn liên quan.</p>
    {rules.items.length >= 50 && <p className="mt-2 text-sm">Đang hiển thị 50 phiên bản mới nhất phù hợp ngữ cảnh.</p>}
    {rules.items.map((rule) => <TechnicalRuleReview key={`${rule.id}:${rule.activation_epoch}:${rule.status}`} rule={rule} variantId={variantId} facts={facts} catalog={catalog} canReview={canReview} canWrite={canWrite} onChanged={onChanged} onRevise={() => revise(rule)} />)}
    {!rules.items.length && <p className="mt-3 text-sm text-muted-foreground">Chưa có quy tắc riêng trong ngữ cảnh này.</p>}
    {canWrite && <div className="mt-4 space-y-3 rounded-sm border border-border p-3" role="group" aria-label="Đề xuất quy tắc thông số">
      <h4 className="text-sm font-semibold">{family ? `Đề xuất phiên bản tiếp theo của “${family.alias}”` : 'Đề xuất quy tắc mới'}</h4>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm">Nguồn mẫu<Select aria-label="Nguồn mẫu" value={source} disabled={busy} onChange={(event) => setSource(event.target.value)}><option value="">Chọn nguồn đã lưu</option>{facts.map((fact) => <option key={`${fact.source.kind}:${fact.source.id}`} value={`${fact.source.kind}:${fact.source.id}`}>{fact.source.label} = {fact.source.value.slice(0, 80)}</option>)}</Select></label>
        <label className="min-w-0 text-sm">Đại lượng chuẩn<Select aria-label="Đại lượng chuẩn" value={key} disabled={busy} onChange={(event) => { setKey(event.target.value); setUnit(''); }}>{catalog.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</Select></label>
        <label className="text-sm">Đơn vị khi nguồn thiếu<Select aria-label="Đơn vị khi nguồn thiếu" value={unit} disabled={busy} onChange={(event) => setUnit(event.target.value)}><option value="">Yêu cầu đơn vị trong nguồn</option>{catalog.find((item) => item.key === key)?.allowed_units.map((item) => <option key={item} value={item}>{item}</option>)}</Select></label>
        <label className="text-sm">Giới hạn áp dụng<Select aria-label="Giới hạn áp dụng" value={scope} disabled={busy || !!family} onChange={(event) => setScope(event.target.value as RuleScope)}>{rules.scope_options.map((item) => <option key={item} value={item}>{scopeLabel[item]}</option>)}</Select></label>
      </div>
      {selected && <p className="break-words text-sm">Nhãn quy tắc lấy từ nguồn: <strong>{selected.source.label}</strong>. Hãng, danh mục và loại nguồn được backend lấy từ bản ghi hiện tại.</p>}
      <FormFeedback error={error} successMessage={notice} context="module-action" />
      <div className="flex flex-wrap gap-2"><Button type="button" size="sm" disabled={busy || !selected || !key} onClick={() => void create()}>Gửi quy tắc chờ duyệt</Button>{family && <Button type="button" size="sm" variant="secondary" onClick={() => setFamily(null)}>Hủy tạo phiên bản</Button>}</div>
    </div>}
  </details>;
}
