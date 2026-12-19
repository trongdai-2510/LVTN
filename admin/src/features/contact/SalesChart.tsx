'use client';

import { amount, type Trend } from './careMetrics';
import css from './salesChart.module.css';

const series = {
  flow: 'Phiếu và đơn hàng',
  approved_value: 'Giá trị đơn đã duyệt',
  revenue: 'Doanh số thuần trước thuế',
  earned: 'Hoa hồng sau điều chỉnh',
};
export type Series = keyof typeof series;
const units = [
  {factor: 1e9, label: 'Tỷ đồng'},
  {factor: 1e6, label: 'Triệu đồng'},
  {factor: 1e3, label: 'Nghìn đồng'},
  {factor: 1, label: 'Đồng'},
];
export function shiftPeriod(month: string, offset: number) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0,7);
}

export function SalesChart({ items, month, setMonth, metric, choose }: {
  items: Trend[];
  metric: Series;
  choose: (metric: Series) => void;
  month: string;
  setMonth: (month: string) => void;
}) {
  const flow = metric === 'flow';
  const points = Array.from({length: 6}, (_, index) => {
    const period = shiftPeriod(month, index - 5);
    const rows = items.filter(row => row.period === period);
    const sum = (key: 'received' | 'won' | Exclude<Series,'flow'>) =>
      rows.reduce((n, row) => n + Number(row[key]), 0);
    return { period, values: flow ? [sum('received'), sum('won')] : [sum(metric)] };
  });
  const values = points.flatMap(p => p.values);
  const low = Math.min(0,...values);
  const high = Math.max(0,...values);
  const range = Math.max(1, high - low);
  const scale = 10 ** Math.floor(Math.log10(range / 4));
  const step = Math.max(1, scale * ([1, 2, 5, 10].find(n => n * scale >= range / 5) ?? 10));
  const unit = units.find(u => Math.max(high, -low) >= u.factor) ?? units[3];
  const format = (value: number) => (flow ? value : value / unit.factor)
    .toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  const start = Math.floor(low / step);
  const end = Math.max(start + 1, Math.ceil(high / step));
  const position = (value: number) => 100 * (value / step - start) / (end - start);
  return <section className={css.chart} aria-label="Xu hướng sáu tháng">
    <div className={css.header}>
      <select aria-label="Chỉ số biểu đồ" value={metric} onChange={event => choose(event.target.value as Series)}>
        {Object.entries(series).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      {flow ? <div className={css.legend}><span>Tiếp nhận</span><span>Đã duyệt</span></div>
        : <span>{unit.label}</span>}
    </div>
    {!high && !low ? <p className={css.empty}>
      {metric === 'revenue' ? 'Chưa có doanh số đã tách thuế trong 6 tháng này.' : 'Không phát sinh trong 6 tháng này.'}
    </p> : <div className={css.plot} data-money={!flow}>
      {Array.from({length: end - start + 1}, (_,i) => {
        const tick = (start + i) * step;
        return <div aria-hidden="true" key={tick} className={css.line} data-zero={tick===0} style={{bottom:position(tick)+'%'}}>
          <span>{format(tick)}</span>
        </div>;
      })}
      {points.map(({period,values}) => {
        const name = period.slice(5) + '/' + period.slice(0,4);
        const detail = name + ' · ' + (flow ? values[0]+' tiếp nhận · '+values[1]+' đã duyệt' : amount(values[0]));
        return <button type="button" key={period} title={detail} aria-label={detail} aria-pressed={month===period}
          disabled={period<'2000-01'} onClick={()=>setMonth(period)}>
          {values.map((value,i) => <span key={i} className={css.track} aria-hidden="true">
            <i data-negative={value<0} style={{bottom: position(Math.min(0,value))+'%',height:Math.abs(position(value)-position(0))+'%'}}>
              {value!==0 && <b>{format(value)}</b>}
            </i>
          </span>)}
          <small>{period.slice(-2)}/{period.slice(2,4)}</small>
        </button>;
      })}
    </div>}
  </section>;
}
