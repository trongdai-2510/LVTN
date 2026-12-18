'use client';
import { useCustomerLink } from '@/components/layout/customerLink';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';

export function FeedbackForm() {
  const { token, visit } = useCustomerLink();
  return token === null ? null : <Rating key={token} token={token} visit={visit} />;
}
function Rating({ token, visit }: { token: string; visit: number }) {
  const demo = token === 'demo';
  const preview = new URLSearchParams(window.location.search).get('preview') === '1';
  const [status, setStatus] = useState(demo ? 'active' : 'loading');
  const endpoint =
    (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '') +
    '/public/service-feedback';
  const [done, setDone] = useState(false);
  const locked = status === 'received' || status === 'expired';
  useEffect(() => {
    if (!token || demo || done || locked) return;
    const controller = new AbortController();
    fetch(endpoint + '/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
      signal: controller.signal,
    })
      .then((res) =>
        setStatus(
          res.ok ? 'active' : res.status === 409 ? 'received' : res.status === 404 ? 'expired' : 'error',
        ),
      )
      .catch(() => {
        if (!controller.signal.aborted) setStatus((prev) => (prev === 'active' ? prev : 'error'));
      });
    return () => controller.abort();
  }, [token, demo, endpoint, visit, done, locked]);
  const [score, setScore] = useState(0),
    [callBack, setCallBack] = useState(false);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!score || busy || preview) return;
    const form = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      if (demo) {
        setDone(true);
        return;
      }
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          score,
          callback: form.get('callback') === 'yes',
          comment: form.get('comment'),
        }),
      });
      if (response.status === 409) return setStatus('received');
      if (response.status === 404) return setStatus('expired');
      if (!response.ok) throw Error('Chưa gửi được phản hồi. Vui lòng thử lại.');
      setCallBack(score <= 3 || form.get('callback') === 'yes');
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chưa gửi được phản hồi.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="border-y border-slate-200 bg-white px-5 py-8 text-slate-900 sm:border sm:px-10 sm:shadow-sm">
      <header className="mb-6 text-center">
        <p className="mb-3 text-xs font-semibold uppercase tracking-[.14em] text-[#215982]">
          Song Thanh / Chăm sóc khách hàng {demo && ' · Bản thử'}
        </p>
        <h1 className="mx-auto max-w-sm text-2xl font-semibold leading-snug tracking-tight">
          {done || status === 'received'
            ? 'Cảm ơn anh/chị đã phản hồi'
            : 'Anh/chị thấy lần hỗ trợ này thế nào?'}
        </h1>
      </header>
      <div>
        {done ? (
          <div role="status" className="grid gap-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-semibold text-emerald-800">
                <svg aria-hidden className="h-7 w-7" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="12" r="11" fill="#d1fae5" />
                  <path
                    d="m7 12 3 3 7-7"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {demo ? 'Đã thử' : 'Đã ghi nhận'} {score}/5 sao
              </div>
              <span aria-hidden className="text-2xl tracking-widest text-amber-500">
                {'★'.repeat(score)}
                <span className="text-slate-300">{'★'.repeat(5 - score)}</span>
              </span>
            </div>
            {callBack && (
              <p className="rounded-lg bg-sky-50 p-4 text-[#164c80]">
                Song Thanh đã chuyển phản hồi đến bộ phận chăm sóc khách hàng để liên hệ lại với anh/chị.
              </p>
            )}
            <Link href="/" className="rounded-md bg-[#0e507f] px-5 py-3 text-center font-semibold text-white">
              Về trang chủ Song Thanh
            </Link>
          </div>
        ) : !token ? (
          <p className="text-center">
            Vui lòng mở liên kết riêng trong lời mời đánh giá.
            <Link href="/lien-he#gui-yeu-cau" className="mt-3 block font-semibold text-primaryStrong hover:underline">
              Liên hệ Song Thanh
            </Link>
          </p>
        ) : status !== 'active' ? (
          <p role="status" className="text-center">
            {status === 'received'
              ? 'Song Thanh đã nhận đánh giá của anh/chị. Anh/chị không cần gửi lại.'
              : status === 'expired'
                ? 'Lời mời đã hết hạn. Vui lòng liên hệ nhân viên phụ trách.'
                : status === 'error'
                  ? 'Chưa thể kiểm tra lời mời. Vui lòng tải lại trang.'
                  : 'Đang kiểm tra lời mời…'}
            {status === 'expired' && (
              <Link href="/lien-he#gui-yeu-cau" className="mt-3 block font-semibold text-primaryStrong underline underline-offset-4">
                Liên hệ Song Thanh
              </Link>
            )}
          </p>
        ) : (
          <form className="grid gap-4" onSubmit={submit}>
            {preview && (
              <p className="text-center font-medium text-blue-800">Xem trước · Chỉ khách hàng gửi đánh giá</p>
            )}
            <fieldset disabled={preview} className="grid min-w-0 gap-4">
              {demo && (
                <p className="text-center text-sm">Bản thử không lưu đánh giá và không yêu cầu gọi lại.</p>
              )}
              <fieldset>
                <legend className="sr-only">Mức độ hài lòng</legend>
                <div className="mx-auto flex max-w-xs justify-between gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      className={
                        'h-14 w-14 rounded-full text-4xl transition-colors hover:bg-amber-50 ' +
                        (score >= n ? 'text-amber-500' : 'text-slate-400')
                      }
                      type="button"
                      aria-label={n + ' sao'}
                      aria-pressed={score === n}
                      onClick={() => setScore(n)}
                    >
                      ★
                    </button>
                  ))}
                </div>
                <p
                  className="mx-auto mt-2 flex min-h-6 max-w-xs justify-between text-sm text-slate-600"
                  aria-live="polite"
                >
                  {score ? (
                    <b className="w-full text-center text-[#19476c]">
                      {
                        [
                          '',
                          'Rất không hài lòng',
                          'Chưa hài lòng',
                          'Bình thường',
                          'Hài lòng',
                          'Rất hài lòng',
                        ][score]
                      }
                    </b>
                  ) : (
                    <>
                      <span>Chưa hài lòng</span>
                      <span>Rất hài lòng</span>
                    </>
                  )}
                </p>
              </fieldset>
              <label className="flex min-h-11 items-center gap-3 border-t border-slate-200 pt-4 text-sm">
                <input className="h-5 w-5" type="checkbox" name="callback" value="yes" />
                Tôi cần nhân viên liên hệ lại
              </label>
              <label className="grid gap-2 text-sm font-medium">
                Ý kiến thêm
                <textarea
                  className="rounded border border-slate-300 p-3"
                  name="comment"
                  rows={3}
                  maxLength={1000}
                />
              </label>
              {error && <p role="alert">{error}</p>}
              <button
                disabled={!score || busy}
                className="rounded-md bg-[#0e507f] px-5 py-3 font-semibold text-white disabled:opacity-65"
              >
                {busy ? 'Đang gửi…' : demo ? 'Thử gửi đánh giá' : 'Gửi đánh giá'}
              </button>
            </fieldset>
          </form>
        )}
      </div>
    </section>
  );
}
