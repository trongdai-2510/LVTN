import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { Button } from '@/components/ui/Button';
import { Mail } from '@/components/icons';
type Preview = { html: string; recipient: string; subject: string; digest: string; sentAt?: string };
export function CustomerMail({
  path,
  url,
  returnId,
  disabled,
}: {
  path: string;
  url?: string;
  returnId?: number;
  disabled: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<Preview>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [sent, setSent] = useState(false);
  async function run(send: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    const body = url
      ? { kind: url.includes('/bg#') ? 'quote' : 'rating', token: url.split('#')[1] }
      : { kind: 'return', returnId };
    try {
      if (send) {
        await apiClient.post(path + '/email/send', { ...body, digest: preview?.digest });
        setSent(true);
        dialog.current?.close();
      } else {
        const data = await apiClient.post<Preview>(path + '/email/preview', body);
        setPreview(data);
        dialog.current?.showModal();
      }
    } catch (e) {
      setError(e instanceof ApiClientError ? e.serverMessage : 'Không kết nối được máy chủ.');
    } finally {
      setBusy(false);
    }
  }
  if (sent)
    return (
      <span role="status" className="text-sm font-medium text-teal-800">
        Đã gửi email.
      </span>
    );
  return (
    <div>
      <Button type="button" variant="secondary" disabled={busy || disabled} onClick={() => void run(false)}>
        <Mail size={16} />
        Xem và gửi email
      </Button>
      {error && !preview && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {typeof document !== 'undefined' &&
        createPortal(
          <dialog
            aria-label="Xác nhận email gửi khách"
            className="m-auto w-[min(94vw,620px)] rounded-xl bg-white p-0 shadow-xl backdrop:bg-slate-950/50"
            ref={dialog}
            onCancel={(e) => {
              if (busy) e.preventDefault();
            }}
            onClose={() => {
              setError('');
              setPreview(undefined);
            }}
          >
            <div className="space-y-1 p-4">
              <h2 className="font-semibold">{preview?.subject}</h2>
              <p className="break-all text-sm">Người nhận · {preview?.recipient}</p>
            </div>
            <iframe
              title="Nội dung thư gửi khách"
              className="h-[min(65vh,610px)] w-full"
              sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
              srcDoc={url ? preview?.html.replace(url, url.replace('#', '?preview=1#')) : preview?.html}
            />
            {error && (
              <p role="alert" className="px-4 pt-3 text-red-700">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-3 p-4">
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => dialog.current?.close()}
              >
                Đóng
              </Button>
              {preview?.sentAt ? (
                <p>Đã gửi lúc {new Date(preview.sentAt).toLocaleString('vi-VN')}</p>
              ) : (
                <Button type="button" disabled={busy || disabled || !preview} onClick={() => void run(true)}>
                  {busy ? 'Đang gửi…' : 'Xác nhận gửi'}
                </Button>
              )}
            </div>
          </dialog>,
          document.body,
        )}
    </div>
  );
}
