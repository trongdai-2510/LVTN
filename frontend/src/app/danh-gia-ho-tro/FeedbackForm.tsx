'use client';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';

export function FeedbackForm() {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    const sync = () => setToken(window.location.hash.slice(1));
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  return token === null ? null : <Rating key={token} token={token} />;
}

function Rating({ token }: { token: string }) {
  const [score, setScore] = useState(0),
    [callBack, setCallBack] = useState(false),
    [done, setDone] = useState(false);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!score || busy) return;
    const form = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      const endpoint =
        (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '') +
        '/public/service-feedback';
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
      if (!response.ok)
        throw Error(
          response.status === 404
            ? 'Lời mời đã được sử dụng hoặc hết hạn.'
            : 'Chưa gửi được phản hồi. Vui lòng thử lại.',
        );
      setCallBack(score <= 3 || form.get('callback') === 'yes');
      setDone(true);
      window.history.replaceState(null, '', window.location.pathname);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chưa gửi được phản hồi.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-sm">
      <header className="bg-[#113861] px-6 py-6 sm:px-8">
        <p className="text-sm font-semibold text-sky-100">Chăm sóc khách hàng</p>
        <h1 className="mt-2 text-2xl font-semibold leading-tight text-white">
          {done ? 'Cảm ơn anh/chị đã phản hồi' : 'Anh/chị hài lòng với lần hỗ trợ vừa rồi chứ?'}
        </h1>
      </header>
      <div className="p-6 sm:p-8">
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
                Đã ghi nhận {score}/5 sao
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
            <Link href="/" className="rounded-lg bg-primary px-5 py-3 text-center font-semibold text-white">
              Về trang chủ Song Thanh
            </Link>
          </div>
        ) : !token ? (
          <p>Vui lòng mở liên kết riêng trong lời mời đánh giá.</p>
        ) : (
          <form className="grid gap-5" onSubmit={submit}>
            <fieldset>
              <legend className="mb-2">Mức độ hài lòng</legend>
              <div className="grid grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    className={
                      'min-h-12 rounded-lg border text-2xl ' +
                      (score >= n
                        ? 'border-amber-500 bg-amber-50 text-amber-700'
                        : 'border-slate-200 text-slate-500')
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
              <p className="mt-2 flex justify-between text-sm text-slate-600" aria-live="polite">
                {score ? (
                  ['', 'Rất không hài lòng', 'Chưa hài lòng', 'Bình thường', 'Hài lòng', 'Rất hài lòng'][
                    score
                  ]
                ) : (
                  <>
                    <span>Chưa hài lòng</span>
                    <span>Rất hài lòng</span>
                  </>
                )}
              </p>
            </fieldset>
            <label className="flex min-h-11 items-center gap-3">
              <input className="h-5 w-5" type="checkbox" name="callback" value="yes" />
              Tôi cần nhân viên liên hệ lại
            </label>
            <label className="grid gap-2">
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
              className="rounded-lg bg-primary px-5 py-3 font-semibold text-white disabled:opacity-50"
            >
              {busy ? 'Đang gửi…' : 'Gửi đánh giá'}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
