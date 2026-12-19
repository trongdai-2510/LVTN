'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  ArrowRight,
  BarChart3,
  RefreshCw
} from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { useAuthState } from '@/features/auth/useAuthState';
import { SalesOverview } from './SalesOverview';
import { canSeeSales } from '../contact/careMetrics';
import {DashboardReports} from './DashboardReports';
import {DashboardPriority} from './DashboardPriority';
import { extractItems, extractPagination } from '@/features/shared/extract';
import { apiClient } from '@/lib/api-client';
import { endpoints } from '@/lib/api-endpoints';
import { cn } from '@/lib/cn';
import { PERMISSIONS, hasPermission } from '@/lib/permissions';
import styles from './dashboard.module.css';

type AnalyticsMode = 'days' | 'month' | 'year';

interface TrafficPoint {
  key: string;
  label: string;
  view_count: number;
}

interface TopProduct {
  id: string;
  name: string;
  slug: string;
  brand_name: string | null;
  period_view_count: number;
  total_view_count: number;
}

interface AnalyticsResponse {
  range: {
    mode: AnalyticsMode;
    year: number;
    month: number | null;
    start_date: string;
    end_date: string;
    label: string;
  };
  traffic: { total: number; series: TrafficPoint[] };
  top_products: TopProduct[];
}

interface OperationsSnapshot {
  contacts: number | null;
  quotes: number | null;
  publishedProducts: number | null;
}

interface DashboardData {operations:OperationsSnapshot;newRequestError:boolean;hasUnavailableData:boolean}

const EMPTY_OPERATIONS: OperationsSnapshot = {
  contacts: null,
  quotes: null,
  publishedProducts: null
};

