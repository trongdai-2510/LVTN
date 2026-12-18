'use client';
import Link from 'next/link';
import { useCustomerLink } from '@/components/layout/customerLink';
import { useEffect, useState, type FormEvent } from 'react';
type Quote = {
  number: string;
  issued: string;
  expires: string;
  total: number;
  net?: number;
  taxes?: Record<string, number>;
  lines: {
    name: string;
    quantity: number;
    price: number;
    rate?: number;
    gross?: number;
    price_basis?: 'net' | 'gross';
  }[];
};
const money = (n: number) => n.toLocaleString('vi-VN') + ' đ';
const date = (s: string) => new Date(s).toLocaleDateString('vi-VN');
const choices = { accept: 'Đồng ý báo giá', change: 'Cần điều chỉnh', decline: 'Chưa có nhu cầu' };
const closed = 'Báo giá này đã đóng hoặc hết hạn. Vui lòng mở bản mới nhất hoặc liên hệ nhân viên phụ trách.';
const connectionError = 'Chưa kết nối được với Song Thanh. Vui lòng thử lại.';
const received = 'Song Thanh đã nhận phản hồi của anh/chị. Anh/chị không cần gửi lại.';
async function send(route: string, body: Record<string, string>) {
  const endpoint =
    (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '') +
    '/public/service-feedback/';
  const res = await fetch(endpoint + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  if (res.status === 409) throw Error(received);
  if (res.status === 404) throw Error(closed);
  if (!res.ok) throw Error(connectionError);
  return (await res.json()).data;
}
export function QuoteResponse() {
  const { token, visit } = useCustomerLink();
  if (token === null) return null;
  if (!token) {
    return (
      <section className="space-y-3 bg-white p-8 text-center">
        <h1 className="text-2xl font-semibold text-secondary">Phản hồi báo giá</h1>
        <p>Vui lòng mở liên kết trong email hoặc tin nhắn báo giá của Song Thanh.</p>
        <Link href="/lien-he#gui-yeu-cau" className="inline-block font-semibold text-primaryStrong hover:underline">
          Yêu cầu gửi lại báo giá
        </Link>
      </section>
    );
  }
  return <QuoteForm key={token} token={token} visit={visit} />;
}
function QuoteForm({ token, visit }: { token: string; visit: number }) {
  const preview = new URLSearchParams(window.location.search).get('preview') === '1';
  const demo = /^demo-\d{13}$/.test(token);
  const [quote, setQuote] = useState<Quote | null>(null),
    [error, setError] = useState(''),
    [choice, setChoice] = useState(''),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false);

  const locked = error === received || error === closed;
  useEffect(() => {
    if (done || locked) return;
    let active = true;
    send('quote', { token })
      .then((data) => {
        if (active) {
          setQuote(data);
          setError((previous) => (previous === connectionError ? '' : previous));
        }
      })
      .catch((err) => {
        if (active) {
          if ([closed, received].includes(err.message)) setQuote(null);
          setError([closed, received].includes(err.message) ? err.message : connectionError);
        }
      });
    return () => {
      active = false;
    };
  }, [token, visit, done, locked]);
  async function respond(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !choice || done || preview) return;
    const note = String(new FormData(e.currentTarget).get('note') ?? '').trim();
    if (choice === 'change' && !note) return setError('Vui lòng ghi nội dung cần điều chỉnh.');
    setBusy(true);
    setError('');
    try {
      if (!demo) await send('respond', { token, response: choice, note });
      setDone(true);
    } catch (err) {
      if (err instanceof Error && [received, closed].includes(err.message)) setQuote(null);
      setError(err instanceof Error ? err.message : 'Chưa gửi được phản hồi.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="border-y border-slate-200 bg-white text-slate-900 sm:border sm:shadow-sm print:border-0 print:shadow-none">
      <header className="mx-5 flex flex-wrap items-center justify-between gap-3 border-b-2 border-[#123f69] py-5 sm:mx-9 sm:py-7">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-[.13em] text-[#33628a]">
            Song Thanh / Kinh doanh {demo && ' · Bản thử'}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {error === received
              ? 'Đã nhận phản hồi'
              : done
                ? demo
                  ? 'Đã thử phản hồi'
                  : 'Đã gửi phản hồi'
                : 'Báo giá vật tư'}
          </h1>
        </div>
        {quote && (
          <div className="text-right text-sm text-slate-600">
            <b className="block text-base text-[#123f69]">BG-{quote.number}</b>
            {date(quote.issued)}
          </div>
        )}
      </header>
      <div className="space-y-5 p-5 sm:px-9 sm:pb-8">
        {done ? (
          <p>
            {demo
              ? 'Đây là báo giá mẫu. Không có đơn hàng nào được tạo.'
              : choice === 'accept'
                ? 'Cảm ơn anh/chị. Nhân viên sẽ liên hệ xác nhận số lượng và giao hàng.'
                : choice === 'change'
                  ? 'Nhân viên đã nhận yêu cầu điều chỉnh báo giá.'
                  : 'Cảm ơn anh/chị đã dành thời gian phản hồi.'}
          </p>
        ) : quote ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
              <span>
                Hiệu lực đến{' '}
                {new Date(quote.expires).toLocaleString('vi-VN', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                  timeZone: 'Asia/Ho_Chi_Minh',
                })}{' '}
                (VN)
              </span>
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-10 font-semibold text-[#115486] underline underline-offset-4 print:hidden"
              >
                In hoặc lưu PDF
              </button>
            </div>
            <table className="w-full table-fixed text-left text-sm tabular-nums">
              <thead className="border-y border-slate-200 bg-slate-50 text-xs text-slate-600">
                <tr>
                  <th className="w-[40%] py-3 pl-2 sm:w-[34%]">Vật tư</th>
                  <th className="hidden text-right sm:table-cell">SL</th>
                  <th className="hidden text-right sm:table-cell">Đơn giá</th>
                  {quote.taxes && <th className="w-[17%] text-right sm:w-[12%]">GTGT</th>}
                  <th className="pr-2 text-right sm:w-[24%]">Thành tiền</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {quote.lines.map((l, i) => (
                  <tr key={i}>
                    <th className="py-4 pl-2 font-medium [overflow-wrap:anywhere]">
                      {l.name}
                      <span className="mt-1 block text-xs font-normal text-slate-600 sm:hidden">
                        {l.quantity} × {money(l.price)}
                        {l.rate != null && (
                          <small className="block font-normal text-slate-600">
                            {l.price_basis === 'net' ? 'trước thuế' : 'gồm thuế'}
                          </small>
                        )}
                      </span>
                    </th>
                    <td className="hidden text-right sm:table-cell">{l.quantity}</td>
                    <td className="hidden text-right sm:table-cell">
                      {money(l.price)}
                      {l.rate != null && (
                        <small className="block font-normal text-slate-600">
                          {l.price_basis === 'net' ? 'trước thuế' : 'gồm thuế'}
                        </small>
                      )}
                    </td>
                    {quote.taxes && <td className="text-right">{l.rate}%</td>}
                    <td className="pr-2 text-right font-medium [overflow-wrap:anywhere]">
                      {money(l.gross ?? l.price * l.quantity)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {quote.taxes && (
              <p className="border-t border-slate-200 pt-2 text-xs text-slate-600">
                Thành tiền đã gồm thuế GTGT.
              </p>
            )}
            <dl className="ml-auto grid max-w-sm gap-2 text-sm tabular-nums">
              {quote.net != null && (
                <div className="flex justify-between">
                  <dt>Tiền hàng trước thuế</dt>
                  <dd>{money(quote.net)}</dd>
                </div>
              )}
              {Object.entries(quote.taxes ?? {}).map(([rate, value]) => (
                <div key={rate} className="flex justify-between">
                  <dt>Thuế GTGT {rate}%</dt>
                  <dd>{money(value)}</dd>
                </div>
              ))}
              <div className="flex flex-wrap justify-between gap-2 border-t border-slate-300 py-3 text-lg font-semibold text-[#103b65]">
                <dt>Tổng thanh toán</dt>
                <dd>{money(quote.total)}</dd>
              </div>
            </dl>
            {preview ? (
              <p className="font-medium text-blue-800 print:hidden">
                Xem trước · Chỉ khách hàng gửi phản hồi
              </p>
            ) : (
              <form
                onSubmit={respond}
                className="space-y-4 border-t border-dashed border-slate-300 pt-5 print:hidden"
              >
                <fieldset disabled={busy}>
                  <legend className="mb-3 font-semibold">Anh/chị muốn phản hồi thế nào?</legend>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {Object.entries(choices).map(([v, name]) => (
                      <label
                        className={
                          'flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-3 text-sm font-semibold ' +
                          (choice === v ? 'border-blue-700 bg-blue-50 text-blue-900' : 'border-slate-300')
                        }
                        key={v}
                      >
                        <input
                          required
                          type="radio"
                          name="response"
                          checked={choice === v}
                          onChange={() => setChoice(v)}
                          value={v}
                        />
                        {name}
                      </label>
                    ))}
                  </div>
                </fieldset>
                {choice && (
                  <label className="block text-sm font-semibold">
                    {choice === 'change' ? 'Nội dung cần điều chỉnh' : 'Ghi chú (nếu có)'}
                    <textarea
                      required={choice === 'change'}
                      maxLength={1000}
                      name="note"
                      rows={2}
                      className="mt-2 block w-full rounded-lg border border-slate-300 p-3 font-normal"
                    />
                  </label>
                )}
                <p className="text-sm text-slate-600">
                  {demo
                    ? 'Bản thử không lưu phản hồi.'
                    : 'Anh/chị chỉ cần phản hồi một lần. Nhân viên sẽ liên hệ trước khi lên đơn.'}
                </p>
                <button
                  disabled={busy || !choice}
                  className="w-full rounded-md bg-[#0e507f] px-6 py-3 font-semibold text-white disabled:opacity-50"
                >
                  {busy ? 'Đang gửi…' : demo ? 'Thử gửi phản hồi' : 'Gửi phản hồi'}
                </button>
              </form>
            )}
          </>
        ) : !error ? (
          <p role="status">Đang tải báo giá…</p>
        ) : null}
        {error && (
          <p role="status" className={error === received ? 'text-emerald-800' : 'text-red-800'}>
            {error}
            {error === closed && (
              <Link href="/lien-he#gui-yeu-cau" className="mt-3 block font-semibold text-primaryStrong underline underline-offset-4">
                Liên hệ Song Thanh
              </Link>
            )}
          </p>
        )}
      </div>
    </section>
  );
}
