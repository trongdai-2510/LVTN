'use client';
import { useEffect, useState, type FormEvent } from 'react';

export function FeedbackForm() {
  const [token, setToken] = useState(''),
    [score, setScore] = useState(0),
    [done, setDone] = useState(false);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    setToken(window.location.hash.slice(1));
  }, []);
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
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chưa gửi được phản hồi.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-sm sm:p-9">
      <p className="mb-2 text-sm font-semibold text-blue-800">Song Thanh · Chăm sóc khách hàng</p>
      <h1 className="mb-5 text-2xl font-semibold">
        {done ? 'Cảm ơn anh/chị đã phản hồi' : 'Anh/chị hài lòng với lần hỗ trợ vừa rồi chứ?'}
      </h1>
      {done ? (
        <p>Song Thanh đã ghi nhận đánh giá của anh/chị.</p>
      ) : !token ? (
        <p>Vui lòng mở liên kết riêng trong lời mời đánh giá.</p>
      ) : (
        <form className="grid gap-5" onSubmit={submit}>
          <fieldset>
            <legend className="mb-2">Mức độ hài lòng</legend>
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  className={
                    'min-h-11 min-w-11 rounded border text-2xl ' +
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
          </fieldset>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="callback" value="yes" />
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
            className="rounded bg-blue-800 px-5 py-3 font-semibold text-white disabled:opacity-50"
          >
            {busy ? 'Đang gửi…' : 'Gửi đánh giá'}
          </button>
        </form>
      )}
    </section>
  );
}
