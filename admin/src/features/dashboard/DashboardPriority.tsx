'use client';
import Link from 'next/link';
import { FollowupQueue } from '../contact/FollowupQueue';
import { Button } from '@/components/ui/Button';
import { ErrorMessagePanel } from '@/components/ui/ErrorMessagePanel';
import { sourceLabels } from '@/features/operations/operations.types';
import { useWorkOverview } from '@/features/operations/useWorkOverview';
import { askNiaForWork, workAction, workHref, workNextStep } from '@/features/operations/workGuidance';
import { useAuthState } from '@/features/auth/useAuthState';
import { formatDate } from '@/lib/formatters';
import { ArrowRight, CheckCircle2, RefreshCw } from '@/components/icons';
import styles from './dashboard.module.css';

const metrics = [
  { view: 'mine', label: 'Việc của tôi' },
  { view: 'available', label: 'Chờ tiếp nhận' },
  { view: 'blocked', label: 'Cần chú ý' },
  { view: 'due', label: 'Trong 24 giờ và quá hạn' },
] as const;
export function DashboardPriority({ refreshKey = 0, requestSummary }: { refreshKey?: number; requestSummary?: string }) {
  const auth = useAuthState();
  const { data, error, loading, reload, allowed } = useWorkOverview(refreshKey);
  if (!allowed) return null;
  const next = data && metrics.find((metric) => data.counts[metric.view] > 0);
  return (
    <section aria-label="Việc cần ưu tiên" aria-busy={loading} className={styles.priority}>
      <header className={styles.attentionHeader}>
        <h2>Việc cần làm</h2>
        {requestSummary && <Link className="text-sm text-primary hover:underline" href="/work?view=available">{requestSummary}</Link>}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Làm mới việc ưu tiên"
          disabled={loading}
          onClick={() => void reload()}
        >
          <RefreshCw size={16} />
        </Button>
      </header>
      {data && (
        <nav aria-label="Danh sách công việc theo trạng thái" className={styles.workSummary}>
          {metrics.map((metric) => (
            <Link
              key={metric.view}
              href={`/work?view=${metric.view}`}
              aria-label={`${metric.label}: ${data.counts[metric.view].toLocaleString('vi-VN')}`}
            >
              <strong
                data-filled={data.counts[metric.view] > 0}
                data-attention={(metric.view === 'blocked' && data.counts.blocked > 0) || undefined}
              >
                {data.counts[metric.view].toLocaleString('vi-VN')}
              </strong>
              <span>{metric.label}</span>
            </Link>
          ))}
        </nav>
      )}
      {auth.permissions.some((p) => p === 'contact.read' || p === 'quote.read') && (
        <FollowupQueue key={String(auth.user?.id) + refreshKey} compact />
      )}
      {loading && !data && (
        <div className={styles.summaryLoading} role="status">
          Đang tải công việc…
        </div>
      )}
      {Boolean(error) && (
        <div className={styles.priorityError}>
          <ErrorMessagePanel error={error} compact revealOnMount={false} />
        </div>
      )}
      <div className={styles.taskList}>
        {data &&
          (data.attention.length ? (
            <ul>
              {data.attention.map((item, index) => (
                <li key={item.source_module + item.source_record_id}>
                  <span className={styles.taskNumber}>{String(index + 1).padStart(2, '0')}</span>
                  <div className={styles.taskDescription}>
                    <span data-urgent={Boolean(item.blocker_reason || item.urgent)}>
                      {item.blocker_reason
                        ? 'Cần chú ý'
                        : item.urgent && item.due_at
                          ? item.due_at < data.as_of
                            ? 'Quá hạn'
                            : 'Sắp đến hạn'
                          : item.owned
                            ? 'Giao cho bạn'
                            : item.available
                              ? 'Chờ tiếp nhận'
                              : 'Công việc'}{' '}
                      · {sourceLabels[item.source_module]}
                    </span>
                    <h3>
                      <Link href={workHref(item)}>{item.title}</Link>
                    </h3>
                    {(item.blocker_reason || !item.is_appointment) && (
                      <p>{item.blocker_reason || workNextStep(item.source_module)}</p>
                    )}
                    {item.due_at && (
                      <time dateTime={item.due_at}>
                        {item.is_appointment ? 'Hẹn khách' : 'Thời hạn'}: {formatDate(item.due_at)}
                      </time>
                    )}
                  </div>
                  <div className={styles.taskAction}>
                    <Link href={workHref(item)}>
                      {item.is_appointment && !item.blocker_reason ? 'Mở lịch hẹn' : workAction(item.source_module, item.blocker_reason)}
                      <ArrowRight size={16} />
                    </Link>
                    {auth.permissions.includes('ai.use') && (
                      <button type="button" onClick={() => askNiaForWork(item)}>
                        Nhờ NIA hỗ trợ
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className={styles.priorityEmpty}>
              <CheckCircle2 size={24} />
              {next ? (
                <Link href={`/work?view=${next.view}`}>
                  {next.label} · {data.counts[next.view]} →
                </Link>
              ) : (
                <p>Bạn không có việc được giao hoặc chờ tiếp nhận.</p>
              )}
            </div>
          ))}
      </div>
      <footer className={styles.taskFooter}>
        <Link href="/work?view=all">
          Xem toàn bộ công việc
          <ArrowRight size={16} />
        </Link>
      </footer>
    </section>
  );
}
