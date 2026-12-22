import { CustomerMail } from './CustomerMail';
import { PaymentAmountInput } from '@/components/form/PriceInput';
import { useState, type FormEvent } from 'react';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { money } from './SalesSettings';
import css from './sales.module.css';
type Item = {
  id: number;
  name: string;
  quantity: number;
  price: string;
  price_basis?: 'net' | 'gross';
  net: string;
  returned: number;
  rate: number;
};
type Part = { item_id: number; requested: number; received?: number; accepted?: number };
type Case = {
  id: number;
  approved_at?: string;
  status: string;
  kind: string;
  created_by: string;
  reason: string;
  parts: Part[];
  invoice?: string;
  correction?: string;
  settlement?: string;
  replacement?: string;
  replacement_total?: string;
  gross?: string;
  net?: string;
  adjustment?: string;
  format?: string;
  reconciled_at?: string;
};
export type Ledger = {
  replacements: { id: string; order_ref: string; total: string }[];
  current_bp: number;
  preview?: { net: number; gross: number; bp: number; due: number; adjustment: number };
  items: Item[];
  cases: Case[];
  bp: number;
  expected: number;
  hold_days: number;
  retier: boolean;
};
export const returnLabels: Record<string, string> = {
  return_request: 'Đề nghị đổi trả',
  return_accept: 'Đồng ý nhận kiểm tra',
  return_reject: 'Từ chối tiếp nhận',
  return_inspect: 'Ghi kết quả kiểm tra',
  return_approve: 'Duyệt kết quả',
  return_recheck: 'Yêu cầu kiểm tra lại',
  return_invoice: 'Lưu chứng từ điều chỉnh',
  return_settle: 'Xác nhận hoàn tiền',
  return_finish: 'Hoàn tất bàn giao',
  return_reconcile: 'Ghi nhận đối soát hoa hồng',
};
export const statuses: Record<string, string> = {
  requested: 'Chờ duyệt tiếp nhận',
  receiving: 'Chờ kiểm hàng',
  inspected: 'Chờ duyệt kết quả',
  handover: 'Chờ giao lại hàng',
  settling: 'Chờ đối soát',
  closed: 'Đã hoàn tất',
  rejected: 'Không chấp nhận',
};
const kinds: Record<string, string> = {
  refund: 'Trả hàng, hoàn tiền',
  exchange: 'Đổi cùng giá trị',
  replace: 'Đổi khác giá trị · lập đơn thay thế',
};
const proofLabels: Record<string, string> = {
  return_request: 'Ảnh đề nghị',
  return_inspect: 'Ảnh kiểm hàng',
  return_settle: 'Ảnh thanh toán',
  return_finish: 'Ảnh bàn giao',
  return_reconcile: 'Ảnh đối soát',
};
export function ReturnPanel({
  book,
  customerMail,
  path,
  version,
  manager,
  actor,
  paid,
  refresh,
  disabled,
  proofs,
  openProof,
}: {
  book: Ledger;
  customerMail: boolean;
  path: string;
  version: number;
  manager: boolean;
  actor: string;
  paid?: string;
  proofs: { id: string; action: string; details: { return_id?: number; proof?: boolean; note?: string } }[];
  openProof: (id: string) => void;
  refresh: () => Promise<void>;
  disabled: boolean;
}) {
  const [choice, select] = useState(''),
    [busy, wait] = useState(false),
    [error, message] = useState('');
  const evidence = new Map<number, { id: string; label: string; note?: string }[]>();
  // Entries arrive newest first. Number inspections within each return in chronological order.
  for (const { id, action, details } of proofs.slice().reverse()) {
    if (!details.proof || !details.return_id) continue;
    const group = evidence.get(details.return_id) ?? [];
    group.push({ id, label: proofLabels[action] ?? returnLabels[action], note: details.note });
    evidence.set(details.return_id, group);
  }
  for (const group of evidence.values()) {
    const inspections = group.filter(p => p.label === proofLabels.return_inspect);
    if (inspections.length > 1) inspections.forEach((p, i) => { p.label += ' lần ' + (i + 1); });
  }
  const outstanding = book.cases.find(
    (c) =>
      c.status === 'closed' &&
      paid &&
      c.approved_at &&
      Date.parse(c.approved_at) > Date.parse(paid) &&
      Number(c.adjustment) > 0 &&
      !c.reconciled_at,
  );
  const r = book.cases.find((c) => !['closed', 'rejected'].includes(c.status));

  const [replacement, pick] = useState('');
  const target = book.replacements?.find((o) => o.order_ref === replacement);
  const delta = Number(target?.total) - Number(r?.gross);
  const settlingExchange = choice === 'return_settle' && r?.kind === 'replace';
  const reconciling = choice === 'return_reconcile';
  let expected: string | number | undefined;
  if (reconciling) expected = outstanding?.adjustment;
  if (choice === 'return_settle') expected = settlingExchange ? target && Math.abs(delta) : r?.gross;
  const independent = manager && r?.created_by !== actor;
  const can = r
    ? (
        {
          requested: independent ? ['return_accept', 'return_reject'] : [],
          receiving: manager ? [] : ['return_inspect'],
          inspected: independent ? ['return_approve', 'return_recheck'] : [],
          handover: independent ? ['return_finish'] : [],
          settling: independent
            ? [
                ...(!r.invoice ? ['return_invoice'] : []),
                ...(!r.settlement && (r.kind !== 'replace' || r.invoice) ? ['return_settle'] : []),
                ...(r.invoice && r.settlement ? ['return_finish'] : []),
              ]
            : [],
        } as Record<string, string[]>
      )[r.status]
    : manager
      ? outstanding
        ? ['return_reconcile']
        : []
      : book.items.some((i) => i.quantity > i.returned)
        ? ['return_request']
        : [];
  const handover =
    !!r &&
    (r.kind === 'replace' ||
      r.status === 'handover' ||
      r.parts.some((p) => Number(p.received) > Number(p.accepted)));
  const image =
    ['return_reconcile', 'return_request', 'return_inspect', 'return_settle'].includes(choice) ||
    (choice === 'return_finish' && handover);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    const form = new FormData(event.currentTarget);
    if (choice === 'return_inspect') {
      const received = form.getAll('received').map(Number);
      if (form.getAll('accepted').some((n, i) => Number(n) > received[i])) {
        message('Số lượng đủ điều kiện không thể vượt số lượng thực nhận.');
        return;
      }
    }
    if (expected != null && form.get('actual') !== String(expected)) {
      message('Số tiền trên chứng từ chưa khớp. Cần đối chiếu ' + money(expected) + '.');
      return;
    }
    if (settlingExchange) {
      if (!target) return;
      form.delete('actual');
      form.set('difference', String(delta));
    }
    form.set('version', String(version));
    form.set('action', choice);
    form.set('return_id', String(r?.id ?? outstanding?.id));
    for (const name of ['quantities', 'received', 'accepted'])
      if (form.has(name)) form.set(name, JSON.stringify(form.getAll(name).map(Number)));
    message('');
    wait(true);
    try {
      await apiClient.postForm(path, form);
      select('');
      await refresh();
    } catch (e) {
      message(e instanceof ApiClientError ? e.serverMessage : 'Chưa lưu được phiếu.');
    } finally {
      wait(false);
    }
  }
  async function download(id: number) {
    try {
      const d = await apiClient.get<{ content: string; format: string }>(path + '/document/' + id);
      const a = document.createElement('a');
      a.href = 'data:application/octet-stream;base64,' + d.content;
      a.download = 'dieu-chinh-' + id + '.' + d.format;
      a.click();
    } catch {
      message('Không tải được chứng từ.');
    }
  }
  return (
    <section className={css.ledger} aria-label="Đổi trả">
      <div className={css.row}>
        <h3>Đổi trả</h3>
        {r && <small>{r.status === 'receiving' ? 'Nhân viên kiểm hàng' : 'Quản lý xử lý'}</small>}
      </div>
      {book.cases.map((c) => (
        <article key={c.id}>
          <b>
            DT-{c.id} · {kinds[c.kind]} · {statuses[c.status]}
          </b>
          <p>{c.reason}</p>
          {c.parts.map((p) => (
            <small key={p.item_id}>
              {book.items.find((i) => i.id === p.item_id)?.name} · Yêu cầu {p.requested}
              {p.received != null &&
                ' · Đã nhận ' +
                  p.received +
                  ' · Chấp nhận ' +
                  p.accepted}
              {Number(p.received) > Number(p.accepted) &&
                ' · Trả lại khách ' + (Number(p.received) - Number(p.accepted))}
            </small>
          ))}
          {c.gross != null && Number(c.gross) === 0 && (
            <p>Giữ nguyên doanh số và hoa hồng</p>
          )}
          {Number(c.gross) > 0 && (
            <p>
              Giảm {money(c.net!)} tiền hàng + {money(Number(c.gross) - Number(c.net))} GTGT · Giảm hoa hồng{' '}
              {money(c.adjustment!)}
            </p>
          )}
          {c.invoice && (
            <small>
              Hóa đơn {c.invoice} → {c.correction}{' '}
              {manager && (
                <button type="button" onClick={() => download(c.id)}>
                  Tải {c.format?.toUpperCase()}
                </button>
              )}
            </small>
          )}
          {c.settlement && (
            <small>
              {c.replacement ? (
                <>
                  Đơn thay thế {c.replacement} · {money(c.replacement_total!)}
                  <br />
                  Phiếu {c.settlement} ·{' '}
                  {Number(c.replacement_total) > Number(c.gross) ? 'Thu thêm' : 'Hoàn khách'}{' '}
                  <strong>{money(Math.abs(Number(c.replacement_total) - Number(c.gross)))}</strong>
                </>
              ) : (
                <>
                  Phiếu {c.settlement} · Hoàn khách <strong>{money(c.gross!)}</strong>
                </>
              )}
            </small>
          )}
          <div className={css.evidence}>
            {evidence.get(c.id)?.map((p) => (
              <button key={p.id} type="button" title={p.note} onClick={() => openProof(p.id)}>
                {p.label}
              </button>
            ))}
          </div>
          {customerMail && c.status === 'closed' && (
            <CustomerMail path={path} returnId={c.id} disabled={disabled} />
          )}
          {paid &&
            c.approved_at &&
            Date.parse(c.approved_at) > Date.parse(paid) &&
            Number(c.adjustment) > 0 && (
              <strong className={c.reconciled_at ? css.settled : css.pending}>
                {c.reconciled_at ? 'Đã đối soát' : 'Cần đối soát'} chênh lệch {money(c.adjustment!)}
              </strong>
            )}
        </article>
      ))}
      {book.preview && (
        <div className={css.summary}>
          <div>
            {book.preview.gross > 0 ? (
              <>
                Dự kiến hoàn hoặc đối trừ <strong>{money(book.preview.gross)}</strong>
                <small>Tiền hàng {money(book.preview.net)} · GTGT {money(book.preview.gross - book.preview.net)}</small>
              </>
            ) : r?.parts.some(p => Number(p.accepted) > 0) ? 'Đổi ngang giá' : 'Không có hàng đủ điều kiện'}
          </div>
          <div>
            Hoa hồng còn {book.preview.bp / 100}% · <strong>{money(book.preview.due)}</strong>
            <small>
              Giảm {money(book.preview.adjustment)} · {book.retier ? 'Xét lại bậc' : 'Giữ tỷ lệ ban đầu'}
            </small>
          </div>
        </div>
      )}

      {!disabled && (
        <div className={css.row}>
          {can
            .filter((a) => a !== choice)
            .map((a) => (
              <button
                key={a}
                type="button"
                disabled={busy}
                aria-pressed={choice === a}
                onClick={() => {
                  pick('');
                  select(choice === a ? '' : a);
                  message('');
                }}
              >
                {a === 'return_settle' && r?.kind === 'replace'
                  ? 'Đối trừ với đơn thay thế'
                  : returnLabels[a]}
              </button>
            ))}
        </div>
      )}
      {choice && !disabled && (
        <button type="button" onClick={() => select('')}>
          Hủy thao tác
        </button>
      )}
      {choice && !disabled && (
        <form key={choice} onSubmit={save}>
          {reconciling && outstanding && (
            <strong>DT-{outstanding.id} · Hoa hồng cần đối soát {money(outstanding.adjustment!)}</strong>
          )}
          {choice === 'return_request' && (
            <>
              <label>
                Phương án
                <select name="kind">
                  {Object.entries(kinds).map(([v, s]) => (
                    <option value={v} key={v}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              {book.items.map((i) => (
                <label key={i.id}>
                  {i.name} · {money(i.price)} {i.price_basis === 'net' ? 'trước thuế' : 'gồm thuế'} · GTGT{' '}
                  {i.rate}% · Còn {i.quantity - i.returned}
                  <input
                    type="number"
                    required
                    name="quantities"
                    defaultValue={0}
                    min={0}
                    max={i.quantity - i.returned}
                  />
                </label>
              ))}
            </>
          )}
          {choice === 'return_inspect' &&
            r?.parts.map((p) => (
              <div key={p.item_id}>
                <b>
                  {book.items.find((i) => i.id === p.item_id)?.name} · Yêu cầu {p.requested}
                </b>
                <div className={css.row}>
                  <label>
                    Thực nhận
                    <input required type="number" name="received" min={0} max={p.requested} />
                  </label>
                  <label>
                    Đủ điều kiện
                    <input required type="number" name="accepted" min={0} max={p.requested} />
                  </label>
                </div>
              </div>
            ))}
          {choice === 'return_invoice' && (
            <>
              <label>
                Số hóa đơn gốc
                <input required name="invoice" />
              </label>
              <label>
                Số chứng từ điều chỉnh
                <input required name="reference" />
              </label>
              <label>
                Chứng từ PDF hoặc XML
                <input type="file" required accept=".pdf,.xml" name="proof" />
              </label>
            </>
          )}
          {choice === 'return_settle' && (
            <>
              <strong>Giá trị hàng trả {money(r!.gross!)}</strong>
              {r?.kind === 'replace' && (
                <>
                  <label>
                    Đơn thay thế của cùng khách
                    <select
                      aria-label="Đơn thay thế của cùng khách"
                      required
                      name="replacement"
                      value={replacement}
                      onChange={(e) => {
                        pick(e.target.value);
                        message('');
                      }}
                    >
                      <option value="">Chọn đơn đã duyệt</option>
                      {book.replacements.map((o) => (
                        <option key={o.id} value={o.order_ref}>
                          {o.order_ref} · {money(o.total)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!book.replacements.length && (
                    <p>
                      Chưa có đơn khác giá hợp lệ. Lập và duyệt đơn mới cho cùng khách sau khi mở phiếu đổi,
                      rồi tải lại.
                    </p>
                  )}
                  {target && (
                    <div className={css.summary} key={target.id}>
                      <div aria-live="polite">
                        <small>
                          Đơn mới {money(target.total)} − hàng trả {money(r.gross!)}
                        </small>
                        <strong>
                          {delta > 0 ? 'Thu thêm' : 'Hoàn khách'} {money(Math.abs(delta))}
                        </strong>
                      </div>
                    </div>
                  )}
                </>
              )}
              <label>
                {settlingExchange ? 'Mã chứng từ chênh lệch' : 'Mã phiếu hoàn tiền'}
                <input name="reference" required />
              </label>
            </>
          )}
          {expected != null && (
            <label key={target?.id ?? outstanding?.id ?? r?.id}>
              {reconciling ? 'Đã đối soát (đ)' : settlingExchange && delta > 0 ? 'Đã thu thêm (đ)' : 'Đã hoàn khách (đ)'}
              <PaymentAmountInput onChange={() => message('')} />
            </label>
          )}
          {image && (
            <label>
              {choice === 'return_finish' ? 'Ảnh bàn giao hàng' : 'Ảnh minh chứng'} · tối đa 3 MB
              <input name="proof" required type="file" accept="image/png,image/jpeg,image/webp" />
            </label>
          )}
          <label>
            {choice === 'return_request'
              ? 'Lý do và tình trạng hàng'
              : choice === 'return_inspect'
                ? 'Biên bản kiểm tra và lý do từ chối (nếu có)'
                : 'Kết quả xác nhận'}
            <textarea name="note" rows={2} required maxLength={1000} />
          </label>
          <button disabled={busy || (settlingExchange && !target)} type="submit">
            {busy ? 'Đang lưu…' : settlingExchange ? 'Xác nhận đối trừ' : returnLabels[choice]}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
