import { useEffect, useState } from 'react';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Mail, Save } from '@/components/icons';

const path = '/song-thanh/operations/mail';
const templates = { exchange: 'Đổi trả', quote: 'Báo giá', rating: 'Đánh giá', staff: 'Nội bộ' };
type Kind = keyof typeof templates;
type Config = {
  version: number;
  sender: string;
  display_name: string;
  enabled: boolean;
  customer_enabled: boolean;
  reply_website: boolean;
};
type Settings = Config & {
  publicSite: string | null;
  hasPassword: boolean;
  website: string | null;
  host: string;
  samples: Record<Kind, { subject: string; html: string }>;
};
const channels = [
  ['enabled', 'Thông báo nhân viên', 'Tự gửi khi có việc về liên hệ và báo giá.'],
  ['customer_enabled', 'Email cho khách', 'Nhân viên xem lại và xác nhận gửi trên từng phiếu.'],
] as const;
function message(e: unknown) {
  return e instanceof ApiClientError ? e.serverMessage : 'Không thể kết nối máy chủ.';
}
export function MailSettingsPanel() {
  const [saved, setSaved] = useState<Settings>(),
    [form, setForm] = useState<Config>(),
    [password, setPassword] = useState(''),
    [kind, setKind] = useState<Kind>('exchange'),
    [busy, setBusy] = useState(''),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  function apply(s: Settings) {
    const { version, sender, display_name, enabled, customer_enabled, reply_website } = s;
    setSaved(s);
    setForm({ version, sender, display_name, enabled, customer_enabled, reply_website });
    setPassword('');
  }
  useEffect(() => {
    let active = true;
    apiClient
      .get<Settings>(path)
      .then((s) => {
        if (active) apply(s);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, []);
  if (!saved || !form) return <p role="status">{error || 'Đang tải cài đặt email…'}</p>;
  function reset() {
    setNotice('');
    setError('');
  }
  function edit(patch: Partial<Config>) {
    reset();
    setForm((current) => current && { ...current, ...patch });
  }
  const keep = saved.hasPassword && form.sender === saved.sender;
  const dirty =
    !!password || Object.keys(form).some((k) => form[k as keyof Config] !== saved[k as keyof Config]);
  async function run(action: 'save' | 'verify' | 'sample') {
    if (busy) return;
    setBusy(action);
    reset();
    try {
      if (action === 'sample' && saved) {
        await apiClient.post(path + '/sample', { kind, version: saved.version });
        setNotice('Máy chủ đã nhận thư thử gửi đến ' + saved.sender + '.');
      } else if (action === 'save') {
        apply(await apiClient.put<Settings>(path, { ...form, password }));
        setNotice('Đã lưu. Cài đặt mới có hiệu lực ngay.');
      } else {
        await apiClient.post(path + '/verify', { ...form, password });
        setNotice('Kết nối thành công. Chưa gửi thư.');
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="grid items-start gap-6 xl:pr-14 xl:grid-cols-[minmax(380px,0.95fr)_minmax(0,1.05fr)]">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty) void run('save');
        }}
        className="rounded-xl border border-border bg-panel px-5 py-5 sm:px-6"
      >
        <fieldset disabled={!!busy} className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Mail size={20} />
              Hộp thư gửi
            </h2>
            <span className="text-sm text-slate-600">{saved.host || 'Chưa cấu hình SMTP'}</span>
          </div>
          <label className="block space-y-1 text-sm font-medium">
            <span>Tên người gửi</span>
            <Input
              required
              maxLength={80}
              value={form.display_name}
              onChange={(e) => edit({ display_name: e.target.value })}
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Địa chỉ gửi</span>
            <Input
              autoComplete="off"
              type="email"
              required
              value={form.sender}
              onChange={(e) => {
                setPassword('');
                edit({ sender: e.target.value });
              }}
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Mật khẩu ứng dụng</span>
            <Input
              type="password"
              maxLength={256}
              autoComplete="new-password"
              value={password}
              placeholder={keep ? 'Đã lưu · Để trống để giữ nguyên' : 'Nhập mật khẩu ứng dụng của hộp thư'}
              onChange={(e) => {
                reset();
                setPassword(e.target.value);
              }}
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Nhận phản hồi tại</span>
            <select
              className="block h-10 w-full truncate rounded border border-border bg-panel px-2 font-normal"
              value={String(form.reply_website)}
              onChange={(e) => edit({ reply_website: e.target.value === 'true' })}
            >
              <option value="true">Email công ty · {saved.website || 'Tạm dùng địa chỉ gửi'}</option>
              <option value="false">Hộp thư gửi · {form.sender}</option>
            </select>
          </label>
          <div className="divide-y divide-slate-200 border-y border-slate-200">
            {channels.map(([key, title, desc]) => (
              <label key={key} className="flex cursor-pointer items-center justify-between gap-4 py-3">
                <span>
                  <strong className="block text-sm">{title}</strong>
                  <span className="block text-sm text-slate-600">
                    {key === 'enabled' && saved.enabled && !form.enabled
                      ? 'Lưu để hủy thư đang chờ. Chuông thông báo vẫn hoạt động.'
                      : desc}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-sm">
                  <span className={form[key] ? 'font-semibold text-teal-800' : 'text-slate-600'}>
                    {form[key] ? 'Bật' : 'Tắt'}
                  </span>
                  <button
                    role="switch"
                    type="button"
                    aria-label={title}
                    aria-checked={form[key]}
                    onClick={() => edit({ [key]: !form[key] })}
                    className={
                      'flex h-6 w-11 items-center rounded-full p-1 focus-visible:ring-2 focus-visible:ring-blue-500 ' +
                      (form[key] ? 'justify-end bg-teal-700' : 'justify-start bg-slate-400')
                    }
                  >
                    <span className="h-4 w-4 rounded-full bg-white" />
                  </button>
                </span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="secondary" onClick={() => void run('verify')}>
              {busy === 'verify' ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}
            </Button>
            <Button type="submit" disabled={!dirty}>
              <Save size={16} />
              {busy === 'save' ? 'Đang lưu…' : 'Lưu cài đặt'}
            </Button>
          </div>
          {form.customer_enabled && !saved.publicSite && (
            <p className="text-sm text-amber-800">
              Có thể gửi xác nhận đổi trả. Báo giá và đánh giá cần địa chỉ website HTTPS công khai.
            </p>
          )}
          {error ? (
            <p className="text-sm text-red-700" role="alert">
              {error}
            </p>
          ) : (
            <p className="text-sm text-teal-800" role="status">
              {notice || (dirty ? 'Có thay đổi chưa lưu.' : '')}
            </p>
          )}
        </fieldset>
      </form>
      <section className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Thư mẫu</h2>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!!busy || dirty || !saved.hasPassword || !saved.version}
            onClick={() => void run('sample')}
          >
            {busy === 'sample' ? 'Đang gửi…' : 'Gửi mẫu về hộp thư gửi'}
          </Button>
        </div>
        <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 border-b border-border">
          {(Object.keys(templates) as Kind[]).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={k === kind}
              onClick={() => setKind(k)}
              className={
                'border-b-2 py-2 text-sm font-medium ' +
                (k === kind ? 'border-primary text-primary' : 'border-transparent text-slate-600')
              }
            >
              {templates[k]}
            </button>
          ))}
        </div>
        <p className="break-words text-sm text-slate-600">
          Dữ liệu minh họa · {form.display_name} &lt;{form.sender}&gt;
        </p>
        <p className="mb-3 font-medium">{saved.samples[kind].subject}</p>
        <iframe
          title="Xem trước email"
          className="h-[710px] sm:h-[610px] w-full rounded-xl border border-border"
          sandbox="allow-same-origin"
          srcDoc={saved.samples[kind].html}
        />
      </section>
    </div>
  );
}
