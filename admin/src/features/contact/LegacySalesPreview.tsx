import { useState } from 'react';
import { amount } from './careMetrics';

// One unallocated order only. Never change the report, export or commission basis.
export function LegacySalesPreview({ value, revenue }: { value: number; revenue: number }) {
  const [scenario, choose] = useState('');
  const [basis, percent] = scenario.split('-');
  const rate = Number(percent ?? 0);
  const included = basis === 'gross';
  const net = included ? Math.round(value * 100 / (100 + rate)) : value;
  const tax = included ? value - net : Math.round(value * rate / 100);
  if (value <= 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-border py-2 text-sm">
      <span>Đơn chưa tách thuế · <strong>{amount(value)}</strong></span>
      <select aria-label="Mô phỏng tách thuế" value={scenario} onChange={e => choose(e.target.value)}
        className="min-h-10 max-w-full cursor-pointer rounded-md border border-border bg-white px-2 font-medium text-primary">
        <option value="">Thử tách thuế</option>
        {[8, 10].map(percent => <option key={percent} value={'gross-' + percent}>Giá đã gồm {percent}%</option>)}
        {[8, 10].map(percent => <option key={-percent} value={'net-' + percent}>Giá chưa gồm {percent}%</option>)}
      </select>
      {rate > 0 && <button type="button" className="min-h-10 text-primary hover:underline" onClick={() => choose('')}>Đóng mô phỏng</button>}
      <div role="status" className="flex w-full flex-wrap gap-x-6 gap-y-2 bg-sky-50 px-3 py-3 empty:hidden">
        {rate > 0 && <>
          <strong className="text-sky-900">Mô phỏng · Không ghi sổ</strong>
          <span>Tiền hàng <b>{amount(net)}</b></span>
          <span>GTGT <b>{amount(tax)}</b></span>
          <span>Tổng đơn <b>{amount(net + tax)}</b></span>
          <span>Doanh số tháng trước thuế <b>{amount(revenue + net)}</b></span>
        </>}
      </div>
    </div>
  );
}
