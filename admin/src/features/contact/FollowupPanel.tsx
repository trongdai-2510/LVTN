'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Clock } from '@/components/icons';
import { apiClient, ApiClientError } from '@/lib/api-client';
import type { RequestWriteGate } from './requestWriteGate';
import { CareStage, stageLabels, stageKey } from './CareStage';
import styles from './followup.module.css';

const label: Record<string, string> = {
  ...stageLabels,
  share_quote: 'Tạo liên kết báo giá',
  payout: 'Xác nhận đã chi',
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
  open: ['schedule', 'quote', 'resolved', 'lost'],
  quoted: ['share_quote', 'order', 'quote', 'schedule', 'lost'],
  ordered: ['submit', 'lost'],
  review: ['approve', 'revise'],
  won: ['payout', 'invite'],
  resolved: ['invite'],
  callback: ['close_callback', 'schedule'],
};
const actions: Record<string, string> = {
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
type Line = { name: string; quantity: number; price: number };
type Entry = {
  id: string;
  actor: string;
  action: string;
  created_at: string;
  details: {
    receipt?: string;
    proof?: boolean;
    note?: string;
    previous?: string;
    appointment?: string;
    lines?: Line[];
    total?: number;
    order_ref?: string;
    commission?: number;
  };
};
type State = {
  response?: string;
  response_note?: string;
  share_until?: string;
  paid_at?: string;
  receipt?: string;
  beneficiary_name?: string;
  quote_number?: string;
  latest_lines?: Line[];
  can_submit: boolean;
  rate_bp?: number;
  stage: string;
  version: number;
  manager: boolean;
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
const date = (value: string) => new Date(value).toLocaleString('vi-VN',{dateStyle:'medium',timeStyle:'short'});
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
  const dirty = useRef(false);
  const [stale, setStale] = useState(false);
  const [retry, setRetry] = useState(0);
  const [rate, setRate] = useState('');
  const [notice, setNotice] = useState(''),
    [url, setUrl] = useState(''),
    [image, setImage] = useState('');
  const refreshParent = useRef(refresh);
  useEffect(() => { refreshParent.current = refresh; }, [refresh]);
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
  if (hidden || (closed && !data?.version)) return null;
  const latest = data?.latest_lines ?? [];
  const options = (commands[data?.stage ?? ''] ?? []).filter(
    (a) =>
      (a !== 'schedule' || !data?.appointment) &&
      (a !== 'order' || data?.assigned) &&
      (a !== 'share_quote' || (!data?.response && data?.assigned)) &&
      (a !== 'order' || !data?.response || data.response === 'accept') &&
      (a !== 'payout' || (data?.manager && !data.paid_at && Number(data.commission) > 0)) &&
      (a !== 'submit' || data?.can_submit) &&
      (!['approve', 'revise'].includes(a) || (data?.manager && !data.can_submit)) &&
      !(a === 'invite' && data?.score),
  );
  const current = stageKey(data?.stage ?? '', data?.response, data?.paid_at);
  const choice =
    options.includes(action) || (data?.appointment && appointmentActions.includes(action))
      ? action
      : data?.stage === 'open' || options[0] === 'lost' || options[0] === 'quote'
        ? undefined
        : options[0];
  const consulting = source === 'contact' && data?.stage === 'open' && choice !== 'quote';
  const steps =
    consulting || data?.stage === 'resolved' || (data?.stage === 'callback' && !data.order_ref)
      ? ['Tiếp nhận', 'Tư vấn', 'Kết quả']
      : ['Tiếp nhận', 'Báo giá', 'Chốt đơn', 'Đối soát', 'Hoàn tất'];
  const step = consulting && data?.appointment ? 1 :
    data?.stage === 'resolved'
      ? 2
      : ['open', 'quoted', 'ordered', 'review', 'won'].indexOf(data?.stage ?? '');
  function selectAction(key: string) {
    if (key === choice) return;
    dirty.current = false;
    setAction(key);
    setNotice('');
    setError('');
    setUrl('');
    setQuantities([]);
    if (key === 'quote') setLines(latest.length ? latest : defaults.length ? defaults : [emptyLine()]);
  }
  function changeLine(index: number, patch: Partial<Line>) {
    setLines((list) => list.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || busy || stale || !choice) return;
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { version: data.version, action: choice };
    for (const key of ['reference', 'note']) if (form.has(key)) body[key] = form.get(key);
    if (['schedule', 'reschedule'].includes(choice)) {
      const appointment = new Date(String(form.get('appointment')));
      if (!Number.isFinite(appointment.getTime())) return setError('Ngày giờ hẹn chưa hợp lệ.');
      body.appointment = appointment.toISOString();
    }
    if (choice === 'quote') body.lines = lines;
    if (choice === 'order') body.quantities = latest.map((_, i) => Number(form.get('qty' + i)));
    if (choice === 'approve') body.rate_bp = Math.round(Number(form.get('rate')) * 100);
    if (!writeGate.begin()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      form.set('version', String(data.version));
      form.set('action', choice);
      const result =
        choice === 'submit' || (choice === 'lost' && Boolean((form.get('proof') as File)?.size))
          ? await apiClient.postForm<{ token?: string }>(path, form)
          : await apiClient.post<{ token?: string }>(path, body);
      dirty.current = false;
      if (result.token)
        setUrl(
          (process.env.NEXT_PUBLIC_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/$/, '') +
            (choice === 'share_quote' ? '/phan-hoi-bao-gia#' : '/danh-gia-ho-tro#') +
            result.token,
        );
      if (!result.token) {
        setUrl('');
        await refresh();
      }
      setData(await load());
      setNotice(result.token ? 'Đã tạo liên kết riêng.' : 'Đã lưu thay đổi.');
      setQuantities([]);
      setRate('');
      setAction('');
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
    <section data-step={current} className={styles.panel} aria-label="Theo dõi chăm sóc">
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
            {step >= 0 && (
              <ol className={styles.steps}>
                {steps.map((title, i) => (
                  <li key={title} aria-current={step === i ? 'step' : undefined} data-complete={i < step}>
                    <span>{i < step ? '✓' : i + 1}</span>
                    {title}
                  </li>
                ))}
              </ol>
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
                <p>{data.next_step}</p>
                {!archived && (
                  <div className={styles.actions}>
                    {appointmentActions.map((key) => (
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
                    ))}
                  </div>
                )}
              </section>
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
                  </p>
                ))}
              </details>
            )}
            <dl>
              {data.order_ref && (
                <div>
                  <dt>
                    Đơn {data.order_ref} · {data.beneficiary_name}
                  </dt>
                  <dd>{money(data.amount!)}</dd>
                </div>
              )}
              {data.commission != null && (
                <div>
                  <dt>Hoa hồng đã duyệt · {(data.rate_bp ?? 0) / 100}%</dt>
                  <dd>{money(data.commission)}</dd>
                  {data.paid_at ? (
                    <small>
                      Phiếu {data.receipt} · {date(data.paid_at)}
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
            {!archived && (options.length > 1 || (options.length === 1 && !choice)) && (
              <div className={styles.actions} role="group" aria-label="Thao tác">
                {options.map((key) => (
                  <button
                    key={key}
                    type="button"
                    disabled={writeGate.busy}
                    data-action={key}
                    aria-pressed={choice === key}
                    onClick={() => selectAction(key)}
                  >
                    {key === 'quote' && latest.length ? 'Sửa báo giá' : actions[key]}
                  </button>
                ))}
              </div>
            )}
            {!archived && choice && (
              <form
                key={data.version + '-' + choice}
                onChange={() => {
                  dirty.current = true;
                }}
                onSubmit={save}
                data-action={choice}
              >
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
                      Đã chi {money(data.commission!)} cho người phụ trách
                    </label>
                  </>
                )}
                {choice === 'share_quote' && (
                  <p>
                    {data.share_until
                      ? 'Liên kết trước hết hạn lúc ' +
                        date(data.share_until) +
                        '. Tạo lại sẽ thu hồi liên kết đó.'
                      : 'Khách xem giá và phản hồi một lần trong 7 ngày qua liên kết riêng.'}
                  </p>
                )}
                {['schedule', 'reschedule'].includes(choice) && (
                  <label>
                    Ngày giờ hẹn
                    <input
                      required
                      name="appointment"
                      type="datetime-local"
                      min={localTime(new Date().toISOString())}
                      defaultValue={data.appointment ? localTime(data.appointment) : undefined}
                    />
                  </label>
                )}
                {[
                  'schedule',
                  ...appointmentActions,
                  'submit',
                  'revise',
                  'lost',
                  'resolved',
                  'close_callback',
                ].includes(choice) && (
                  <label>
                    {['schedule', 'reschedule'].includes(choice)
                      ? 'Việc cần làm'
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
                        <label>
                          Vật tư {i + 1}
                          <input
                            required
                            maxLength={200}
                            value={l.name}
                            onChange={(e) => changeLine(i, { name: e.target.value })}
                          />
                        </label>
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
                          Đơn giá (đ)
                          <input
                            required
                            type="number"
                            min="1"
                            value={l.price || ''}
                            onChange={(e) => changeLine(i, { price: Number(e.target.value) })}
                          />
                        </label>
                        {lines.length > 1 && (
                          <button type="button" onClick={() => setLines(lines.filter((_, n) => n !== i))}>
                            Bỏ dòng {i + 1}
                          </button>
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
                    <b>Tạm tính {money(lines.reduce((sum, l) => sum + l.quantity * l.price, 0))}</b>
                  </>
                )}
                {choice === 'order' && (
                  <>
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
                {choice === 'lost' && (
                  <label>
                    Ảnh phản hồi của khách (nếu có, tối đa 3 MB)
                    <input type="file" name="proof" accept="image/jpeg,image/png,image/webp" />
                  </label>
                )}
                {choice === 'submit' && (
                  <label>
                    Ảnh minh chứng giao và thu tiền (tối đa 3 MB)
                    <input type="file" required name="proof" accept="image/jpeg,image/png,image/webp" />
                  </label>
                )}
                {choice === 'approve' && (
                  <>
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
                    <label className={styles.check}>
                      <input required type="checkbox" />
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
                {choice === 'invite' && <p>Liên kết có hiệu lực 7 ngày. Tạo lại sẽ thu hồi lời mời trước.</p>}
                <button
                  type="submit"
                  disabled={
                    stale ||
                    writeGate.busy ||
                    busy ||
                    (choice === 'approve' && !proof) ||
                    (choice === 'order' && !data.assigned)
                  }
                >
                  {busy ? 'Đang lưu…' : label[choice]}
                </button>
              </form>
            )}
            {url && !stale && (
              <>
                <label>
                  Liên kết gửi khách qua Zalo hoặc email
                  <input readOnly value={url} onFocus={(e) => e.target.select()} />
                </label>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(url);
                      setNotice('Đã sao chép liên kết.');
                    } catch {
                      setError('Chọn và sao chép liên kết trong ô phía trên.');
                    }
                  }}
                >
                  Sao chép liên kết
                </button>
              </>
            )}
            {data.entries.length > 0 && (
              <details>
                <summary>Lịch sử chăm sóc ({data.entries.length})</summary>
                <ol className={styles.history}>
                  {data.entries.map((e) => (
                    <li key={e.id}>
                      <b>
                        {label[e.action]}
                        {e.action === 'quote' ? ' · BG-' + e.id : ''}
                      </b>
                      <small>
                        {' '}
                        · {e.actor || 'Khách hàng'} · {date(e.created_at)}
                      </small>
                      <p>
                        {e.details.note} {e.details.previous && date(e.details.previous)}{' '}
                        {e.details.previous && e.details.appointment && '→'}{' '}
                        {e.details.appointment && date(e.details.appointment)}
                      </p>
                      {e.details.receipt && (
                        <p>
                          Phiếu {e.details.receipt} · {money(e.details.commission!)}
                        </p>
                      )}
                      {e.details.lines?.map((l, i) => (
                        <p key={i}>
                          {l.name} · {l.quantity} × {money(l.price)}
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
            {image && (
              <div>
                <button type="button" onClick={() => setImage('')}>
                  Đóng ảnh
                </button>
                <img src={image} alt="Minh chứng trong lịch sử" />
              </div>
            )}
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
