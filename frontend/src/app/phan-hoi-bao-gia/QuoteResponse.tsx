'use client';
import { useEffect, useState, type FormEvent } from 'react';
type Quote = {
  number: string;
  issued: string;
  expires: string;
  total: number;
  lines: { name: string; quantity: number; price: number }[];
};
const money = (n: number) => n.toLocaleString('vi-VN') + ' đ';
const date = (s: string) => new Date(s).toLocaleDateString('vi-VN');
const choices = { accept: 'Đồng ý báo giá', change: 'Cần điều chỉnh', decline: 'Chưa có nhu cầu' };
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
  if (!res.ok)
    throw Error(
      res.status === 404
        ? 'Liên kết đã hết hạn, đã được sử dụng hoặc báo giá đã thay đổi. Vui lòng liên hệ nhân viên để nhận bản mới.'
        : 'Chưa kết nối được với Song Thanh. Vui lòng thử lại.',
    );
  return (await res.json()).data;
}
export function QuoteResponse() {
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => {
    const sync = () => setLink(window.location.hash.slice(1));
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  return link === null ? null : <QuoteForm key={link} token={link} />;
}
function QuoteForm({ token }: { token: string }) {
  const [quote, setQuote] = useState<Quote | null>(null),
    [error, setError] = useState(''),
    [choice, setChoice] = useState(''),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false);

  useEffect(() => {
    let active = true;
    send('quote', { token })
      .then((data) => {
        if (active) setQuote(data);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [token]);
  async function respond(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !choice) return;
    const note = String(new FormData(e.currentTarget).get('note') ?? '').trim();
    if (choice === 'change' && !note) return setError('Vui lòng ghi nội dung cần điều chỉnh.');
    setBusy(true);
    setError('');
    try {
      await send('respond', { token, response: choice, note });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chưa gửi được phản hồi.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-sm">
      <header className="bg-[#113861] p-6 text-white sm:px-8">
        <p className="text-sm font-semibold text-sky-100">SONG THANH · Thiết bị điện và chiếu sáng</p>
        <h1 className="mt-2 text-2xl font-semibold text-white">
          {done ? 'Đã gửi phản hồi' : 'Báo giá vật tư'}
        </h1>
      </header>
      <div className="space-y-5 p-5 sm:p-8">
        {done ? (
          <p>
            {choice === 'accept'
              ? 'Cảm ơn anh/chị. Nhân viên sẽ liên hệ xác nhận số lượng và giao hàng.'
              : choice === 'change'
                ? 'Nhân viên đã nhận yêu cầu điều chỉnh báo giá.'
                : 'Cảm ơn anh/chị đã dành thời gian phản hồi.'}
          </p>
        ) : quote ? (
          <>
            <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-600">
              <span>
                BG-{quote.number} · {date(quote.issued)}
              </span>
              <span>Phản hồi đến {date(quote.expires)}</span>
            </div>
            <ul className="divide-y divide-slate-200">
              {quote.lines.map((l, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <strong>{l.name}</strong>
                    <p className="mt-1 text-sm text-slate-600">
                      {l.quantity} × {money(l.price)}
                    </p>
                  </div>
                  <b>{money(l.price * l.quantity)}</b>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap justify-between gap-2 rounded-lg bg-sky-50 p-4 text-lg font-bold text-sky-950">
              <span>Tổng báo giá</span>
              {money(quote.total)}
            </div>
            <form onSubmit={respond} className="space-y-4">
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
              <label className="block text-sm font-semibold">
                {choice === 'change' ? 'Nội dung cần điều chỉnh' : 'Ghi chú (nếu có)'}
                <textarea
                  required={choice === 'change'}
                  maxLength={1000}
                  name="note"
                  rows={3}
                  className="mt-2 block w-full rounded-lg border border-slate-300 p-3 font-normal"
                />
              </label>
              <p className="text-sm text-slate-600">
                Chỉ gửi được một lần. Nhân viên sẽ xác nhận riêng trước khi lên đơn.
              </p>
              <button
                disabled={busy || !choice}
                className="rounded-lg bg-blue-800 px-6 py-3 font-semibold text-white disabled:opacity-50"
              >
                {busy ? 'Đang gửi…' : 'Gửi phản hồi'}
              </button>
            </form>
          </>
        ) : !error ? (
          <p role="status">Đang tải báo giá…</p>
        ) : null}
        {error && (
          <p role="alert" className="text-red-800">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
