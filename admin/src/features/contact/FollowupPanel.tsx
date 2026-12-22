'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CustomerMail } from './CustomerMail';
import { ReturnPanel, returnLabels, type Ledger } from './ReturnPanel';
import { lineAmounts, type PriceBasis } from '../../../../shared/quotePricing.cjs';
import { SalesSettings, type Tax } from './SalesSettings';
import { PaymentAmountInput, PriceInput } from '@/components/form/PriceInput';
import { MaterialField } from './MaterialField';
import { adminPath } from '@/lib/admin-navigation';
import { ChevronDown, Clock } from '@/components/icons';
import { apiClient, ApiClientError } from '@/lib/api-client';
import type { RequestWriteGate } from './requestWriteGate';
import { CareStage, stageLabels, stageKey } from './CareStage';
import styles from './followup.module.css';

const label: Record<string, string> = {
  ...stageLabels,
  ...returnLabels,
  return_settle: 'Thanh toán đổi trả',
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
  allocate_tax: 'Đã đối chiếu thuế theo hóa đơn',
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
  price_basis?: PriceBasis;
  tax_id?: number;
  rate?: number;
  group?: string;
  name: string;
  product_name?: string;
  quantity: number;
  price: number;
  variant_id?: string;
  reference?: number | null;
  origin?: 'request' | 'catalog' | 'manual';
  reason?: string;
};
function OrderLines({
  lines,
  requestedQuantity,
}: {
  lines: Line[];
  requestedQuantity: (line: Line) => number | undefined;
}) {
  return (
    <ul className={styles.orderLines} aria-label="Chi tiết tiền hàng">
      {lines
        .filter((l) => l.quantity > 0)
        .map((l, i) => {
          const requested = requestedQuantity(l);
          return (
            <li key={i}>
              <div>
                <strong>{l.name}</strong>
                <span>
                  {l.quantity} × {money(l.price)}
                  {l.rate != null && (l.price_basis === 'net' ? ' trước thuế' : ' gồm thuế')}
                  {l.rate != null && ' · GTGT ' + l.rate + '%'}
                </span>
                {!!requested && requested !== l.quantity && (
                  <span className={styles.originalQuantity}>
                    Khách yêu cầu ban đầu {requested} · Đã điều chỉnh thành {l.quantity}
                  </span>
                )}
              </div>
              <b>{money(lineAmounts(l).gross)}</b>
            </li>
          );
        })}
    </ul>
  );
}

