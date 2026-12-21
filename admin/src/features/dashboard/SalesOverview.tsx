'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Star } from '@/components/icons';
import { useSalesReport } from '../contact/useSalesReport';
import {
  amount, average, closeRate, reviewMark, showNet, sumMetrics, val,
  type Report, type Staff, type Review,
} from '../contact/careMetrics';
import { SalesChart, shiftPeriod, type Series } from '../contact/SalesChart';
import css from './salesOverview.module.css';

type Overview = Pick<Report, 'manager' | 'trend'> & {
  items: (Omit<Staff, 'reviews'> & {reviews: Pick<Review, 'communication' | 'resolution' | 'reliability' | 'acknowledged_at'>[]})[];
};

export function SalesOverview({ today, refresh }: { today: string; refresh: number }) {
  const [metric, choose] = useState<Series>('flow');
  const [month, setMonth] = useState(today);
  const { data, error } = useSalesReport<Overview>(month, refresh, 'overview');
  const report = '/work?performance=' + month;
  const reviews = report + '&tab=reviews';
  const totals = sumMetrics(data?.items ?? []);
  const won = val(totals, 'won'), lost = val(totals, 'lost');
  const roster = data?.items.filter(p => data.manager ? p.can_review : true) ?? [];
  const pending = roster.filter(p => !p.reviews.length);
  const manager = data?.manager;
  const period = month.slice(5) + '/' + month.slice(0,4);
  const total = won + lost;
  return <section className={css.overview} aria-label="Kinh doanh và đánh giá">
    <header>
      <h2>{data && !manager ? 'Kết quả của tôi' : 'Kết quả kinh doanh'}</h2>
      <div className={css.period}>
        <button aria-label="Tháng trước" disabled={month === '2000-01'} onClick={() => setMonth(shiftPeriod(month,-1))}><ChevronLeft size={17}/></button>
        <strong aria-live="polite">Tháng {period}</strong>
        <button aria-label="Tháng sau" disabled={month >= today} onClick={() => setMonth(shiftPeriod(month,1))}><ChevronRight size={17}/></button>
      </div>
      <Link href={report}>Báo cáo kinh doanh <ArrowRight size={16}/></Link>
    </header>
    {error ? <p role="alert">Chưa tải được kết quả tháng này. <Link href={report}>Mở báo cáo</Link></p> :
      !data ? <p role="status">Đang tổng hợp kết quả…</p> :
      <>
        <dl className={css.metrics}>
          <div><dt>Giá trị đơn đã duyệt</dt><dd>{amount(val(totals,'approved_value'))}</dd>
            <small>{won} đơn · Trước đổi trả</small></div>
          <div><dt>Doanh số thuần trước thuế</dt>
            <dd>{showNet(totals, 'Chờ tách thuế')}</dd>
            <small>{val(totals,'legacy') > 0 ? val(totals,'legacy') + ' đơn chưa tách thuế' : 'Đã trừ hàng trả'}</small>
          </div>
          <div><dt>Hoa hồng sau điều chỉnh</dt><dd>{amount(val(totals,'earned'))}</dd>
            <small>Đã chi trong tháng · {amount(val(totals,'paid'))}</small></div>
        </dl>
        {val(totals,'legacy') > 0 && (
          <Link href={report + '&detail=legacy'} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline">
            Đối chiếu {val(totals,'legacy')} đơn thiếu thuế · {amount(val(totals,'legacy_amount'))} <ArrowRight size={16} />
          </Link>
        )}
        <div className={css.charts}>
          <SalesChart metric={metric} choose={choose} items={data.trend} month={month} setMonth={setMonth}/>
          <section className={css.outcomes} aria-label="Kết quả chốt đơn">
            <h3>Tỷ lệ chốt đơn</h3>
            <div className={css.breakdown}>
              <div className={css.ring}>
                <svg aria-hidden="true" viewBox="0 0 120 120">
                  <circle cx="60" cy="60" r="50" fill="none" stroke={total ? '#ecad54' : '#e2eaf1'} strokeWidth="15"/>
                  {!!won && <circle cx="60" cy="60" r="50" fill="none" stroke="#008675" strokeWidth="15"
                    transform="rotate(-90 60 60)" pathLength="100" strokeDasharray={100*won/total + ' 100'}/>}
                </svg>
                <strong>{closeRate(totals)}</strong>
              </div>
              <dl>
                <div><dt>Đã duyệt</dt><dd>{won}</dd></div>
                <div><dt>Không chốt</dt><dd>{lost}</dd></div>
              </dl>
            </div>
          </section>
        </div>
        <section className={css.people}>
          <header>
            <h2>{manager ? 'Đánh giá nhân viên' : 'Đánh giá của tôi'}</h2>
            {manager && <span>{pending.length} chờ đánh giá</span>}
            <Link href={reviews}>{manager ? 'Cả nhóm' : 'Chi tiết'} <ArrowRight size={16}/></Link>
          </header>
          {!roster.length && <p>Chưa có nhân viên kinh doanh.</p>}
          {[...pending,...roster.filter(p=>p.reviews.length)].slice(0,3).map(person => {
            const m = person.metrics, latest = person.reviews[0];
            const completed = val(m,'completed'), onTime = val(m,'on_time');
            return <div key={person.staff} className={css.person}>
              <strong>{person.name}</strong>
              <div><small>Khách đánh giá</small>
                <span><Star size={15}/> {val(m,'rated') ? average(m) + ' · ' + val(m,'rated') + ' lượt' : 'Chưa có'}</span>
              </div>
              <div><small>Hẹn đúng giờ</small><span>
                {completed ? <><progress aria-label="Hẹn đúng giờ" max={completed} value={onTime}/>{onTime}/{completed}</> : 'Chưa có hẹn'}
              </span></div>
              <div><small>Điểm quản lý{latest && (latest.acknowledged_at ? ' · Đã đọc' : ' · Chưa xác nhận')}</small><span>{latest ? reviewMark(latest) : 'Chưa chấm'}</span></div>
              <Link href={reviews + (manager ? '&staff=' + person.staff : '')}>
                {manager && !latest ? 'Viết đánh giá' : latest ? (!manager && !latest.acknowledged_at ? 'Xem và xác nhận' : 'Xem đánh giá') : 'Xem kết quả'} <ArrowRight size={16}/>
              </Link>
            </div>;
          })}
        </section>
      </>}
  </section>;
}
