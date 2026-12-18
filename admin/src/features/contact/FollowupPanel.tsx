'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CustomerMail } from './CustomerMail';
import { ReturnPanel, returnLabels, type Ledger } from './ReturnPanel';
import type { Tax } from './SalesSettings';
import { PriceInput } from '@/components/form/PriceInput';
import { MaterialField } from './MaterialField';
import { Clock } from '@/components/icons';
import { apiClient, ApiClientError } from '@/lib/api-client';
import type { RequestWriteGate } from './requestWriteGate';
import { CareStage, stageLabels, stageKey } from './CareStage';
import styles from './followup.module.css';

const label: Record<string, string> = {
  ...stageLabels,
  ...returnLabels,
  price_accept: 'Duyệt giá',
  price_reject: 'Trả lại báo giá',
  consult: 'Lưu nội dung tư vấn',
  rating: 'Khách đã đánh giá',
  share_quote: 'Tạo liên kết báo giá',
  payout: 'Xác nhận đã chi',
  start_aftercare: 'Lưu lịch sau bán',
  finish_aftercare: 'Xác nhận đã xử lý',
  schedule: 'Đặt lịch chăm sóc',
  reschedule: 'Lưu lịch mới',
  complete_schedule: 'Ghi nhận kết quả hẹn',
  cancel_schedule: 'Xác nhận hủy lịch',
  quote: 'Lưu phiên bản báo giá',
  order: 'Ghi nhận khách đặt hàng',
  submit: 'Nộp minh chứng',
  revise: 'Yêu cầu bổ sung',
  approve: 'Xác nhận hoa hồng',
  invite: 'Tạo liên kết đánh giá',
  close_callback: 'Hoàn tất gọi lại',
};
const commands: Record<string, string[]> = {
  open: ['consult', 'quote', 'schedule', 'lost'],
  consulting: ['resolved', 'quote', 'schedule', 'lost'],
  quoted: ['price_accept', 'price_reject', 'share_quote', 'order', 'quote', 'schedule', 'lost'],
  ordered: ['submit', 'lost'],
  review: ['approve', 'revise'],
  won: ['payout', 'invite', 'start_aftercare'],
  aftercare: ['payout', 'invite'],
  resolved: ['invite'],
  callback: ['close_callback', 'schedule'],
};
const actions: Record<string, string> = {
  price_accept: 'Duyệt giá',
  price_reject: 'Trả lại giá',
  consult: 'Ghi nhận tư vấn',
  start_aftercare: 'Chăm sóc sau bán',
  finish_aftercare: 'Hoàn tất hỗ trợ',
  schedule: 'Hẹn liên hệ',
  reschedule: 'Đổi lịch',
  complete_schedule: 'Hoàn tất hẹn',
  cancel_schedule: 'Hủy lịch',
  quote: 'Lập báo giá',
  order: 'Chốt đơn',
  lost: 'Không chốt',
  resolved: 'Kết thúc tư vấn',
  submit: 'Gửi chứng từ',
  approve: 'Duyệt đơn',
  revise: 'Trả lại',
  invite: 'Mời đánh giá',
  share_quote: 'Gửi báo giá',
  payout: 'Ghi phiếu chi',
  close_callback: 'Ghi kết quả',
};
const appointmentActions = ['complete_schedule', 'reschedule', 'cancel_schedule'];
const localTime = (stamp: string) => {
  const time = new Date(stamp);
  return new Date(time.getTime() - time.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
type Line = {
  tax_id?: number;
  rate?: number;
  group?: string;
  name: string;
  quantity: number;
  price: number;
  variant_id?: string;
  reference?: number | null;
  origin?: 'request' | 'catalog' | 'manual';
  reason?: string;
};
type Entry = {
  id: string;
  actor: string;
  action: string;
  created_at: string;
  details: {
    return_id?: number;
    kind?: string;
    receipt?: string;
    proof?: boolean;
    note?: string;
    previous?: string;
    appointment?: string;
    lines?: Line[];
    total?: number;
    replacement?: string;
    difference?: number;
    order_ref?: string;
    commission?: number;
  };
};
type State = {
  ledger?: Ledger;
  actor_id: string;
  price_review?: boolean;
  taxes: Tax[];
  policyReady: boolean;
  tax_amount?: string;
  payout_after?: string;
  paid_amount?: string;
  net_commission?: string;
  response?: string;
  response_note?: string;
  share_until?: string;
  expires_at?: string;
  publicSite?: string | null;
  paid_at?: string;
  receipt?: string;
  beneficiary_name?: string;
  quote_number?: string;
  latest_lines?: Line[];
  can_submit: boolean;
  rate_bp?: number;
  service_kind?: string;
  serviced_at?: string;
  stage: string;
  version: number;
  manager: boolean;
  customerMail: boolean;
  assigned: boolean;
  entries: Entry[];
  amount?: string;
  order_ref?: string;
  appointment?: string;
  next_step?: string;
  commission?: string;
  score?: number;
  feedback?: string;
  callback?: boolean;
};
const money = (amount: number | string) => Number(amount).toLocaleString('vi-VN') + ' đ';
const date = (value: string) =>
  new Date(value).toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' });
function difference(line: Line) {
  if (!line.reference || !line.price || line.price === line.reference) return '';
  const delta = line.price - line.reference;
  return (delta > 0 ? '+' : '−') + money(Math.abs(delta)) + ' / đơn vị';
}
const emptyLine = (): Line => ({ name: '', quantity: 1, price: 0 });
export function FollowupPanel({
  source,
  id,
  archived,
  closed,
  version,
  assignee,
  defaults = [],
  writeGate,
  refresh,
  onStage,
}: {
  onStage: (stage: string) => void;
  writeGate: RequestWriteGate;
  refresh: () => Promise<void>;
  source: string;
  id: string;
  archived: boolean;
  closed: boolean;
  version: unknown;
  assignee: string;
  defaults?: Line[];
}) {
  const path = '/song-thanh/followup/' + source + '/' + id;
  const [data, setData] = useState<State | null>(null);
  const [action, setAction] = useState(''),
    [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [hidden, setHidden] = useState(false);
  const [proof, setProof] = useState('');
  const [quantities, setQuantities] = useState<number[]>([]);
  const panelRef = useRef<HTMLElement>(null);
  const activeForm = useRef<HTMLFormElement>(null);
  const appointmentInput = useRef<HTMLInputElement>(null);
  const dirty = useRef(false);
  function suggestTime(tomorrow: boolean) {
    if (!appointmentInput.current) return;
    const time = new Date();
    if (tomorrow) {
      time.setDate(time.getDate() + 1);
      time.setHours(9, 0, 0, 0);
    } else time.setMinutes(time.getMinutes() + 60);
    appointmentInput.current.value = localTime(time.toISOString());
    dirty.current = true;
  }
  const [stale, setStale] = useState(false);
  const [retry, setRetry] = useState(0);
  const [rate, setRate] = useState('');
  const [notice, setNotice] = useState(''),
    [url, setUrl] = useState(''),
    [image, setImage] = useState('');
  const refreshParent = useRef(refresh);
  useEffect(() => {
    refreshParent.current = refresh;
  }, [refresh]);
  const load = useCallback(async () => apiClient.get<State>(path), [path]);
  useEffect(() => {
    let active = true;
    dirty.current = false;
    setHidden(false);
    setStale(false);
    setQuantities([]);
    setData(null);
    setUrl('');
    setImage('');
    setAction('');
    setError('');
    setRate('');
    load()
      .then((result) => {
        if (active) setData(result);
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof ApiClientError && [403, 404].includes(e.status)) setHidden(true);
        else setError('Không tải được thông tin chăm sóc.');
      });
    return () => {
      active = false;
    };
  }, [load, version, retry]);
  useEffect(() => {
    if (data) onStage(data.version ? data.stage : '');
  }, [data, onStage]);
  const submission = data?.stage === 'review' ? data.entries.find((e) => e.action === 'submit') : undefined;
  useEffect(() => {
    let active = true;
    setProof('');
    if (submission)
      apiClient
        .get<{ image: string }>(path + '/proof/' + submission.id)
        .then((r) => {
          if (active) setProof(r.image);
        })
        .catch(() => {
          if (active) setError('Không tải được chứng từ. Hãy tải lại hồ sơ.');
        });
    return () => {
      active = false;
    };
  }, [submission, path]);
  useEffect(() => {
    if (!data || busy || archived) return;
    let active = true;
    const check = async () => {
      try {
        const next = await load();
        if (!active || stale || next.version === data.version) return;
        if (dirty.current) return setStale(true);
        setData(next);
        setAction('');
        setUrl('');
        setNotice(next.response && !data.response ? 'Đã nhận phản hồi mới của khách.' : '');
        await refreshParent.current();
      } catch (e) {
        if (active && e instanceof ApiClientError && [403, 404].includes(e.status)) {
          setHidden(true);
          setData(null);
          setUrl('');
          setImage('');
          await refreshParent.current();
        }
      }
    };
    const timer = window.setInterval(() => {
      if (!document.hidden) void check();
    }, 20000);
    window.addEventListener('focus', check);
    window.addEventListener('operations-inbox-changed', check);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('operations-inbox-changed', check);
    };
  }, [action, archived, busy, data, load, stale]);
  useEffect(() => {
    if (!action) return;
    const form = activeForm.current;
    if (
      form &&
      (form.getBoundingClientRect().top < 88 || form.getBoundingClientRect().bottom > window.innerHeight - 20)
    ) {
      form.scrollIntoView({ block: 'start' });
    }
  }, [action]);
  if (hidden || (closed && !data?.version)) return null;
  const latest = data?.latest_lines ?? [];
  const openReturn = data?.ledger?.cases.some((c) => !['closed', 'rejected'].includes(c.status));
  const waiting = data?.payout_after && Date.parse(data.payout_after) > Date.now();
  const payable = data?.net_commission ?? data?.commission;
  const taxOptions = (l: Line) => {
    const fixed = data?.taxes.find((t) => l.group && t.groups.includes(l.group));
    return fixed ? [fixed] : (data?.taxes.filter((t) => !t.groups.length) ?? []);
  };
  const options = (commands[data?.stage ?? ''] ?? []).filter(
    (a) =>
      (!a.startsWith('price_') || !!(data?.price_review && data.manager)) &&
      (!data?.price_review || !['order', 'share_quote'].includes(a)) &&
      (a !== 'consult' || (source === 'contact' && !data?.appointment)) &&
      !(a === 'quote' && source === 'contact' && data?.stage === 'open') &&
      (!['lost', 'resolved'].includes(a) || !data?.appointment) &&
      (a !== 'close_callback' || !data?.service_kind) &&
      (a !== 'schedule' || !data?.appointment) &&
      (a !== 'order' || data?.assigned) &&
      (a !== 'share_quote' || (!data?.response && data?.assigned)) &&
      (a !== 'order' || !data?.response || data.response === 'accept') &&
      (a !== 'payout' ||
        (data?.manager &&
          !data.can_submit &&
          !openReturn &&
          !waiting &&
          !data.paid_at &&
          Number(payable) > 0)) &&
      (a !== 'submit' || data?.can_submit) &&
      (!['approve', 'revise'].includes(a) || (data?.manager && !data.can_submit)) &&
      !(a === 'invite' && data?.score),
  );
  const current = stageKey(
    data?.stage === 'open' && data.appointment ? 'scheduled' : (data?.stage ?? ''),
    data?.response,
    data?.paid_at,
  );
  const choice =
    options.includes(action) ||
    (data?.appointment && (appointmentActions.includes(action) || action === 'finish_aftercare'))
      ? action
      : data?.price_review ||
          openReturn ||
          data?.stage === 'open' ||
          data?.stage === 'consulting' ||
          data?.service_kind ||
          options[0] === 'start_aftercare' ||
          options[0] === 'lost' ||
          options[0] === 'quote'
        ? undefined
        : options[0];
  const sharing = choice === 'share_quote' || choice === 'invite';
  const linkExpiry = choice === 'invite' ? data?.expires_at : data?.share_until;
  const activeLink = sharing && linkExpiry && +new Date(linkExpiry) > Date.now();
  const localOnly = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(url);
  const consultationOnly = data?.stage === 'resolved' || (data?.stage === 'callback' && !data.order_ref);
  const resolution = consultationOnly ? data?.entries.find((e) => e.action === 'resolved') : undefined;
  const sale =
    !consultationOnly && (!!data?.order_ref || source === 'quote' || !!latest.length || choice === 'quote');
  const steps = sale
    ? ['Tiếp nhận', 'Báo giá', 'Chốt đơn', 'Minh chứng', 'Đối soát', 'Sau bán']
    : ['Tiếp nhận', 'Tư vấn', 'Xác nhận', 'Đánh giá'];
  const stage = data?.stage ?? 'open';
  const step =
    stage === 'lost'
      ? -1
      : sale
        ? ['aftercare', 'callback', 'won'].includes(stage)
          ? 5
          : stage === 'review'
            ? 4
            : stage === 'ordered'
              ? 3
              : choice === 'order'
                ? 2
                : stage === 'quoted' || choice === 'quote'
                  ? 1
                  : 0
        : ['resolved', 'callback'].includes(stage)
          ? 3
          : choice === 'resolved'
            ? 2
            : stage === 'consulting' || choice === 'consult' || data?.appointment
              ? 1
              : 0;
  const latestEntry = data?.entries[0];
  const orderEntry = data?.entries.find((entry) => entry.action === 'order');
  const approval = data?.entries.find((entry) => entry.action === 'approve');
  const requiresImage =
    choice === 'submit' ||
    choice === 'resolved' ||
    (choice === 'lost' && data?.response !== 'decline') ||
    (choice === 'finish_aftercare' && ['Bảo hành', 'Đổi trả'].includes(data?.service_kind ?? ''));
  function selectAction(key: string) {
    if (key === choice) return;
    if (dirty.current && !window.confirm('Bỏ nội dung đang nhập để chuyển thao tác?')) return;
    dirty.current = false;
    setAction(key);
    setNotice('');
    setError('');
    setUrl('');
    setQuantities([]);
    if (key === 'quote')
      setLines(
        (latest.length ? latest : defaults.length ? defaults : [emptyLine()]).map((l) => ({
          ...l,
          tax_id: data?.taxes.find((t) => l.group && t.groups.includes(l.group))?.id ?? l.tax_id,
        })),
      );
  }
  function changeLine(index: number, patch: Partial<Line>) {
    setLines((list) => list.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || busy || stale || !choice) return;
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { version: data.version, action: choice };
    for (const key of ['reference', 'note', 'kind']) if (form.has(key)) body[key] = form.get(key);
    if (['start_aftercare', 'schedule', 'reschedule'].includes(choice)) {
      const appointment = new Date(String(form.get('appointment')));
      if (!Number.isFinite(appointment.getTime())) return setError('Ngày giờ hẹn chưa hợp lệ.');
      body.appointment = appointment.toISOString();
    }
    if (choice === 'quote') body.lines = lines;
    if (choice === 'order') body.quantities = latest.map((_, i) => Number(form.get('qty' + i)));
    if (choice === 'approve') body.confirmed = form.has('checked');
    if (choice === 'approve' && !data.ledger) body.rate_bp = Math.round(Number(form.get('rate')) * 100);
    if (!writeGate.begin()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      form.set('version', String(data.version));
      form.set('action', choice);
      if (choice === 'order' && data.response !== 'accept') {
        latest.forEach((_, i) => form.delete('qty' + i));
        form.set('quantities', JSON.stringify(body.quantities));
      }
      type Result = { token?: string; site?: string | null };
      const submit = async () => {
        try {
          return await apiClient.post<Result>(path, body);
        } catch (e) {
          if (!(e instanceof ApiClientError) || e.code !== 'LEGACY_LINK') throw e;
          if (!window.confirm(e.serverMessage + ' Tiếp tục?')) return null;
          return apiClient.post<Result>(path, { ...body, replaceLink: true });
        }
      };
      const result =
        choice === 'submit' ||
        (['order', 'lost', 'resolved', 'finish_aftercare'].includes(choice) &&
          Boolean((form.get('proof') as File)?.size))
          ? await apiClient.postForm<Result>(path, form)
          : await submit();
      if (!result) return;
      dirty.current = false;
      if (result.token)
        setUrl(
          (result.site || process.env.NEXT_PUBLIC_PUBLIC_SITE_URL || 'http://localhost:3000').replace(
            /\/$/,
            '',
          ) +
            (choice === 'share_quote' ? '/bg#' : '/dg#') +
            result.token,
        );
      if (!result.token) {
        setUrl('');
        await refresh();
      }
      setData(await load());
      if (panelRef.current && panelRef.current.getBoundingClientRect().top < 80) {
        panelRef.current.scrollIntoView({ block: 'start' });
      }
      setNotice(
        result.token
          ? ''
          : choice === 'resolved'
            ? 'Đã lưu minh chứng tư vấn. Không tính doanh số.'
            : choice === 'consult'
              ? 'Đã ghi nhận nội dung tư vấn.'
              : choice === 'quote'
                ? 'Đã lưu báo giá.'
                : choice === 'submit'
                  ? 'Đã chuyển minh chứng cho quản lý.'
                  : choice === 'approve'
                    ? 'Đã ghi nhận doanh số và hoa hồng.'
                    : choice === 'order'
                      ? 'Đã chốt đơn. Chờ chứng từ giao hàng và thu tiền.'
                      : choice === 'start_aftercare'
                        ? 'Đã lên lịch chăm sóc sau bán.'
                        : choice === 'finish_aftercare'
                          ? 'Đã hoàn tất hỗ trợ sau bán.'
                          : 'Đã lưu thay đổi.',
      );
      setQuantities([]);
      setRate('');
      setAction(result.token ? choice : '');
    } catch (e) {
      setError(e instanceof ApiClientError ? e.serverMessage : 'Không thể lưu thao tác.');
      if (e instanceof ApiClientError && [403, 404, 409].includes(e.status)) {
        await refresh();
        setData(await load().catch(() => null));
        setAction('');
        setLines([emptyLine()]);
      }
    } finally {
      setBusy(false);
      writeGate.end();
    }
  }
  async function openProof(entry: string) {
    try {
      setImage((await apiClient.get<{ image: string }>(path + '/proof/' + entry)).image);
    } catch {
      setError('Không thể mở ảnh minh chứng.');
    }
  }
  return (
    <section ref={panelRef} data-step={current} className={styles.panel} aria-label="Theo dõi chăm sóc">
      <div className={styles.head}>
        <div>
          <h2>Theo dõi chăm sóc</h2>
          <small>{assignee ? 'Phụ trách · ' + assignee : 'Chưa phân công'}</small>
        </div>
        {data ? <CareStage stage={current} /> : <span>Đang tải…</span>}
      </div>
      <div className={styles.body}>
        {stale && (
          <div role="alert" className={styles.guide}>
            Có thay đổi mới. Tải lại sẽ bỏ bản nháp.{' '}
            <button
              type="button"
              onClick={async () => {
                await refresh();
                setRetry((n) => n + 1);
              }}
            >
              Tải lại hồ sơ
            </button>
          </div>
        )}
        {data && (
          <>
            {step >= 0 && !(resolution && !resolution.details.proof) && (
              <ol className={styles.steps}>
                {steps.map((title, i) => (
                  <li key={title} aria-current={step === i ? 'step' : undefined} data-complete={i < step}>
                    <span>{i < step ? '✓' : i + 1}</span>
                    {title}
                  </li>
                ))}
              </ol>
            )}
            {resolution && (
              <div className={styles.contactNote}>
                <p>{resolution.details.note}</p>
                {resolution.details.proof ? (
                  <button
                    type="button"
                    className={styles.viewReceipt}
                    onClick={() => openProof(resolution.id)}
                  >
                    Xem ảnh tư vấn
                  </button>
                ) : (
                  <small className={styles.error}>Phiếu cũ chưa có ảnh xác nhận tư vấn</small>
                )}
              </div>
            )}
            {data.stage === 'consulting' && latestEntry?.details.note && (
              <p className={styles.contactNote}>{latestEntry.details.note}</p>
            )}
            {data.stage === 'quoted' && !data.assigned && (
              <a href="#assign-request">Chọn người phụ trách →</a>
            )}
            {data.stage === 'ordered' && !data.can_submit && (
              <strong>Chờ chứng từ từ {data.beneficiary_name}</strong>
            )}
            {data.stage === 'quoted' && data.response_note && (
              <p className={styles.guide}>Khách nhắn · {data.response_note}</p>
            )}
            {data.appointment && (
              <section
                className={styles.appointment}
                aria-label="Lịch hẹn hiện tại"
                data-late={Date.parse(data.appointment) < Date.now()}
              >
                <div>
                  <Clock className="h-5 w-5" aria-hidden />
                  <time dateTime={data.appointment}>{date(data.appointment)}</time>
                  {Date.parse(data.appointment) < Date.now() && <CareStage stage="due" />}
                </div>
                <p>
                  {data.service_kind && <strong>{data.service_kind} · </strong>}
                  {data.next_step}
                </p>
                {!archived && (
                  <div className={styles.actions}>
                    {(data.service_kind ? ['finish_aftercare', 'reschedule'] : appointmentActions).map(
                      (key) => (
                        <button
                          key={key}
                          type="button"
                          disabled={writeGate.busy}
                          aria-pressed={choice === key}
                          data-action={key}
                          onClick={() => selectAction(key)}
                        >
                          {actions[key]}
                        </button>
                      ),
                    )}
                  </div>
                )}
              </section>
            )}
            {data.stage === 'won' && data.serviced_at && (
              <p className={styles.success}>Đã hỗ trợ sau bán · {date(data.serviced_at)}</p>
            )}
            {(!data.policyReady || !data.taxes.length) &&
              !data.order_ref &&
              ['open', 'consulting', 'quoted'].includes(data.stage) && (
                <div className={styles.guide}>
                  {data.manager ? (
                    <a href="/admin/work?performance=month">Thiết lập thuế và hoa hồng trước khi báo giá →</a>
                  ) : (
                    'Chờ Super Admin thiết lập thuế và hoa hồng.'
                  )}
                </div>
              )}
            {data.price_review && (
              <strong className={styles.guide}>Chờ Super Admin duyệt giá trước khi gửi khách</strong>
            )}

            {latest.length > 0 && (
              <details>
                <summary>
                  Báo giá BG-{data.quote_number} · {latest.length} dòng ·{' '}
                  {money(latest.reduce((n, l) => n + l.quantity * l.price, 0))}
                </summary>
                {latest.map((l, i) => (
                  <p key={i}>
                    {l.name} · {l.quantity} × {money(l.price)}
                    {l.rate != null && ' · GTGT ' + l.rate + '%'}
                  </p>
                ))}
              </details>
            )}
            {(orderEntry?.details.lines ?? latest)
              .filter((l) => l.quantity > 0 && l.reason)
              .map((line, i) => (
                <div className={styles.priceComparison} key={i}>
                  <b>{line.name}</b>
                  <span>
                    {line.origin === 'request' ? 'Lúc gửi yêu cầu' : 'Tham khảo'} {money(line.reference!)} →
                    Báo giá {money(line.price)}
                  </span>
                  <strong>{difference(line)}</strong>
                  <p>{line.reason}</p>
                </div>
              ))}
            <dl>
              {data.order_ref && (
                <div>
                  <dt>
                    Đơn {data.order_ref} · {data.beneficiary_name}
                  </dt>
                  <dd>{money(Number(data.amount) + Number(data.tax_amount ?? 0))}</dd>
                  <small>
                    {data.tax_amount != null
                      ? money(data.amount!) + ' tiền hàng + ' + money(data.tax_amount) + ' GTGT'
                      : 'Đơn cũ · chưa tách thuế'}
                  </small>
                  {orderEntry?.details.kind && (
                    <small>
                      Xác nhận qua {orderEntry.details.kind} · {date(orderEntry.created_at)}
                    </small>
                  )}
                  {orderEntry?.details.proof && (
                    <button
                      className={styles.viewReceipt}
                      type="button"
                      onClick={() => openProof(orderEntry.id)}
                    >
                      Xem ảnh đặt hàng
                    </button>
                  )}
                </div>
              )}
              {data.commission != null && (
                <div>
                  <dt>Hoa hồng hiện tại · {(data.ledger?.current_bp ?? data.rate_bp ?? 0) / 100}%</dt>
                  <dd>{money(payable!)}</dd>
                  {data.net_commission != null && (
                    <small>
                      Ban đầu {money(data.commission)} · {(data.rate_bp ?? 0) / 100}%
                    </small>
                  )}
                  {!data.paid_at && waiting && <small>Được chi từ {date(data.payout_after!)}</small>}
                  {!data.paid_at && openReturn && <small>Tạm giữ khi đang đổi trả</small>}
                  {approval && (
                    <small className="block">
                      Duyệt bởi {approval.actor} · {date(approval.created_at)}
                    </small>
                  )}
                  {data.paid_at ? (
                    <small>
                      Đã chi {money(data.paid_amount ?? data.commission)} · Phiếu {data.receipt} ·{' '}
                      {date(data.paid_at)}
                    </small>
                  ) : Number(data.commission) > 0 ? (
                    <CareStage stage="pending" />
                  ) : null}
                </div>
              )}
              {data.score != null && (
                <div>
                  <dt>Đánh giá của khách</dt>
                  <dd>
                    {data.score}/5 · {data.feedback}
                  </dd>
                </div>
              )}
            </dl>
            {data.ledger && data.commission != null && (data.ledger.cases.length > 0 || !data.manager) && (
              <ReturnPanel
                customerMail={data.customerMail}
                key={data.version}
                path={path}
                version={data.version}
                book={data.ledger}
                actor={data.actor_id}
                manager={data.manager && !data.can_submit}
                proofs={data.entries}
                openProof={openProof}
                paid={data.paid_at}
                disabled={archived || stale || busy || writeGate.busy}
                refresh={async () => {
                  setAction('');
                  setData(await load());
                  await refresh();
                }}
              />
            )}
            {data.entries[0]?.action === 'revise' && (
              <p className={styles.error}>Cần bổ sung · {data.entries[0].details.note}</p>
            )}
            {submission && (
              <div className={styles.proof}>
                <strong>Minh chứng · {submission.actor}</strong>
                <p>{submission.details.note}</p>
                {proof ? (
                  <a href={proof} download="minh-chung.jpg" title="Tải ảnh minh chứng">
                    <img src={proof} alt="Minh chứng giao hàng và thu tiền" />
                  </a>
                ) : (
                  <span>Đang tải ảnh…</span>
                )}
              </div>
            )}
            {!archived && action && choice === action && options.includes(action) && options.length > 1 ? (
              <div className={styles.actionHeading}>
                <strong>{actions[action]}</strong>
                <button type="button" disabled={busy} onClick={() => selectAction('')}>
                  Đổi thao tác
                </button>
              </div>
            ) : (
              !archived &&
              (options.length > 1 || (options.length === 1 && (!choice || !options.includes(choice)))) && (
                <div className={styles.actions} role="group" aria-label="Thao tác">
                  {options.map((key) => (
                    <button
                      key={key}
                      type="button"
                      disabled={writeGate.busy}
                      data-action={key}
                      data-main={!choice && key === options[0] && key !== 'lost'}
                      aria-pressed={choice === key}
                      onClick={() => selectAction(key)}
                    >
                      {key === 'quote' && latest.length ? 'Sửa báo giá' : actions[key]}
                    </button>
                  ))}
                </div>
              )
            )}
            {!archived && choice && !(url && (choice === 'share_quote' || choice === 'invite')) && (
              <form
                ref={activeForm}
                className="scroll-mt-24"
                key={data.version + '-' + choice}
                onChange={() => {
                  dirty.current = true;
                }}
                onSubmit={save}
                data-action={choice}
              >
                {choice === 'consult' && (
                  <label>
                    Kênh đã liên hệ
                    <select name="kind" required>
                      <option>Điện thoại</option>
                      <option>Zalo</option>
                      <option>Email</option>
                      <option>Trực tiếp</option>
                    </select>
                  </label>
                )}
                {choice === 'start_aftercare' && (
                  <label>
                    Loại hỗ trợ
                    <select name="kind">
                      {['Hỏi thăm sau giao', 'Hỗ trợ kỹ thuật', 'Bảo hành'].map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                )}
                {choice === 'payout' && (
                  <>
                    <p>
                      Chỉ ghi nhận khoản đã thanh toán cho {data.beneficiary_name}. Hệ thống không chuyển
                      tiền.
                    </p>
                    <label>
                      Mã phiếu chi
                      <input name="reference" maxLength={100} required />
                    </label>
                    <label className={styles.check}>
                      <input type="checkbox" required />
                      Đã chi {money(payable!)} cho người phụ trách
                    </label>
                  </>
                )}
                {['start_aftercare', 'schedule', 'reschedule'].includes(choice) && (
                  <div>
                    <label>
                      Ngày giờ hẹn
                      <input
                        ref={appointmentInput}
                        required
                        name="appointment"
                        type="datetime-local"
                        min={localTime(new Date().toISOString())}
                        defaultValue={data.appointment ? localTime(data.appointment) : undefined}
                      />
                    </label>
                    <div className="flex flex-wrap gap-4 text-sm font-medium text-primary">
                      <button
                        type="button"
                        className="min-h-10 hover:underline"
                        onClick={() => suggestTime(false)}
                      >
                        Sau 1 giờ
                      </button>
                      <button
                        type="button"
                        className="min-h-10 hover:underline"
                        onClick={() => suggestTime(true)}
                      >
                        9 giờ sáng mai
                      </button>
                    </div>
                  </div>
                )}
                {[
                  'start_aftercare',
                  'finish_aftercare',
                  'schedule',
                  ...appointmentActions,
                  'consult',
                  'submit',
                  'revise',
                  'price_reject',
                  'lost',
                  'resolved',
                  'close_callback',
                ].includes(choice) && (
                  <label>
                    {['start_aftercare', 'schedule', 'reschedule'].includes(choice)
                      ? 'Việc cần làm'
                      : choice === 'consult'
                        ? 'Nhu cầu đã xác nhận với khách'
                        : choice === 'finish_aftercare'
                          ? 'Kết quả hỗ trợ'
                          : choice === 'cancel_schedule'
                            ? 'Lý do hủy hẹn'
                            : choice === 'complete_schedule'
                              ? 'Kết quả cuộc hẹn'
                              : choice === 'lost'
                                ? 'Lý do không chốt'
                                : choice === 'revise'
                                  ? 'Nội dung cần bổ sung'
                                  : 'Nội dung xác nhận'}
                    <textarea
                      required
                      maxLength={1000}
                      name="note"
                      defaultValue={choice === 'reschedule' ? data.next_step : undefined}
                      placeholder={
                        choice === 'lost'
                          ? 'Ví dụ: Khách dừng dự án, đã xác nhận qua Zalo.'
                          : choice === 'submit'
                            ? 'Ghi mã chứng từ và khoản tiền đã thu'
                            : undefined
                      }
                    />
                  </label>
                )}
                {choice === 'quote' && (
                  <>
                    {lines.map((l, i) => (
                      <div className={styles.row} key={i}>
                        <MaterialField
                          path={path}
                          value={l.name}
                          selected={Boolean(l.variant_id)}
                          index={i}
                          change={(name, material) => {
                            dirty.current = true;
                            const original = defaults.find(
                              (row) =>
                                row.name.trim().toLowerCase() === name.trim().toLowerCase() &&
                                (!material || !row.variant_id || row.variant_id === material.id),
                            );
                            const reference = original ? original.reference : material?.reference;
                            changeLine(i, {
                              name,
                              group: material?.group,
                              tax_id: data.taxes.find(
                                (t) => material?.group && t.groups.includes(material.group),
                              )?.id,
                              variant_id: original?.variant_id ?? material?.id,
                              origin: original ? 'request' : material ? 'catalog' : 'manual',
                              reference,
                              price:
                                material &&
                                !l.variant_id &&
                                l.price &&
                                l.name.trim().toLowerCase() === name.toLowerCase()
                                  ? l.price
                                  : (reference ?? (l.variant_id ? 0 : l.price)),
                              reason: undefined,
                            });
                          }}
                        />
                        <label>
                          Số lượng
                          <input
                            required
                            type="number"
                            min="1"
                            value={l.quantity || ''}
                            onChange={(e) => changeLine(i, { quantity: Number(e.target.value) })}
                          />
                        </label>
                        <label>
                          Đơn giá gồm thuế
                          <PriceInput
                            required
                            value={l.price ? String(l.price) : ''}
                            onChange={(v) => changeLine(i, { price: Number(v) })}
                          />
                        </label>
                        <label>
                          Thuế GTGT
                          <select
                            required
                            value={l.tax_id ?? ''}
                            onChange={(e) => changeLine(i, { tax_id: Number(e.target.value) || undefined })}
                          >
                            <option value="">Chọn nhóm thuế</option>
                            {taxOptions(l).map((t) => (
                              <option value={t.id} key={t.id}>
                                {t.rate}% · {t.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        {lines.length > 1 && (
                          <button type="button" onClick={() => setLines(lines.filter((_, n) => n !== i))}>
                            Bỏ dòng {i + 1}
                          </button>
                        )}
                        {l.reference != null && (
                          <div className={styles.priceComparison}>
                            <span>
                              {l.origin === 'request' ? 'Lúc gửi yêu cầu' : 'Giá tham khảo'} ·{' '}
                              {money(l.reference)}
                            </span>
                            {difference(l) && <strong>{difference(l)}</strong>}
                            {difference(l) && (
                              <label>
                                Lý do điều chỉnh dòng {i + 1}
                                <input
                                  required
                                  maxLength={300}
                                  value={l.reason ?? ''}
                                  onChange={(e) => changeLine(i, { reason: e.target.value })}
                                />
                              </label>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      disabled={lines.length >= 50}
                      onClick={() => setLines([...lines, emptyLine()])}
                    >
                      Thêm dòng vật tư
                    </button>

                    <b>Khách thanh toán {money(lines.reduce((sum, l) => sum + l.quantity * l.price, 0))}</b>
                    {lines.every((l) => l.tax_id) && (
                      <small>
                        Đã gồm GTGT{' '}
                        {money(
                          lines.reduce((s, l) => {
                            const gross = l.price * l.quantity;
                            return (
                              s +
                              gross -
                              Math.round(
                                (gross * 100) /
                                  (100 + (data.taxes.find((t) => t.id === l.tax_id)?.rate ?? 0)),
                              )
                            );
                          }, 0),
                        )}
                      </small>
                    )}
                  </>
                )}
                {choice === 'order' && (
                  <>
                    {data.response === 'accept' ? (
                      <strong className={styles.success}>Khách đã đồng ý qua liên kết báo giá</strong>
                    ) : (
                      <>
                        <label>
                          Khách xác nhận qua
                          <select name="kind">
                            <option>Zalo</option>
                            <option>Email</option>
                            <option>Phiếu đặt hàng</option>
                          </select>
                        </label>
                        <ProofField title="Ảnh xác nhận đặt hàng" required />
                      </>
                    )}
                    <label>
                      Mã đơn thực tế
                      <input required name="reference" maxLength={100} />
                    </label>
                    {latest.map((l, i) => (
                      <label key={i}>
                        {l.name} · Số lượng chốt (tối đa {l.quantity})
                        <input
                          required
                          type="number"
                          readOnly={data.response === 'accept'}
                          defaultValue={l.quantity}
                          onChange={(e) => {
                            const values = [...quantities];
                            values[i] = Number(e.target.value);
                            setQuantities(values);
                          }}
                          min="0"
                          max={l.quantity}
                          name={'qty' + i}
                        />
                      </label>
                    ))}
                    <strong>
                      Giá trị chốt{' '}
                      {money(latest.reduce((n, l, i) => n + (quantities[i] ?? l.quantity) * l.price, 0))}
                    </strong>
                    {!data.assigned && <p>Phân công người phụ trách trước khi chốt đơn.</p>}
                  </>
                )}
                {['lost', 'resolved', 'finish_aftercare', 'submit'].includes(choice) && (
                  <ProofField
                    key={choice}
                    required={requiresImage}
                    title={
                      choice === 'submit'
                        ? 'Ảnh minh chứng giao và thu tiền'
                        : choice === 'finish_aftercare'
                          ? 'Ảnh biên bản hoặc thiết bị'
                          : choice === 'resolved'
                            ? 'Ảnh xác nhận đã tư vấn'
                            : 'Ảnh phản hồi của khách'
                    }
                  />
                )}
                {choice === 'approve' && (
                  <>
                    {data.ledger ? (
                      <strong>
                        Hoa hồng {data.ledger.bp / 100}% · {money(data.ledger.expected)} cho{' '}
                        {data.beneficiary_name}
                      </strong>
                    ) : (
                      <label>
                        Tỷ lệ hoa hồng (%)
                        <input
                          required
                          type="number"
                          name="rate"
                          min="0"
                          max="100"
                          step="0.01"
                          value={rate}
                          onChange={(e) => setRate(e.target.value)}
                        />
                      </label>
                    )}
                    <label className={styles.check}>
                      <input name="checked" required type="checkbox" />
                      Đã đối chiếu chứng từ và giá trị đơn hàng
                    </label>
                    {rate && (
                      <strong>
                        Dự kiến {money(Math.round((Number(data.amount) * Number(rate)) / 100))} cho{' '}
                        {data.beneficiary_name}
                      </strong>
                    )}
                  </>
                )}
                {sharing && (
                  <p>
                    {activeLink
                      ? 'Dùng lại liên kết đến ' + date(linkExpiry!)
                      : 'Một liên kết dùng chung cho email và Zalo, tối đa 7 ngày.'}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={
                    stale ||
                    writeGate.busy ||
                    busy ||
                    (choice === 'quote' && (!data.taxes.length || !data.policyReady)) ||
                    (choice === 'approve' && !proof) ||
                    (choice === 'order' && !data.assigned)
                  }
                >
                  {busy ? 'Đang lưu…' : activeLink ? 'Mở lại liên kết' : label[choice]}
                </button>
              </form>
            )}
            {url && !stale && (
              <div className={styles.customerLink}>
                <div className={styles.shareSummary}>
                  <strong>
                    {url.includes('/bg#') ? 'Báo giá BG-' + data.quote_number : 'Lời mời đánh giá'}
                  </strong>
                  {linkExpiry && <span>Đến {date(linkExpiry)}</span>}
                </div>
                {data.customerMail && data.publicSite && !archived && (
                  <CustomerMail key={url} path={path} url={url} disabled={busy || writeGate.busy} />
                )}
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(url);
                      setNotice('Đã sao chép liên kết.');
                    } catch {
                      window.prompt('Sao chép liên kết', url);
                    }
                  }}
                >
                  Sao chép liên kết
                </button>
                {localOnly && <small>Liên kết chỉ mở được trên máy này.</small>}
                {data.customerMail && !data.publicSite && (
                  <small>Chưa có địa chỉ website công khai để gửi email.</small>
                )}
              </div>
            )}
            {data.entries.length > 0 && (
              <details className={styles.log}>
                <summary>
                  Lịch sử chăm sóc ({data.entries.length}){' '}
                  <small>{latestEntry && date(latestEntry.created_at)}</small>
                </summary>
                <ol className={styles.history}>
                  {data.entries.map((e) => (
                    <li key={e.id}>
                      <b>
                        {e.action === 'start_aftercare'
                          ? 'Mở hỗ trợ'
                          : e.action === 'finish_aftercare'
                            ? 'Đã xử lý'
                            : label[e.action]}{' '}
                        {e.details.kind}
                        {e.action === 'approve' &&
                          e.details.commission != null &&
                          ' · ' + money(e.details.commission)}
                        {e.action === 'quote' ? ' · BG-' + e.id : ''}
                      </b>
                      <small>
                        {' '}
                        · {e.actor || 'Khách hàng'} · {date(e.created_at)}
                      </small>
                      <p>
                        {e.details.return_id && 'DT-' + e.details.return_id + ' · '}
                        {e.details.note} {e.details.previous && date(e.details.previous)}{' '}
                        {e.details.previous && e.details.appointment && '→'}{' '}
                        {e.details.appointment && date(e.details.appointment)}
                      </p>
                      {e.details.replacement && (
                        <p>
                          Đơn thay thế {e.details.replacement} ·{' '}
                          {Number(e.details.difference) > 0 ? 'Thu thêm' : 'Hoàn lại'}{' '}
                          {money(Math.abs(Number(e.details.difference)))}
                        </p>
                      )}
                      {e.details.receipt && (
                        <p>
                          Phiếu {e.details.receipt} · {money(e.details.commission!)}
                        </p>
                      )}
                      {e.details.lines?.map((l, i) => (
                        <p key={i}>
                          {l.name} · {l.quantity} × {money(l.price)}
                          {l.rate != null && ' · GTGT ' + l.rate + '%'}
                          {l.reason && (
                            <small>
                              {' '}
                              · {difference(l)} · {l.reason}
                            </small>
                          )}
                        </p>
                      ))}
                      {e.details.total != null && <p>Tổng {money(e.details.total)}</p>}
                      {(e.action === 'submit' || e.details.proof) && (
                        <button type="button" onClick={() => openProof(e.id)}>
                          Mở ảnh minh chứng
                        </button>
                      )}
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {image && <ProofViewer image={image} close={() => setImage('')} />}
          </>
        )}
        {notice && (
          <p role="status" className={styles.success}>
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className={styles.error}>
            {error}{' '}
            <button type="button" onClick={() => setRetry((v) => v + 1)}>
              Tải lại hồ sơ
            </button>
          </p>
        )}
      </div>
    </section>
  );
}
function ProofField({ title, required }: { title: string; required: boolean }) {
  const [image, preview] = useState('');
  const [filename, setFilename] = useState('');
  const [error, setError] = useState('');
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image);
    },
    [image],
  );
  return (
    <div className={styles.attachment}>
      <label>
        {title} {required ? '(bắt buộc)' : '(nếu có)'}
        <span className={styles.filePick}>
          <b>{filename ? 'Đổi ảnh' : 'Chọn ảnh'}</b>
          <span>{filename || 'JPG, PNG, WebP · 3 MB'}</span>
          <input
            type="file"
            required={required}
            name="proof"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              const invalid =
                file &&
                (file.size > 3 * 1024 * 1024 ||
                  !['image/jpeg', 'image/png', 'image/webp'].includes(file.type));
              if (invalid) event.currentTarget.value = '';
              setFilename(!invalid && file ? file.name : '');
              setError(invalid ? 'Chọn ảnh JPG, PNG hoặc WebP tối đa 3 MB.' : '');
              preview(file && !invalid ? URL.createObjectURL(file) : '');
            }}
          />
        </span>
      </label>
      {error && (
        <span role="alert" className={styles.error}>
          {error}
        </span>
      )}
      {image && <img src={image} alt="Xem trước ảnh xác nhận" />}
    </div>
  );
}
function ProofViewer({ image, close }: { image: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className={styles.viewer} aria-label="Ảnh minh chứng" onClose={close}>
      <header>
        <a download="minh-chung.jpg" href={image}>
          Tải ảnh
        </a>
        <button type="button" onClick={() => ref.current?.close()}>
          Đóng ảnh
        </button>
      </header>
      <img src={image} alt="Minh chứng trong lịch sử" />
    </dialog>
  );
}