export default function DashboardPage() {
  const auth = useAuthState();
  const todayKey = vietnamTodayKey();
  const currentYear = Number(todayKey.slice(0, 4));
  const currentMonth = Number(todayKey.slice(5, 7));
  const [view, setView] = useState<'work' | 'reports'>('work');
  const [mode, setMode] = useState<AnalyticsMode>('days');
  const [monthValue, setMonthValue] = useState(`${currentYear}-${pad(currentMonth)}`);
  const [year, setYear] = useState(currentYear);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [analyticsError, setAnalyticsError] = useState(false);
  const [operations, setOperations] = useState<OperationsSnapshot>(EMPTY_OPERATIONS);
  const [newRequestError, setNewRequestError] = useState(false);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [operationsLoading, setOperationsLoading] = useState(true);
  const [operationsError, setOperationsError] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [priorityRefresh,setPriorityRefresh]=useState(0);
  const analyticsRun = useRef(0);
  const operationsRun = useRef(0);

  const permissions = auth.permissions;
  const flags = useMemo(
    () => ({
      products: hasPermission(permissions, PERMISSIONS.productGroupRead),
      contacts: hasPermission(permissions, PERMISSIONS.contactRead),
      quotes: hasPermission(permissions, PERMISSIONS.quoteRead),
      imports: hasPermission(permissions, PERMISSIONS.importRead)
    }),
    [permissions]
  );

  const loadAnalytics = useCallback(async () => {
    if (!auth.hydrated) return;
    const run = ++analyticsRun.current;
    if (!flags.products) {
      setAnalytics(null);
      setAnalyticsError(false);
      setAnalyticsLoading(false);
      return;
    }
    setAnalyticsLoading(true);

    const [selectedYear, selectedMonth] = monthValue.split('-').map(Number);
    const analyticsParams = new URLSearchParams({ mode });
    if (mode === 'month') {
      analyticsParams.set('year', String(selectedYear));
      analyticsParams.set('month', String(selectedMonth));
    }
    if (mode === 'year') analyticsParams.set('year', String(year));

    try {
      const result = await apiClient.get<AnalyticsResponse>(`${endpoints.songThanh.dashboardAnalytics}?${analyticsParams.toString()}`);
      if (run !== analyticsRun.current) return;
      setAnalytics(result);
      setAnalyticsError(false);
    } catch {
      if (run !== analyticsRun.current) return;
      setAnalytics(null);
      setAnalyticsError(true);
    } finally {
      if (run === analyticsRun.current) setAnalyticsLoading(false);
    }
  }, [auth.hydrated, flags.products, mode, monthValue, year]);

  const loadOperations = useCallback(async () => {
    if (!auth.hydrated) return;
    const run = ++operationsRun.current;
    setOperationsLoading(true);
    try {
      const result = await fetchDashboardData(flags);
      if (run !== operationsRun.current) return;
      setOperations(result.operations);
      setNewRequestError(result.newRequestError);
      setOperationsError(result.hasUnavailableData);
      setLastUpdated(new Date());
    } catch {
      if (run !== operationsRun.current) return;
      setOperations(EMPTY_OPERATIONS);
      setNewRequestError(true);
      setOperationsError(true);
    } finally {
      if (run === operationsRun.current) setOperationsLoading(false);
    }
  }, [auth.hydrated, auth.user?.email, flags]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  useEffect(() => {
    void loadOperations();
  }, [loadOperations]);

  const loading = analyticsLoading || operationsLoading;
  const error = [analyticsError && 'Không tải được số liệu lượt xem.', operationsError && 'Một số công việc chưa tải được.'].filter(Boolean).join(' ');
  const websiteMetrics = [
    { label: 'Lượt xem trang', value: analyticsError ? null : analytics?.traffic.total ?? null, note: analytics?.range.label ?? 'Kỳ đang chọn', visible: flags.products, loading: analyticsLoading && !analytics },
    { label: 'Sản phẩm công khai', value: operations.publishedProducts, note: 'Hiện tại', visible: flags.products, loading: operationsLoading },
  ].filter((metric) => metric.visible);
  const requests = [
    { label: 'Liên hệ mới', value: newRequestError ? null : operations.contacts, visible: flags.contacts, loading: operationsLoading },
    { label: 'Báo giá mới', value: newRequestError ? null : operations.quotes, visible: flags.quotes, loading: operationsLoading }
  ].filter((metric) => metric.visible);

  const requestSummary = requests.flatMap(({value, loading, label}) =>
    !loading && value && value > 0 ? [label + ' · ' + formatNumber(value)] : []
  ).join(' / ');
  const hasWorkAccess = ['contact.read', 'quote.read', 'import.read', 'product_group.read', 'page_content.read', 'project.read', 'service.read'].some((code) => permissions.includes(code));
  return (
    <section className={styles.dashboard}>
      <header className={styles.pageHeader}>
        <div className={styles.pageTitle}><h1>Tổng quan</h1><p className={styles.pageDate}>{formatVietnamDate(todayKey)}</p></div>
      <div className={styles.pageToolbar}><div className={styles.viewSwitch} role="group" aria-label="Nội dung tổng quan">
        <button type="button" aria-pressed={view === 'work'} onClick={() => setView('work')}>Tổng quan</button>
        {hasWorkAccess && <button type="button" aria-pressed={view === 'reports'} onClick={() => setView('reports')}>Báo cáo chi tiết</button>}
      </div>{lastUpdated && <span className={styles.updatedTime}>Cập nhật {formatTime(lastUpdated)}</span>}</div>
        <div className={styles.pageActions}>
          <Button type="button" variant="ghost" aria-label="Làm mới" onClick={() => { setPriorityRefresh((value) => value + 1); void Promise.all([loadAnalytics(), loadOperations()]); }} disabled={loading}><RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} /><span className={styles.refreshLabel}>Làm mới</span></Button>
        </div>
      </header>
      {error && <div role="alert" className={styles.pageError}>{error}</div>}
      {view === 'work' ? <>
        {canSeeSales(auth.roles, permissions) && (
          <SalesOverview key={auth.user?.id + ':' + auth.roles.join() + ':' + permissions.join()} today={todayKey.slice(0,7)} refresh={priorityRefresh}/>
        )}
        <div className={styles.commandLayout}>
          <DashboardPriority refreshKey={priorityRefresh} requestSummary={requestSummary}/>
          {flags.products && <aside className={styles.websiteSnapshot}>
            <header><span className={styles.eyebrow}>WEBSITE SONG THANH</span><button type="button" onClick={()=>setView('reports')}>Xem báo cáo<ArrowRight size={15}/></button></header>
            <div className="flex flex-wrap gap-x-5 gap-y-1 px-5 py-2 text-sm text-muted-foreground">
              {websiteMetrics.map(metric => <span key={metric.label}>{metric.label} <strong className="text-foreground">
                {metric.loading ? '…' : metric.value === null ? '—' : formatNumber(metric.value)}
              </strong></span>)}
            </div>
            <div data-dashboard-analytics="true"><TrafficPanel compact analytics={analytics} loading={analyticsLoading} hasError={analyticsError} mode={mode} todayKey={todayKey} controls={<Select aria-label="Khoảng thời gian tổng quan" value={mode} onChange={(event)=>setMode(event.target.value as AnalyticsMode)}><option value="days">20 ngày gần nhất</option><option value="month">Tháng {monthValue.slice(5)}/{monthValue.slice(0,4)}</option><option value="year">Năm {year}</option></Select>}/></div>
            <div className={styles.shortcutRow}>
              <Link href="/product-groups">Xem sản phẩm<ArrowRight size={15}/></Link>
              {flags.imports && <Link href="/import">Nhập Excel<ArrowRight size={15}/></Link>}
              {[PERMISSIONS.fileRead, PERMISSIONS.productVariantRead, PERMISSIONS.productGroupUpdate].every(
                (code) => permissions.includes(code)
              ) && <Link href="/media">Gán ảnh hàng loạt<ArrowRight size={15}/></Link>}
            </div>
          </aside>}
        </div>
        {!hasWorkAccess && <div className={styles.noAccess}>Bạn chưa có quyền xem công việc. Liên hệ quản trị viên để được cấp quyền.</div>}
      </> : <DashboardReports website={<div className={styles.reportingPage}>
        <section aria-label="Số liệu tổng quan" className={styles.reportMetrics}>{websiteMetrics.map(metric=><div key={metric.label}><span>{metric.label}</span>{metric.loading?<div className="h-7 w-16 animate-pulse rounded bg-slate-100"/>:<strong>{metric.value===null?'—':formatNumber(metric.value)}</strong>}<small>{metric.note}</small></div>)}</section>
        {flags.products&&<section className={styles.websiteReport} aria-labelledby="dashboard-analytics-title" data-dashboard-analytics="true">
          <div className={styles.analyticsHeader}><h2 id="dashboard-analytics-title">Hoạt động website</h2><AnalyticsPeriodControls mode={mode} monthValue={monthValue} year={year} currentYear={currentYear} todayKey={todayKey} onModeChange={setMode} onMonthChange={setMonthValue} onYearChange={setYear}/></div>
          <div className={styles.analyticsGrid}><TrafficPanel analytics={analytics} loading={analyticsLoading} hasError={analyticsError} mode={mode} todayKey={todayKey}/><TopProductsPanel analytics={analytics} loading={analyticsLoading} hasError={analyticsError}/></div>
        </section>}
      </div>}/>}
    </section>
  );
}

