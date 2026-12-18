'use client';
import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { PriceInput } from './PriceInput';
type Tax = { id: number; rate: number; name: string; groups: string[] };
export function TaxPrice({
  group,
  value,
  onChange,
}: {
  group: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const [taxes, set] = useState<Tax[]>([]),
    [selected, select] = useState('');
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
  const fixed = taxes.find((t) => t.groups?.includes(group));
  const options = fixed ? [fixed] : taxes.filter((t) => !t.groups?.length);
  const tax = fixed ?? options.find((t) => t.id === Number(selected));
  const net = tax && value ? Math.round((Number(value) * 100) / (100 + tax.rate)) : 0;
  return (
    <div className="mt-3 grid gap-2 text-sm">
      <label>
        Thuế GTGT để quy đổi
        <select
          className="block w-full rounded border p-2"
          value={tax?.id ?? ''}
          onChange={(e) => select(e.target.value)}
          disabled={!!fixed}
        >
          <option value="">{options.length ? 'Chọn nhóm thuế' : 'Chưa có nhóm thuế hiệu lực'}</option>
          {options.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} · {t.rate}%
            </option>
          ))}
        </select>
      </label>
      {tax && (
        <label>
          Giá chưa thuế (đ)
          <PriceInput
            value={net ? String(net) : ''}
            onChange={(v) => {
              const gross = Math.round((Number(v) * (100 + tax.rate)) / 100);
              if (gross <= 2147483647) onChange(v ? String(gross) : '');
            }}
          />
        </label>
      )}
    </div>
  );
}
