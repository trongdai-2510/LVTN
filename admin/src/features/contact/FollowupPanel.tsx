'use client';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiClient, ApiClientError } from '@/lib/api-client';
import type { RequestWriteGate } from './requestWriteGate';
import styles from './followup.module.css';

const label: Record<string, string> = {
  open: 'Đang tiếp nhận',
  quoted: 'Đã báo giá',
  ordered: 'Chờ minh chứng',
  review: 'Chờ đối soát',
  won: 'Đã duyệt hoa hồng',
  resolved: 'Đã giải quyết',
  lost: 'Không chốt',
  callback: 'Cần gọi lại',
  schedule: 'Đặt lịch chăm sóc',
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
  quoted: ['order', 'quote', 'schedule', 'lost'],
  ordered: ['submit', 'lost'],
  review: ['approve', 'revise'],
  won: ['invite'],
  resolved: ['invite'],
  callback: ['close_callback', 'schedule'],
};
type Line = { name: string; quantity: number; price: number };
type Entry = {
  id: string;
  actor: string;
  action: string;
  created_at: string;
  details: {
    proof?: boolean;
    note?: string;
    appointment?: string;
    lines?: Line[];
    total?: number;
    order_ref?: string;
    commission?: number;
  };
};
type State = {
  beneficiary_name?: string;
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
const date = (value: string) => new Date(value).toLocaleString('vi-VN');
const emptyLine = (): Line => ({ name: '', quantity: 1, price: 0 });
export function FollowupPanel({
  source,
  id,
  archived,
  version,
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
  version: unknown;
  defaults?: Line[];
}) {
  const path = '/song-thanh/followup/' + source + '/' + id;
  const [data, setData] = useState<State | null>(null);
  const [action, setAction] = useState(''),
    [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [hidden, setHidden] = useState(false);
  const [rate, setRate] = useState('');
  const [notice, setNotice] = useState(''),
    [url, setUrl] = useState(''),
    [image, setImage] = useState('');
  const load = useCallback(async () => apiClient.get<State>(path), [path]);
  useEffect(() => {
    let active = true;
    setHidden(false);
    setData(null);
    setUrl('');
    setImage('');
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
  }, [load, version]);
  useEffect(() => {
    if (data) onStage(data.version ? data.stage : '');
  }, [data, onStage]);
  if (hidden) return null;
  const latest = data?.latest_lines ?? [];
  const options = (commands[data?.stage ?? ''] ?? []).filter(
    (a) =>
      (a !== 'submit' || data?.can_submit) &&
      (!['approve', 'revise'].includes(a) || data?.manager) &&
      !(a === 'invite' && data?.score),
  );
  const choice = options.includes(action) ? action : options[0];
  function changeLine(index: number, patch: Partial<Line>) {
    setLines((list) => list.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || busy || !choice) return;
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { version: data.version, action: choice };
    for (const key of ['reference', 'note']) if (form.has(key)) body[key] = form.get(key);
    if (choice === 'schedule') {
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
      if (result.token)
        setUrl(
          (process.env.NEXT_PUBLIC_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/$/, '') +
            '/danh-gia-ho-tro#' +
            result.token,
        );
      if (choice !== 'invite') await refresh();
      setData(await load());
      setNotice('Đã lưu thay đổi.');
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
    <section className={styles.panel} aria-label="Theo dõi chăm sóc">
      <div className={styles.head}>
        <h2>Theo dõi chăm sóc</h2>
        <span className={styles.badge}>{label[data?.stage ?? ''] ?? 'Đang tải'}</span>
      </div>
      <div className={styles.body}>
        {data && (
          <>
            <dl>
              {data.appointment && (
                <div>
                  <dt>Lịch hẹn tiếp theo</dt>
                  <dd>
                    {date(data.appointment)} · {data.next_step}
                  </dd>
                </div>
              )}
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
            {data.stage === 'ordered' && !data.can_submit && (
              <p>Chờ {data.beneficiary_name} nộp ảnh giao hàng và thu tiền.</p>
            )}
            {data.entries[0]?.action === 'revise' && (
              <p className={styles.error}>Cần bổ sung · {data.entries[0].details.note}</p>
            )}
            {data.stage === 'review' && (
              <p>Đối chiếu ảnh trong lịch sử chăm sóc với số tiền và mã đơn trước khi duyệt.</p>
            )}
            {!archived && choice && (
              <form key={data.version} onSubmit={save}>
                <label>
                  Thao tác
                  <select
                    value={choice}
                    disabled={writeGate.busy}
                    onChange={(e) => {
                      setAction(e.target.value);
                      if (e.target.value === 'quote')
                        setLines(latest.length ? latest : defaults.length ? defaults : [emptyLine()]);
                    }}
                  >
                    {options.map((a) => (
                      <option key={a} value={a}>
                        {label[a]}
                      </option>
                    ))}
                  </select>
                </label>
                {choice === 'schedule' && (
                  <label>
                    Ngày giờ hẹn
                    <input required name="appointment" type="datetime-local" />
                  </label>
                )}
                {['schedule', 'submit', 'revise', 'lost', 'resolved', 'close_callback'].includes(choice) && (
                  <label>
                    {choice === 'schedule' ? 'Việc cần làm' : 'Nội dung xác nhận'}
                    <textarea required maxLength={1000} name="note" />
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
                          min="0"
                          max={l.quantity}
                          name={'qty' + i}
                        />
                      </label>
                    ))}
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
                  disabled={writeGate.busy || busy || (choice === 'order' && !data.assigned)}
                >
                  {busy ? 'Đang lưu…' : label[choice]}
                </button>
              </form>
            )}
            {url && (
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
                      <b>{label[e.action]}</b>
                      <small>
                        {' '}
                        · {e.actor} · {date(e.created_at)}
                      </small>
                      <p>
                        {e.details.note} {e.details.appointment && date(e.details.appointment)}
                      </p>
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
                <img src={image} alt="Minh chứng giao hàng và thu tiền" />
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
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