function AnalyticsPeriodControls({
  mode,
  monthValue,
  year,
  currentYear,
  todayKey,
  onModeChange,
  onMonthChange,
  onYearChange
}: {
  mode: AnalyticsMode;
  monthValue: string;
  year: number;
  currentYear: number;
  todayKey: string;
  onModeChange: (mode: AnalyticsMode) => void;
  onMonthChange: (value: string) => void;
  onYearChange: (year: number) => void;
}) {
  const monthChoices = Array.from({ length: Math.max(1, currentYear - 2019) }, (_, index) => currentYear - index);
  return (
    <div className="flex w-full items-center gap-2 sm:w-auto" aria-label="Khoảng thời gian phân tích">
      <div className="inline-flex min-w-0 flex-1 rounded-md border border-slate-200 bg-white p-0.5 sm:flex-none" role="group" aria-label="Chế độ thời gian">
        {([
          ['days', '20 ngày', '20 ngày'],
          ['month', 'Theo tháng', 'Tháng'],
          ['year', 'Theo năm', 'Năm']
        ] as const).map(([value, label, shortLabel]) => (
          <button
            key={value}
            type="button"
            onClick={() => onModeChange(value)}
            aria-pressed={mode === value}
            aria-label={label}
            className={cn(
              'min-h-11 min-w-0 flex-1 whitespace-nowrap rounded px-0 text-xs font-medium transition-colors sm:min-h-10 sm:flex-none sm:px-3',
              mode === value ? 'bg-blue-800 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            )}
          >
            <span className="sm:hidden">{shortLabel}</span><span className="hidden sm:inline">{label}</span>
          </button>
        ))}
      </div>
      {mode === 'days' ? <span className="inline-flex h-11 w-[104px] shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-xs text-slate-500 sm:hidden">Đến hôm nay</span> : null}
      {mode === 'month' ? (
        <>
          <div className="w-[104px] shrink-0 sm:hidden">
            <Select aria-label="Chọn tháng" value={monthValue} onChange={(event) => onMonthChange(event.target.value)} className="h-11 px-2 pr-8 text-xs">
              {monthChoices.map((optionYear) => {
                const monthCount = optionYear === currentYear ? Number(todayKey.slice(5, 7)) : 12;
                return (
                  <optgroup key={optionYear} label={String(optionYear)}>
                    {Array.from({ length: monthCount }, (_, index) => monthCount - index).map((optionMonth) => (
                      <option key={`${optionYear}-${optionMonth}`} value={`${optionYear}-${pad(optionMonth)}`}>{pad(optionMonth)}/{optionYear}</option>
                    ))}
                  </optgroup>
                );
              })}
            </Select>
          </div>
          <input
            type="month"
            aria-label="Chọn tháng"
            value={monthValue}
            max={todayKey.slice(0, 7)}
            onChange={(event) => onMonthChange(event.target.value)}
            className="hidden h-10 w-[155px] min-w-0 shrink-0 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 sm:block"
          />
        </>
      ) : null}
      {mode === 'year' ? (
        <div className="w-[104px] shrink-0 sm:w-28">
          <Select aria-label="Chọn năm" value={year} onChange={(event) => onYearChange(Number(event.target.value))} className="h-11 px-2 pr-8 sm:h-10">
            {Array.from({ length: Math.max(1, currentYear - 2019) }, (_, index) => currentYear - index).map(
              (option) => <option key={option} value={option}>{option}</option>
            )}
          </Select>
        </div>
      ) : null}
    </div>
  );
}

function TrafficPanel({
  analytics,
  loading,
  hasError,
  mode,
  todayKey,
  controls,
  compact = false
}: {
  analytics: AnalyticsResponse | null;
  loading: boolean;
  hasError: boolean;
  mode: AnalyticsMode;
  todayKey: string;
  controls?: ReactNode;
  compact?: boolean;
}) {
  const [display, setDisplay] = useState<'chart' | 'table'>('chart');
  const allPoints = analytics?.traffic.series ?? [];
  const lastVisibleKey = analytics?.range.mode === 'year' ? todayKey.slice(0, 7) : todayKey;
  const visiblePoints = analytics?.range.mode === 'days'
    ? allPoints
    : allPoints.filter((point) => point.key <= lastVisibleKey);
  const excludesFuture = visiblePoints.length < allPoints.length;
  const displayedMode = analytics?.range.mode ?? mode;

  return (
    <section
      className={cn(styles.trafficPanel, compact && styles.trafficCompact)}
      data-dashboard-traffic="true"
      aria-busy={loading}
    >
      <div className={styles.trafficHeader}>
        <div>
          <h2>Lượt xem trang</h2>
          <p className="mt-0.5 text-xs text-slate-600">{analytics?.range.label ?? (loading ? 'Đang tải dữ liệu' : 'Dữ liệu theo thời gian')}{excludesFuture ? ' · tính đến hôm nay' : ''}</p>
        </div>{controls}
      </div>

      <div className={styles.trafficBody}>
        {analytics && !hasError && visiblePoints.length > 0 ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5" role="group" aria-label="Cách xem lượt xem trang">
              {([['chart', 'Biểu đồ'], ['table', 'Bảng số liệu']] as const).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={display === value} onClick={() => setDisplay(value)} className={cn(
                  'min-h-11 rounded px-3 text-sm font-medium transition-colors sm:min-h-10',
                  display === value ? 'bg-white text-primary shadow-sm' : 'text-slate-600 hover:bg-white hover:text-slate-900'
                )}>{label}</button>
              ))}
            </div>

          </div>
        ) : null}
        {loading && !analytics ? (
          <div className="space-y-3" aria-label="Đang tải biểu đồ">
            <div className="h-10 w-48 animate-pulse rounded bg-slate-100" />
            <div className="h-7 w-28 animate-pulse rounded bg-slate-100" />
            <div className="h-[270px] animate-pulse rounded-md bg-slate-100 sm:h-[310px]" />
          </div>
        ) : hasError ? (
          <DataUnavailable />
        ) : visiblePoints.length > 0 ? (
          display === 'chart' ? <TrafficChart points={visiblePoints} mode={displayedMode} compact={compact}/> : <TrafficTable points={visiblePoints} mode={displayedMode} />
        ) : (
          <EmptyAnalytics />
        )}
        <div aria-hidden="true" className={cn('pointer-events-none absolute inset-0 z-10 rounded-b-lg bg-white transition-opacity duration-200 ease-out motion-reduce:transition-none', loading && analytics ? 'opacity-50' : 'opacity-0')} />
        {loading && analytics ? <span role="status" className="pointer-events-none absolute right-3 top-3 z-20 rounded-md border border-blue-200 bg-white px-2.5 py-1 text-xs font-medium text-blue-800 shadow-sm">Đang cập nhật kỳ mới…</span> : null}
      </div>
    </section>
  );
}

