'use client';
import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { lineAmounts } from '../../../../shared/quotePricing.cjs';
import { PriceInput } from './PriceInput';
import type { Tax } from '@/features/contact/SalesSettings';
export function TaxPrice({
  group,
  value,
  onChange,
}: {
  group: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const [taxes, set] = useState<Tax[]>();
  useEffect(() => {
    let active = true;
    apiClient
      .get<{ taxes: Tax[] }>('/song-thanh/sales-settings?tax=1')
      .then((r) => {
        if (active) set(r.taxes);
      })
      .catch(() => {
        if (active) set([]);
      });
    return () => {
      active = false;
    };
  }, []);
  if (!taxes) return null;
  const tax = taxes.find((t) => t.groups?.includes(group));
  if (!tax) return <p className="mt-2 text-sm text-amber-800">Chưa xác định thuế GTGT để quy đổi giá.</p>;
  const net = tax && value ? lineAmounts({ price: Number(value), quantity: 1, rate: tax.rate }).net : 0;
  return (
    <div className="mt-3 grid gap-2 text-sm">
      <span>Thuế GTGT · {tax.rate}%</span>
      <label>
        Giá chưa thuế (đ)
        <PriceInput
          value={net ? String(net) : ''}
          onChange={(v) => {
            const gross = lineAmounts({
              price: Number(v),
              quantity: 1,
              rate: tax.rate,
              price_basis: 'net',
            }).gross;
            if (gross <= 2147483647) onChange(v ? String(gross) : '');
          }}
        />
      </label>
    </div>
  );
}