type Entry = {
  id: string;
  actor: string;
  action: string;
  created_at: string;
  details: {
    return_id?: number;
    kind?: string;
    receipt?: string;
    actual?: number;
    refunded?: number;
    adjustment?: string;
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
  is_demo?: boolean;
  tax_amount?: string;
  legacyTax?: { reference?: string; net: number; tax: number };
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
  recipient?: string;
  mail_sent_at?: string;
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

function LegacyInvoice({ total, disabled, save }: {
  total: number;
  disabled: boolean;
  save: (form: FormData) => Promise<void>;
}) {
  const [net, setNet] = useState('');
  const [tax, setTax] = useState('');
  const [error, setError] = useState('');
  const diff = total - Number(net) - Number(tax);
  const complete = Number(net) > 0 && tax !== '';
  return (
    <details className="group border-y border-border py-2">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-2 font-semibold text-primary">
        Đối chiếu hóa đơn · {money(total)}
        <ChevronDown size={16} className="group-open:rotate-180 motion-safe:transition-transform" />
      </summary>
      <form onSubmit={async e => {
        e.preventDefault();
        if (!complete || diff || disabled) return;
        const form = new FormData(e.currentTarget);
        form.set('net',net);
        form.set('tax',tax);
        setError('');
        try { await save(form); }
        catch (e) { setError(e instanceof ApiClientError ? e.serverMessage : 'Không thể lưu. Mở lại đơn để kiểm tra.'); }
      }}>
        <fieldset disabled={disabled} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <label>Ký hiệu và số hóa đơn<input name="reference" required maxLength={100} /></label>
          <ProofField title="Ảnh hóa đơn" required />
          <label>Tiền hàng trước thuế (đ)<PriceInput required max={1e12} formatOnBlur value={net} onChange={setNet} /></label>
          <label>Thuế GTGT (đ)<PriceInput required max={1e12} formatOnBlur value={tax} onChange={setTax} /></label>
          <p role="status" className="sm:col-span-2">{complete && diff !== 0
            ? (diff > 0 ? 'Thiếu ' : 'Vượt ') + money(Math.abs(diff)) + ' so với tổng đơn.'
            : 'Doanh số cập nhật vào tháng duyệt đơn. Hoa hồng giữ nguyên.'}</p>
          {error && <p role="alert" className="text-rose-700 sm:col-span-2">{error}</p>}
          <button type="submit" disabled={!complete || !!diff}>Xác nhận tiền hàng và thuế</button>
        </fieldset>
      </form>
    </details>
  );
}
const date = (value: string) =>
  new Date(value).toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' });
function difference(line: Line) {
  if (!line.reference || !line.price || !line.quantity || line.rate == null) return '';
  const delta = lineAmounts(line).gross - line.reference * line.quantity;
  if (!delta) return '';
  return (delta > 0 ? '+' : '−') + money(Math.abs(delta)) + ' / dòng';
}
// A whole-đồng unit price cannot always represent both bases for the same quantity.
function switchBasis(line: Line, price_basis: PriceBasis): Partial<Line> | null {
  if (!line.price || line.rate == null) return { price_basis };
  const original = { ...line, quantity: line.quantity || 1 };
  const unit = lineAmounts({ ...line, quantity: 1 });
  const price = price_basis === 'gross' ? unit.gross : unit.net;
  const before = lineAmounts(original);
  const after = lineAmounts({ ...original, price, price_basis });
  if (price > 2147483647 || before.gross !== after.gross || before.net !== after.net) return null;
  return { price_basis, price };
}
const emptyLine = (): Line => ({ name: '', quantity: 1, price: 0, price_basis: 'net' });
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
  const [testOrder, setTestOrder] = useState(false);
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
        if (!active || stale) return;
        if (next.version === data.version) {
          if (
            next.mail_sent_at !== data.mail_sent_at ||
            next.customerMail !== data.customerMail ||
            next.recipient !== data.recipient ||
            next.publicSite !== data.publicSite ||
            next.policyReady !== data.policyReady ||
            JSON.stringify(next.taxes) !== JSON.stringify(data.taxes)
          )
            setData(next);
          return;
        }
        if (dirty.current) return setStale(true);
        setData(next);
        setAction('');
        setNotice(next.response && !data.response ? 'Đã nhận phản hồi mới của khách.' : '');
        await refreshParent.current();
      } catch (e) {
        if (active && e instanceof ApiClientError && [403, 404].includes(e.status)) {
          setHidden(true);
          setData(null);
          setImage('');
          await refreshParent.current();
        }
      }
    };
    const timer = window.setInterval(() => {
      if (!document.hidden) void check();
    }, 20000);
    window.addEventListener('focus', check);
    window.addEventListener('sales-settings-changed', check);
    window.addEventListener('operations-inbox-changed', check);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('sales-settings-changed', check);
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
  const orderTotal = Number(data?.amount ?? 0) + Number(data?.tax_amount ?? 0);
  const returnedTotal = data?.ledger?.cases.reduce((sum, c) => sum + Number(c.gross ?? 0), 0) ?? 0;
  const taxFor = (line: Line) => data?.taxes.find((t) => line.group && t.groups.includes(line.group));
  function requestedQuantity(line: Line) {
    const matches = defaults.filter((d) =>
      line.variant_id
        ? line.variant_id === d.variant_id
        : line.group && line.group === d.group && line.name === d.name,
    );
    return matches.length === 1 ? matches[0].quantity : undefined;
  }
  const draft = lines.map((line) => {
    const selected = taxFor(line);
    return { ...line, tax_id: selected?.id, rate: selected?.rate };
  });
  const changedLines = draft.flatMap((l, i) =>
    l.tax_id && lines[i].tax_id && l.tax_id !== lines[i].tax_id ? [i] : [],
  );
  const priorTotal = lines.reduce((s, l) => s + lineAmounts(l).gross, 0);
  const ready = !!data?.policyReady && !!data.taxes.length;
  const complete = draft.every(
    (l) => l.rate != null && l.price > 0 && l.quantity > 0 && Number.isInteger(l.quantity),
  );
  const subtotal = draft.reduce((s, l) => s + lineAmounts(l).net, 0);
  const total = draft.reduce((s, l) => s + lineAmounts(l).gross, 0);
  const exceeds =
    total > 1_000_000_000_000 ||
    draft.some((l) => l.reference && l.rate != null && lineAmounts(l).gross > l.reference * l.quantity);
  const outdatedTax =
    data?.stage === 'quoted' &&
    latest.some((l) => {
      const tax = taxFor(l);
      return tax
        ? tax.id !== l.tax_id || tax.rate !== l.rate
        : !!l.group || !data.taxes.some((t) => t.common && t.id === l.tax_id && t.rate === l.rate);
    });
  const currentLines = action === 'quote' ? draft : latest.length ? latest : defaults;
  const missingGroup = currentLines.some((l) => l.group && !taxFor(l));
  const inactive = (id?: number) => !!id && !data?.taxes.some((t) => t.id === id);
  const expiredGroup = currentLines.some(
    (l, i) => l.group && !taxFor(l) && inactive(action === 'quote' ? lines[i]?.tax_id : l.tax_id),
  );
  const vatRates = [...new Set(draft.flatMap((l) => (l.rate == null ? [] : [l.rate])))].sort((a, b) => a - b);
  const options = (commands[data?.stage ?? ''] ?? []).filter(
    (a) =>
      (!outdatedTax || !['price_accept', 'price_reject', 'order', 'share_quote'].includes(a)) &&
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
          !data.is_demo &&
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
  const site = (
    data?.publicSite ||
    process.env.NEXT_PUBLIC_PUBLIC_SITE_URL ||
    'http://localhost:3000'
  ).replace(/\/$/, '');
  const localOnly = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(site);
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
    setTestOrder(false);
    setAction(key);
    setNotice('');
    setError('');
    setQuantities([]);
    if (key === 'quote')
      setLines(
        (latest.length ? latest : defaults.length ? defaults : [emptyLine()]).map((l) => ({
          ...l,
          price_basis: l.price_basis ?? (latest.length || l.reference ? 'gross' : 'net'),
          tax_id: l.tax_id ?? taxFor(l)?.id,
          rate: l.rate ?? taxFor(l)?.rate,
        })),
      );
  }
  function changeLine(index: number, patch: Partial<Line>) {
    setLines((list) => list.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }
  async function prepareLink() {
    if (!data || !sharing || busy || stale || !writeGate.begin()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const issue = (replaceLink = false) =>
        apiClient.post<{ token: string; site?: string }>(path, {
          version: data.version,
          action: choice,
          replaceLink,
        });
      const link = await issue().catch((e) => {
        if (!(e instanceof ApiClientError) || e.code !== 'LEGACY_LINK') throw e;
        if (window.confirm(e.serverMessage + ' Tiếp tục?')) return issue(true);
      });
      if (!link) return;
      const next = await load();
      setData(next);
      if (
        (next.response && choice === 'share_quote') ||
        (next.score && choice === 'invite') ||
        next.quote_number !== data.quote_number
      ) {
        setNotice('Phiếu đã thay đổi. Kiểm tra phản hồi mới.');
        return;
      }
      return (link.site || site) + (choice === 'share_quote' ? '/bg#' : '/dg#') + link.token;
    } catch (e) {
      setError(e instanceof ApiClientError ? e.serverMessage : 'Không mở được liên kết.');
      if (e instanceof ApiClientError && [403, 404, 409].includes(e.status))
        setData(await load().catch(() => null));
    } finally {
      setBusy(false);
      writeGate.end();
    }
  }
  async function copyLink() {
    const url = await prepareLink();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Đã sao chép liên kết.');
    } catch {
      window.prompt('Sao chép liên kết', url);
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || busy || stale || !choice) return;
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { version: data.version, action: choice };
    if (choice === 'submit' && form.get('actual') !== String(orderTotal))
      return setError('Số tiền trên chứng từ chưa khớp tổng thanh toán của đơn.');
    for (const key of ['reference', 'note', 'kind']) if (form.has(key)) body[key] = form.get(key);
    if (['start_aftercare', 'schedule', 'reschedule'].includes(choice)) {
      const appointment = new Date(String(form.get('appointment')));
      if (!Number.isFinite(appointment.getTime())) return setError('Ngày giờ hẹn chưa hợp lệ.');
      body.appointment = appointment.toISOString();
    }
    if (choice === 'quote') {
      if (!ready || !complete || exceeds || changedLines.length) return;
      body.lines = draft;
    }
    if (choice === 'order')
      body.quantities = latest.map((l, i) =>
        data.response === 'accept' ? l.quantity : Number(form.get('qty' + i)),
      );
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
      if (
        choice === 'submit' ||
        (['order', 'lost', 'resolved', 'finish_aftercare'].includes(choice) &&
          Boolean((form.get('proof') as File)?.size))
      )
        await apiClient.postForm(path, form);
      else await apiClient.post(path, body);
      dirty.current = false;
      await refresh();
      setData(await load());
      if (panelRef.current && panelRef.current.getBoundingClientRect().top < 80) {
        panelRef.current.scrollIntoView({ block: 'start' });
      }
      setNotice(
        choice === 'resolved'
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
      setAction('');
    } catch (e) {
      setError(e instanceof ApiClientError ? e.serverMessage : 'Không thể lưu thao tác.');
      if (choice === 'quote' && e instanceof ApiClientError && e.status === 400) {
        const next = await load().catch(() => null);
        if (next && next.version === data.version) setData(next);
      }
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
            {(!ready || missingGroup) &&
              !data.order_ref &&
              ['open', 'consulting', 'quoted'].includes(data.stage) && (
                <div className={styles.guide}>
                  <strong>
                    {expiredGroup
                      ? 'Kỳ thuế của vật tư đã hết hạn'
                      : !data.taxes.length
                        ? 'Chưa có nhóm thuế còn hiệu lực'
                        : missingGroup
                          ? 'Có vật tư chưa được gán nhóm thuế'
                          : 'Chưa có chính sách hoa hồng'}
                    {(!data.taxes.length || missingGroup) &&
                      !data.policyReady &&
                      ' và chưa có chính sách hoa hồng'}
                  </strong>
                  {data.manager ? (
                    <SalesSettings
                      requestGroups={currentLines.flatMap((l) => (l.group ? [l.group] : []))}
                      setup={
                        expiredGroup || !data.taxes.length ? 'period' : missingGroup ? 'tax' : 'commission'
                      }
                    />
                  ) : (
                    <p>Chờ Super Admin thiết lập để lưu báo giá.</p>
                  )}
                </div>
              )}
            {outdatedTax && !missingGroup && action !== 'quote' && (
              <p className={styles.guide}>
                Kỳ thuế của báo giá đã thay đổi. Lập bản mới và gửi lại cho khách trước khi chốt.
              </p>
            )}
            {data.price_review && !outdatedTax && (
              <strong className={styles.guide}>Chờ Super Admin duyệt giá trước khi gửi khách</strong>
            )}

            {latest.length > 0 && (
              <details>
                <summary>
                  Báo giá BG-{data.quote_number} · {latest.length} dòng ·{' '}
                  {money(latest.reduce((n, l) => n + lineAmounts(l).gross, 0))}
                </summary>
                <OrderLines requestedQuantity={requestedQuantity} lines={latest} />
              </details>
            )}
            {(orderEntry?.details.lines ?? latest)
              .filter((l) => l.quantity > 0 && l.reason)
              .map((line, i) => (
                <div className={styles.priceComparison} key={i}>
                  <b>{line.name}</b>
                  <span>
                    {line.origin === 'request' ? 'Lúc gửi yêu cầu' : 'Tham khảo'} {money(line.reference!)} →
                    Báo giá {line.quantity} × {money(line.price)}{' '}
                    {line.price_basis === 'net' ? 'trước thuế' : 'gồm thuế'}
                  </span>
                  <strong>{difference(line)}</strong>
                  <p>{line.reason}</p>
                </div>
              ))}
            {data.is_demo && (
              <strong className={styles.guide}>Đơn thử · Không tính doanh số, không chi hoa hồng</strong>
            )}
            <dl className={data.order_ref ? styles.orderSummary : undefined}>
              {data.order_ref && (
                <div>
                  <dt>
                    {returnedTotal > 0 ? 'Sau đổi trả · ' : 'Đơn '}{data.order_ref} · {data.beneficiary_name}
                  </dt>
                  <dd>{money(orderTotal - returnedTotal)}</dd>
                  {returnedTotal > 0 ? (
                    <small>Gốc {money(orderTotal)} · Đã giảm {money(returnedTotal)} gồm thuế</small>
                  ) : (
                    <small>
                      {data.tax_amount != null
                        ? money(data.amount!) + ' tiền hàng + ' + money(data.tax_amount) + ' GTGT'
                        : data.legacyTax
                          ? money(data.legacyTax.net) + ' tiền hàng + ' + money(data.legacyTax.tax) +
                            ' GTGT' + (data.legacyTax.reference ? ' · Hóa đơn ' + data.legacyTax.reference : '')
                          : 'Đơn cũ · chưa tách thuế'}
                    </small>
                  )}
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
              {data.ledger && data.commission == null && ['ordered', 'review'].includes(data.stage) && (
                <div>
                  <dt>Hoa hồng dự kiến · {data.beneficiary_name}</dt>
                  <dd>{money(data.ledger.expected)}</dd>
                  <small>
                    {money(data.amount!)} trước thuế × {data.ledger.bp / 100}%
                  </small>
                  <small className="block">
                    {data.is_demo
                      ? 'Mô phỏng · Không chi tiền'
                      : data.ledger.hold_days
                        ? 'Chờ ' + data.ledger.hold_days + ' ngày sau duyệt'
                        : 'Có thể chi sau khi duyệt'}
                  </small>
                </div>
              )}
              {data.commission != null && (
                <div>
                  <dt>
                    {data.is_demo ? 'Hoa hồng mô phỏng' : 'Hoa hồng hiện tại'} ·{' '}
                    {(data.ledger?.current_bp ?? data.rate_bp ?? 0) / 100}%
                  </dt>
                  <dd>{money(payable!)}</dd>
                  {data.net_commission != null && data.net_commission !== data.commission && (
                    <small>
                      Ban đầu {money(data.commission)} · {(data.rate_bp ?? 0) / 100}%
                    </small>
                  )}
                  {!data.is_demo && !data.paid_at && Number(payable) > 0 && waiting && !openReturn && (
                    <small>Được chi từ {date(data.payout_after!)}</small>
                  )}
                  {!data.is_demo && !data.paid_at && Number(payable) > 0 && openReturn && (
                    <small>Tạm giữ khi đang đổi trả</small>
                  )}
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
                  ) : !data.is_demo && Number(payable) > 0 && !openReturn && !waiting ? (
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
            {data.manager && data.order_ref && !data.is_demo && !archived &&
              data.tax_amount == null && !data.legacyTax && ['won', 'aftercare'].includes(data.stage) && (
              <LegacyInvoice key={data.version} total={Number(data.amount)} disabled={stale || busy || writeGate.busy}
                save={async form => {
                  if (!writeGate.begin()) return;
                  setBusy(true);
                  try {
                    form.set('action','allocate_tax');
                    form.set('version',String(data.version));
                    await apiClient.postForm(path, form);
                    setData(await load());
                    setNotice('Đã cập nhật doanh số tháng duyệt đơn. Hoa hồng giữ nguyên.');
                    await refresh();
                  } finally {
                    setBusy(false);
                    writeGate.end();
                  }
                }} />
            )}
            {data.order_ref && orderEntry?.details.lines?.length ? (
              <>
                {returnedTotal > 0 && <strong>Chi tiết đơn gốc trước đổi trả</strong>}
                <OrderLines requestedQuantity={requestedQuantity} lines={orderEntry.details.lines} />
              </>
            ) : null}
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
                {submission.details.actual != null && <p>Đã thanh toán · {money(submission.details.actual)}</p>}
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
                  {options
                    .filter((key) => !sharing || key !== choice)
                    .map((key) => (
                      <button
                        key={key}
                        type="button"
                        disabled={writeGate.busy}
                        data-action={key}
                        data-main={!choice && key === options[0] && key !== 'lost'}
                        aria-pressed={choice === key}
                        onClick={() => selectAction(key)}
                      >
                        {key === 'quote' && !ready
                          ? 'Nhập giá nháp'
                          : key === 'quote' && latest.length
                            ? outdatedTax
                              ? 'Lập lại theo kỳ mới'
                              : 'Sửa báo giá'
                            : actions[key]}
                      </button>
                    ))}
                </div>
              )
            )}
            {!archived && choice && !sharing && (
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
                            ? 'Mã chứng từ và hình thức thanh toán'
                            : undefined
                      }
                    />
                  </label>
                )}
                {choice === 'quote' && (
                  <>
                    {!!changedLines.length && (
                      <div className={styles.taxChange} role="status">
                        <b>Kỳ thuế đã thay đổi</b>
                        {changedLines.map((i) => (
                          <span key={i}>
                            {draft[i].name} ·{' '}
                            {lines[i].rate === draft[i].rate
                              ? 'Giữ mức ' + draft[i].rate + '%'
                              : lines[i].rate + '% → ' + draft[i].rate + '%'}
                          </span>
                        ))}
                        {complete && (
                          <strong>
                            Tổng thanh toán · {money(priorTotal)} → {money(total)}
                          </strong>
                        )}
                        <button
                          type="button"
                          disabled={missingGroup}
                          onClick={() => {
                            setLines(draft);
                            setError('');
                            dirty.current = true;
                          }}
                        >
                          Đã kiểm tra thuế mới
                        </button>
                      </div>
                    )}
                    {draft.map((l, i) => (
                      <div className={styles.row} key={i}>
                        <MaterialField
                          path={path}
                          value={l.name}
                          selected={Boolean(l.variant_id || (l.group && l.origin === 'request'))}
                          index={i}
                          change={(name, material) => {
                            dirty.current = true;
                            const original = defaults.find(
                              (row) =>
                                row.name.trim().toLowerCase() === name.trim().toLowerCase() &&
                                (!material || row.variant_id === material.id),
                            );
                            const reference = original ? original.reference : material?.reference;
                            const group = original?.group || material?.group;
                            const tax = data.taxes.find((t) => group && t.groups.includes(group));
                            changeLine(i, {
                              name,
                              group,
                              product_name: original?.product_name ?? material?.name,
                              tax_id: tax?.id,
                              rate: tax?.rate,
                              variant_id: original?.variant_id ?? material?.id,
                              origin: original ? 'request' : material ? 'catalog' : 'manual',
                              reference,
                              price_basis: reference ? 'gross' : l.variant_id ? 'net' : l.price_basis,
                              price: reference ?? (l.variant_id ? 0 : l.price),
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
                            max="100000"
                            value={l.quantity || ''}
                            onChange={(e) => changeLine(i, { quantity: Number(e.target.value) })}
                          />
                        </label>
                        <label>
                          {l.price_basis === 'net' ? 'Đơn giá trước thuế' : 'Đơn giá gồm thuế'}
                          <PriceInput
                            formatOnBlur
                            required
                            value={l.price ? String(l.price) : ''}
                            onChange={(v) => changeLine(i, { price: Number(v) })}
                          />
                        </label>
                        <label>
                          Thuế GTGT
                          {l.rate != null ? (
                            <span className={styles.taxValue}>
                              <b>{l.rate}%</b>
                              <small className="ml-2">{taxFor(l)?.common ? 'Theo danh mục' : 'Theo sản phẩm'}</small>
                            </span>
                          ) : (
                            <span className={styles.taxMissing}>
                              {!l.group
                                ? 'Chọn vật tư'
                                : inactive(lines[i].tax_id)
                                  ? 'Hết hiệu lực'
                                  : 'Chờ xác minh'}
                            </span>
                          )}
                        </label>
                        {lines.length > 1 && (
                          <button type="button" onClick={() => setLines(lines.filter((_, n) => n !== i))}>
                            Bỏ dòng {i + 1}
                          </button>
                        )}
                        {l.product_name && l.product_name !== l.name && (
                          <span className={styles.lineName}>{l.product_name}</span>
                        )}
                        <div className={styles.lineTotal}>
                          <label>
                            <input
                              type="checkbox"
                              checked={l.price_basis === 'gross'}
                              onChange={(e) => {
                                const patch = switchBasis(l, e.target.checked ? 'gross' : 'net');
                                if (!patch)
                                  return setError(
                                    'Dòng ' +
                                      (i + 1) +
                                      ' không thể quy đổi chính xác theo đồng. Xóa đơn giá trước khi đổi cách nhập.',
                                  );
                                setError('');
                                changeLine(i, patch);
                              }}
                            />
                            Nhập giá gồm thuế
                          </label>
                          {l.rate != null && l.price > 0 && l.quantity > 0 && (
                            <span>
                              GTGT {money(lineAmounts(l).tax)} · Thành tiền{' '}
                              <b>{money(lineAmounts(l).gross)}</b>
                            </span>
                          )}
                        </div>
                        {!!requestedQuantity(l) && l.quantity !== requestedQuantity(l) && (
                          <div className={styles.priceComparison}>
                            <strong>
                              Khách yêu cầu {requestedQuantity(l)} · Báo giá {l.quantity || '—'}
                            </strong>
                            <button
                              type="button"
                              onClick={() => changeLine(i, { quantity: requestedQuantity(l)! })}
                            >
                              Dùng số lượng khách yêu cầu
                            </button>
                          </div>
                        )}
                        {l.reference != null && (
                          <div className={styles.priceComparison}>
                            <span>
                              {l.origin === 'request' ? 'Lúc gửi yêu cầu' : 'Giá tham khảo'} ·{' '}
                              {money(l.reference)} gồm thuế
                            </span>
                            {difference(l) && <strong>{difference(l)}</strong>}
                            {l.rate != null && lineAmounts(l).gross > l.reference * l.quantity ? (
                              <strong role="alert">Vượt giá tham khảo sau thuế</strong>
                            ) : (
                              difference(l) && (
                                <label>
                                  Lý do điều chỉnh dòng {i + 1}
                                  <input
                                    required
                                    maxLength={300}
                                    value={l.reason ?? ''}
                                    onChange={(e) => changeLine(i, { reason: e.target.value })}
                                  />
                                </label>
                              )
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

                    {total > 1_000_000_000_000 && (
                      <strong role="alert">Tổng sau thuế vượt một nghìn tỷ đồng.</strong>
                    )}
                    {!complete &&
                      draft.every((l) => l.price_basis === 'net' && l.price > 0 && l.quantity > 0) && (
                        <div className={styles.bill}>
                          <span>
                            Tạm tính trước thuế <b>{money(subtotal)}</b>
                          </span>
                        </div>
                      )}
                    {complete && (
                      <div className={styles.bill} aria-live="polite">
                        <span>
                          Tiền hàng trước thuế <b>{money(subtotal)}</b>
                        </span>
                        {vatRates.map((rate) => {
                          const items = draft.filter((l) => l.rate === rate);
                          return (
                            <span key={rate}>
                              GTGT {rate}% trên {money(items.reduce((sum, l) => sum + lineAmounts(l).net, 0))}{' '}
                              <b>{money(items.reduce((sum, l) => sum + lineAmounts(l).tax, 0))}</b>
                            </span>
                          );
                        })}
                        <strong>
                          Khách thanh toán <b>{money(total)}</b>
                        </strong>
                      </div>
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
                      Mã đơn hàng
                      <input
                        required
                        name="reference"
                        maxLength={100}
                        placeholder="VD 2026-001 hoặc DEMO-001 để thử"
                        onChange={(e) =>
                          setTestOrder(e.target.value.trim().toUpperCase().startsWith('DEMO-'))
                        }
                      />
                    </label>
                    {testOrder && (
                      <strong className={styles.guide}>
                        Mã DEMO- tạo đơn thử, không tính doanh số và không chi hoa hồng.
                      </strong>
                    )}
                    {data.response === 'accept' ? (
                      <OrderLines requestedQuantity={requestedQuantity} lines={latest} />
                    ) : (
                      latest.map((l, i) => (
                        <label key={i}>
                          {l.name} · Số lượng chốt (tối đa {l.quantity})
                          <input
                            required
                            type="number"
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
                      ))
                    )}
                    <strong>
                      Giá trị chốt{' '}
                      {money(
                        latest.reduce(
                          (n, l, i) =>
                            n +
                            lineAmounts({
                              ...l,
                              quantity:
                                data.response === 'accept' ? l.quantity : (quantities[i] ?? l.quantity),
                            }).gross,
                          0,
                        ),
                      )}
                    </strong>
                    {!data.assigned && <p>Phân công người phụ trách trước khi chốt đơn.</p>}
                  </>
                )}
                {choice === 'submit' && (
                  <label>
                    Tổng đã thanh toán, gồm cả đối trừ (đ)
                    <PaymentAmountInput onChange={() => setError('')} />
                    <small>Cần khớp {money(orderTotal)}</small>
                  </label>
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
                    {!data.ledger && (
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
                <button
                  type="submit"
                  disabled={
                    stale ||
                    writeGate.busy ||
                    busy ||
                    (choice === 'quote' && (!ready || !complete || exceeds || !!changedLines.length)) ||
                    (choice === 'approve' && !proof) ||
                    (choice === 'order' && !data.assigned)
                  }
                >
                  {busy
                    ? 'Đang lưu…'
                    : choice === 'approve' && data.ledger
                      ? label[choice] + ' ' + money(data.ledger.expected)
                      : label[choice]}
                </button>
              </form>
            )}
            {!archived && sharing && !stale && (
              <div className={styles.customerLink}>
                <div className={styles.shareSummary}>
                  <strong>{choice === 'share_quote' ? 'Người nhận báo giá' : 'Mời đánh giá dịch vụ'}</strong>
                  <span>{data.is_demo ? 'Chỉ dùng để thử' : data.recipient || 'Chưa có email hợp lệ'}</span>
                  {activeLink && <span>Hiệu lực đến {date(linkExpiry!)}</span>}
                  {localOnly && <span>Liên kết chỉ mở trên máy này</span>}
                </div>
                {activeLink && data.mail_sent_at ? (
                  <strong className="text-sm text-teal-800">Đã gửi email · {date(data.mail_sent_at)}</strong>
                ) : data.customerMail && data.publicSite ? (
                  <CustomerMail
                    key={choice + data.quote_number}
                    path={path}
                    prepareLink={prepareLink}
                    disabled={busy || writeGate.busy}
                    onSent={(sentAt) => setData((current) => current && { ...current, mail_sent_at: sentAt })}
                  />
                ) : null}
                <button type="button" disabled={busy || writeGate.busy} onClick={copyLink}>
                  {data.is_demo ? 'Sao chép liên kết thử' : 'Sao chép link Zalo'}
                </button>
                {!data.is_demo && data.recipient && !data.customerMail ? (
                  <small>
                    Gửi email đang tắt.
                    {data.manager && (
                      <>
                        {' '}
                        <a className="underline" href={adminPath('/website-settings?tab=mail')}>
                          Cài đặt email
                        </a>
                      </>
                    )}
                  </small>
                ) : data.customerMail && !data.publicSite ? (
                  <small>Chưa có địa chỉ website công khai để gửi email.</small>
                ) : null}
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
                        {e.details.refunded != null && 'Hoàn khách ' + money(e.details.refunded) + ' · '}
                        {e.action === 'return_reconcile' && e.details.adjustment != null && money(e.details.adjustment) + ' · '}
                        {e.details.actual != null && 'Đã thanh toán ' + money(e.details.actual) + ' · '}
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
                          {l.price_basis === 'net' ? ' trước thuế' : l.rate != null ? ' gồm thuế' : ''}
                          {l.rate != null && ' · GTGT ' + l.rate + '% · ' + money(lineAmounts(l).gross)}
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