function TrafficChart({ points, mode, compact = false }: { points: TrafficPoint[]; mode: AnalyticsMode; compact?: boolean }) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const maxDaily = Math.max(0, ...points.map((point) => point.view_count));
  const rawStep = (Math.max(1, maxDaily) * 1.12) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = Math.max(1, [1, 2, 2.5, 4, 5, 7.5, 10]
    .map((factor) => factor * magnitude)
    .find((value) => value >= rawStep) ?? magnitude * 10);
  const ceiling = step * 4;
  const coordinates = points.map((point, index) => ({
    x: points.length === 1 ? 500 : 12 + (index * 976) / (points.length - 1),
    y: 220 - (point.view_count / ceiling) * 190
  }));
  const linePath = smoothTrendPath(coordinates);
  const areaPath = `${linePath} L ${coordinates.at(-1)?.x ?? 988} 220 L ${coordinates[0]?.x ?? 12} 220 Z`;
  const matchedIndex = activeKey ? points.findIndex((point) => point.key === activeKey) : -1;
  const selectedIndex = matchedIndex >= 0 ? matchedIndex : points.length - 1;
  const selectedPoint = points[selectedIndex];
  const selectedCoordinate = coordinates[selectedIndex];
  const labels = [0, Math.floor((points.length - 1) / 4), Math.floor((points.length - 1) / 2), Math.floor(((points.length - 1) * 3) / 4), points.length - 1]
    .filter((index, position, values) => values.indexOf(index) === position);
  const selectAt = (clientX: number, bounds: DOMRect) => {
    const relativeX = ((clientX - bounds.left) / bounds.width) * 1000;
    const index = points.length === 1 ? 0 : Math.round(((relativeX - 12) / 976) * (points.length - 1));
    setActiveKey(points[Math.max(0, Math.min(points.length - 1, index))].key);
  };

  return (
    <div data-dashboard-chart="true">
      <div data-traffic-readout="true" aria-live="polite" className={styles.trafficReadout}>
        <strong className="text-base font-semibold leading-none tabular-nums text-slate-950">{formatNumber(selectedPoint.view_count)}</strong>
        <span className="text-xs font-medium text-blue-800">lượt · {selectedPoint.label}</span>
        <span className="ml-auto text-xs text-slate-600">Cao nhất trong kỳ: <strong className="tabular-nums text-slate-800">{formatNumber(maxDaily)}</strong></span>
      </div>
      <div className={styles.chartPlot}>
        <div className="mb-2 text-xs font-medium text-blue-800">
          <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 rounded-full bg-blue-700" />Lượt xem theo {mode === 'year' ? 'tháng' : 'ngày'}</span>
        </div>
        <div className={cn('flex gap-2 sm:gap-4', compact ? styles.compactPlot : 'h-[220px] sm:h-[260px]')}>
          <div className="flex w-8 shrink-0 flex-col justify-between pb-2 pt-1 text-right text-[10px] tabular-nums text-slate-500 sm:w-10">
            {[4, 3, 2, 1, 0].map((tick) => <span key={tick}>{formatNumber(tick * step)}</span>)}
          </div>
          <div className="relative min-w-0 flex-1">
            <svg
              className="h-full w-full overflow-visible focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              viewBox="0 0 1000 240"
              preserveAspectRatio="none"
              role="img"
              tabIndex={0}
              aria-label={`Lượt xem trang theo ${mode === 'year' ? 'tháng' : 'ngày'} từ ${points[0]?.label} đến ${points.at(-1)?.label}. Dùng phím mũi tên để xem từng mốc.`}
              onPointerMove={(event) => selectAt(event.clientX, event.currentTarget.getBoundingClientRect())}
              onPointerDown={(event) => selectAt(event.clientX, event.currentTarget.getBoundingClientRect())}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                const nextIndex = selectedIndex + (event.key === 'ArrowRight' ? 1 : -1);
                setActiveKey(points[Math.max(0, Math.min(points.length - 1, nextIndex))].key);
              }}
            >
              <defs>
                <linearGradient id="trafficAreaFill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="#73bce7" stopOpacity="0.38" />
                  <stop offset="100%" stopColor="#d9effc" stopOpacity="0.08" />
                </linearGradient>
              </defs>
              {[0, 1, 2, 3, 4].map((index) => (
                <line key={index} x1="0" x2="1000" y1={30 + index * 47.5} y2={30 + index * 47.5} stroke="#dfebf4" vectorEffect="non-scaling-stroke" />
              ))}
              <path data-traffic-area="true" d={areaPath} fill="url(#trafficAreaFill)" />
              <line x1={selectedCoordinate.x} x2={selectedCoordinate.x} y1="30" y2="220" stroke="#8db9d8" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
              <path data-traffic-trend="true" d={linePath} fill="none" stroke="#1469a5" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              {points.map((point, index) => {
                const { x } = coordinates[index];
                const left = index === 0 ? 0 : (coordinates[index - 1].x + x) / 2;
                const right = index === points.length - 1 ? 1000 : (x + coordinates[index + 1].x) / 2;
                const description = `${point.label}: ${formatNumber(point.view_count)} lượt xem trang`;
                return (
                  <g key={point.key} role="img" aria-label={description}>
                    <rect x={left} y="30" width={right - left} height="190" fill="transparent" />
                    <title>{description}</title>
                  </g>
                );
              })}
            </svg>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-3 w-3 rounded-full border-[3px] border-[#1469a5] bg-white shadow-[0_0_0_4px_rgba(20,105,165,0.12)]"
              style={{ left: `${selectedCoordinate.x / 10}%`, top: `${(selectedCoordinate.y / 240) * 100}%`, transform: 'translate(-50%, -50%)' }}
            />
          </div>
        </div>
        <div className="ml-10 flex justify-between gap-1 text-[10px] text-slate-500 sm:ml-14 sm:text-xs">
          {labels.map((index) => <span key={points[index].key} className="truncate">{points[index].label}</span>)}
        </div>
      </div>
    </div>
  );
}

function TrafficTable({ points, mode }: { points: TrafficPoint[]; mode: AnalyticsMode }) {
  const total = points.reduce((sum, point) => sum + point.view_count, 0);
  const peak = Math.max(0, ...points.map((point) => point.view_count));
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200" data-dashboard-table="true">
      <div className="max-h-[350px] overflow-y-auto overscroll-contain" role="region" aria-label="Bảng lượt xem trang" tabIndex={0}>
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">{formatNumber(total)} lượt xem trang trong kỳ</caption>
          <thead className="sticky top-0 z-10 bg-slate-50 text-slate-600 shadow-[0_1px_0_#e2e8f0]">
            <tr>
              <th scope="col" className="w-24 px-4 py-3 text-xs font-semibold sm:px-5">{mode === 'year' ? 'Tháng' : 'Ngày'}</th>
              <th scope="col" className="hidden w-1/2 px-4 py-3 text-xs font-semibold sm:table-cell">So với cao nhất</th>
              <th scope="col" className="w-28 px-4 py-3 text-right text-xs font-semibold sm:w-32 sm:px-5">Lượt xem</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {points.map((point) => (
              <tr key={point.key} className={cn('transition-colors hover:bg-blue-50/50', point.view_count === 0 && 'bg-slate-50/40')}>
                <th scope="row" className={cn('px-4 py-2.5 font-medium tabular-nums sm:px-5', point.view_count === 0 ? 'text-slate-500' : 'text-slate-800')}>{point.label}</th>
                <td className="hidden px-4 py-2.5 sm:table-cell">
                  <div aria-hidden="true" className="h-2 max-w-sm overflow-hidden rounded-full bg-slate-100">
                    {point.view_count > 0 ? <span className="block h-full rounded-full bg-blue-600" style={{ width: `${Math.max(2, (point.view_count / peak) * 100)}%` }} /> : null}
                  </div>
                </td>
                <td className={cn('px-4 py-2.5 text-right font-semibold tabular-nums sm:px-5', point.view_count === 0 ? 'text-slate-400' : 'text-slate-900')}>{formatNumber(point.view_count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function smoothTrendPath(coordinates: Array<{ x: number; y: number }>) {
  if (coordinates.length < 2) return `M ${coordinates[0]?.x ?? 0} ${coordinates[0]?.y ?? 220}`;

  const slopes = coordinates.slice(1).map((point, index) => (
    (point.y - coordinates[index].y) / (point.x - coordinates[index].x)
  ));
  const tangents = coordinates.map((_, index) => {
    if (index === 0) return slopes[0];
    if (index === coordinates.length - 1) return slopes[index - 1];
    const previous = slopes[index - 1];
    const next = slopes[index];
    return previous * next <= 0 ? 0 : (previous + next) / 2;
  });

  slopes.forEach((slope, index) => {
    if (slope === 0) {
      tangents[index] = 0;
      tangents[index + 1] = 0;
      return;
    }
    const left = tangents[index] / slope;
    const right = tangents[index + 1] / slope;
    const length = Math.hypot(left, right);
    if (length > 3) {
      tangents[index] = (3 * left * slope) / length;
      tangents[index + 1] = (3 * right * slope) / length;
    }
  });

  return coordinates.slice(1).reduce((path, point, index) => {
    const previous = coordinates[index];
    const third = (point.x - previous.x) / 3;
    return `${path} C ${previous.x + third} ${previous.y + tangents[index] * third}, ${point.x - third} ${point.y - tangents[index + 1] * third}, ${point.x} ${point.y}`;
  }, `M ${coordinates[0].x} ${coordinates[0].y}`);
}

function TopProductsPanel({ analytics, loading, hasError, compact=false }: { analytics: AnalyticsResponse | null; loading: boolean; hasError: boolean; compact?: boolean }) {
  const products = (analytics?.top_products ?? []).filter((product) => product.period_view_count > 0).slice(0, compact ? 3 : 6);

  return (
    <section className={compact?styles.topProductsCompact:"overflow-hidden rounded-lg border border-slate-200 bg-white"} data-dashboard-featured-products="true" aria-busy={loading}>
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight">Sản phẩm được xem nhiều</h2>
          <p className="mt-0.5 text-xs text-slate-600">{analytics?.range.label ?? (loading ? 'Đang tải dữ liệu' : 'Kỳ đang chọn')} · lượt xem sản phẩm</p>
        </div>
        <Link href="/product-groups" className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap text-xs font-semibold text-blue-700 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">Danh sách</Link>
      </div>
      <div className="relative px-4 sm:px-5">
        {loading && !analytics ? (
          <div className="space-y-3 py-4">{Array.from({ length: 3 }, (_, index) => <div key={index} className="h-11 animate-pulse rounded bg-slate-100" />)}</div>
        ) : hasError ? (
          <DataUnavailable />
        ) : products.length ? (
          <ol className="divide-y divide-slate-100">
            {products.map((product, index) => (
              <li key={product.id} className={index > 2 ? 'hidden xl:block' : undefined}>
                <Link href={`/product-groups/${encodeURIComponent(product.id)}`} className="group flex min-h-[58px] items-center gap-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
                  <span className="w-6 shrink-0 text-center text-xs font-semibold tabular-nums text-slate-500">{String(index + 1).padStart(2, '0')}</span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-sm font-semibold leading-5 text-slate-800 group-hover:text-blue-800">{product.name}</span>
                    {product.brand_name ? <span className="mt-0.5 block truncate text-xs text-slate-500">{product.brand_name}</span> : null}
                  </span>
                  <strong className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{formatNumber(product.period_view_count)} <span className="font-normal text-slate-500">lượt</span></strong>
                  <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-blue-700" />
                </Link>
              </li>
            ))}
          </ol>
        ) : (
          <div className="flex min-h-[170px] flex-col items-center justify-center px-5 text-center">
            <p className="text-sm font-semibold text-slate-700">Chưa có lượt xem sản phẩm trong kỳ</p>
            <p className="mt-1 text-xs leading-5 text-slate-600">Chọn khoảng thời gian khác để xem danh sách.</p>
          </div>
        )}
        <div aria-hidden="true" className={cn('pointer-events-none absolute inset-0 rounded-b-lg bg-white transition-opacity duration-200 ease-out motion-reduce:transition-none', loading && analytics ? 'opacity-50' : 'opacity-0')} />
      </div>
    </section>
  );
}

function EmptyAnalytics() {
  return (
    <div className="flex min-h-[170px] flex-col items-center justify-center px-6 text-center">
      <BarChart3 className="h-8 w-8 text-slate-300" />
      <p className="mt-3 text-sm font-semibold text-slate-700">Chưa có lượt xem trang trong kỳ</p>
      <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">Thử chọn khoảng thời gian khác hoặc xem lại khi có lượt xem mới.</p>
    </div>
  );
}

function DataUnavailable() {
  return <div className="flex min-h-[170px] items-center justify-center px-6 text-center text-sm text-slate-600">Chưa tải được số liệu. Chọn Làm mới để thử lại.</div>;
}

async function fetchDashboardData(flags:{products:boolean;contacts:boolean;quotes:boolean}):Promise<DashboardData>{
  const results=await Promise.allSettled([
    flags.contacts?fetchTotal(endpoints.songThanh.contacts,{status:'new'}):Promise.resolve(null),
    flags.quotes?fetchTotal(endpoints.songThanh.quotes,{status:'new'}):Promise.resolve(null),
    flags.products?fetchTotal(endpoints.songThanh.productGroups,{status:'active',review_status:'approved',publish_status:'published'}):Promise.resolve(null)
  ]);
  const value=(index:number)=>{const result=results[index];return result.status==='fulfilled'?result.value:null;};
  return{operations:{contacts:value(0),quotes:value(1),publishedProducts:value(2)},newRequestError:results.slice(0,2).some(result=>result.status==='rejected'),hasUnavailableData:results.some(result=>result.status==='rejected')};
}

async function fetchTotal(base: string, params: Record<string, string>) {
  const query = new URLSearchParams({ page: '1', page_size: '1', deleted_scope: 'active', ...params });
  const response = await apiClient.get<unknown>(`${base}?${query.toString()}`);
  const items = extractItems(response);
  return Number(extractPagination(response, items.length).total ?? items.length);
}

function formatNumber(value: number) {
  return value.toLocaleString('vi-VN');
}

function formatTime(value: Date) {
  return new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' }).format(value);
}

function formatVietnamDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(Date.UTC(year, month - 1, day)));
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function vietnamTodayKey() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}
