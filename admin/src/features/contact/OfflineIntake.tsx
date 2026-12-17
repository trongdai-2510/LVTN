'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { CareStage, stageKey } from './CareStage';
import { useRouter } from 'next/navigation';
import { Plus, Search, X } from '@/components/icons';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { useAuthState } from '@/features/auth/useAuthState';
import styles from './intake.module.css';

type Customer = { id: string; full_name: string; phone: string | null; company_name?: string | null };
const normalize = (value: string) => value.replace(/[^\d+]/g, '');

type OpenRequest = {
  source: 'contact' | 'quote';
  id: string;
  stage: string;
  response?: string;
  appointment?: string;
  subject?: string;
  next_step?: string;
  channel: string;
  display_name?: string;
  created_at: string;
};

function OngoingRequests({ id }: { id: string }) {
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<{ items: OpenRequest[]; more: boolean }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setResult(undefined);
    apiClient
      .get<{ items: OpenRequest[]; more: boolean }>(
        '/song-thanh/followup-queue?customer_id=' + encodeURIComponent(id) + '&offset=' + page * 10,
      )
      .then((data) => {
        if (active) setResult(data);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [id, page]);
  if (failed)
    return (
      <Link className="underline" href={'/customers/' + id}>
        Kiểm tra phiếu cũ trong hồ sơ khách
      </Link>
    );
  if (!result) return <p role="status">Đang kiểm tra phiếu đang xử lý…</p>;
  if (!result.items.length && !page) return null;
  return (
    <section className={styles.ongoing} aria-label="Đang xử lý">
      <strong>Tiếp tục phiếu đang xử lý</strong>
      {result.items.map((row) => (
        <Link href={'/' + row.source + 's/' + row.id} key={row.id}>
          <div>
            <b>{row.source === 'quote' ? 'Báo giá' : row.channel}</b> · {row.display_name || 'Chưa giao'}{' '}
            <CareStage stage={stageKey(row.stage, row.response)} />
          </div>
          <span>{row.next_step || row.subject}</span>
          <time>
            {row.appointment ? 'Hẹn ' : 'Tiếp nhận '}
            {new Date(row.appointment || row.created_at).toLocaleString('vi-VN', {
              dateStyle: 'short',
              timeStyle: 'short',
            })}{' '}
            →
          </time>
        </Link>
      ))}
      {page > 0 && (
        <button type="button" onClick={() => setPage(page - 1)}>
          Trang trước
        </button>
      )}
      {result.more && (
        <button type="button" onClick={() => setPage(page + 1)}>
          Trang sau
        </button>
      )}
    </section>
  );
}

export function OfflineIntake({ customer }: { customer?: Customer }) {
  const { permissions } = useAuthState();
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [selected, select] = useState(customer);
  const [query, search] = useState('');
  const [phone, setPhone] = useState('');
  const [matches, setMatches] = useState<Customer[]>([]);
  const [error, setError] = useState('');
  const [lookupError, setLookupError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const canSearch = permissions.includes('customer.read');
  const [existing, setExisting] = useState(canSearch);
  const term = existing ? query.trim() : normalize(phone);
  const lookup = canSearch && open && !selected && term.length >= (existing ? 2 : 7);
  useEffect(() => {
    setMatches([]);
    setLookupError(false);
    setLoading(lookup);
    if (!lookup) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await apiClient.get<{ items: Customer[] }>(
          '/song-thanh/customers?deleted_scope=active&page_size=10&q=' + encodeURIComponent(term),
        );
        if (active) setMatches(result.items);
      } catch {
        if (active) setLookupError(true);
      } finally {
        if (active) setLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [lookup, term]);
  if (!['contact.read', 'contact.assign', 'contact.update_status'].every((p) => permissions.includes(p)))
    return null;
  function choose(item?: Customer) {
    select(item);
    setExisting(true);
    setError('');
    setMatches([]);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (existing && !selected)) return;
    setBusy(true);
    setError('');
    try {
      const fields = Object.fromEntries(new FormData(event.currentTarget));
      const row = await apiClient.post<{ id: string }>(
        '/song-thanh/offline-intake',
        selected ? { ...fields, customer_id: selected.id } : fields,
      );
      dialog.current?.close();
      window.dispatchEvent(new Event('operations-inbox-refresh'));
      router.push('/contacts/' + row.id);
    } catch (e) {
      setError(e instanceof ApiClientError ? e.serverMessage : 'Không thể tạo phiếu.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className={customer ? styles.secondary : styles.primary}
        onClick={() => {
          choose(customer);
          setExisting(canSearch);
          setPhone('');
          search('');
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <Plus className="h-4 w-4" aria-hidden />
        {customer ? 'Tiếp nhận' : 'Tiếp nhận yêu cầu'}
      </button>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-label="Tiếp nhận yêu cầu"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => setOpen(false)}
      >
        {open && (
          <form onSubmit={save}>
            <header>
              <h2>Tiếp nhận yêu cầu</h2>
              <button disabled={busy} type="button" aria-label="Đóng" onClick={() => dialog.current?.close()}>
                <X className="h-5 w-5" />
              </button>
            </header>
            <fieldset disabled={busy}>
              <label>
                Kênh tiếp nhận
                <select name="channel">
                  {['Hotline', 'Zalo', 'Trực tiếp', 'Email'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              {selected ? (
                <>
                  <div className={styles.selected}>
                    <div>
                      <strong>{selected.full_name}</strong>
                      <p>
                        {selected.phone || 'Chưa có số điện thoại'} {selected.company_name}
                      </p>
                    </div>
                    <button type="button" onClick={() => choose()}>
                      Đổi khách
                    </button>
                  </div>
                  <OngoingRequests key={selected.id} id={selected.id} />
                  {!selected.phone && (
                    <label>
                      Số điện thoại liên hệ
                      <input type="tel" name="phone" required maxLength={20} />
                    </label>
                  )}
                </>
              ) : (
                <>
                  {canSearch && (
                    <div className={styles.switcher}>
                      {['Khách có sẵn', 'Khách mới'].map((title, i) => (
                        <button
                          key={title}
                          type="button"
                          aria-pressed={existing === (i === 0)}
                          onClick={() => {
                            setExisting(i === 0);
                            setError('');
                          }}
                        >
                          {title}
                        </button>
                      ))}
                    </div>
                  )}
                  {existing ? (
                    <label className={styles.search}>
                      <Search className="h-4 w-4" aria-hidden />
                      <input
                        autoFocus
                        type="search"
                        value={query}
                        aria-label="Tìm khách hàng"
                        placeholder="Tên, điện thoại hoặc email"
                        onChange={(e) => search(e.target.value)}
                      />
                    </label>
                  ) : (
                    <div className={styles.row}>
                      <label>
                        Số điện thoại
                        <input
                          type="tel"
                          name="phone"
                          required
                          maxLength={20}
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                        />
                      </label>
                      <label>
                        Tên khách
                        <input name="name" required maxLength={150} />
                      </label>
                    </div>
                  )}
                  <div aria-live="polite" className={styles.matches}>
                    {loading
                      ? 'Đang tìm…'
                      : lookupError
                        ? 'Không tra được danh bạ.'
                        : lookup && !matches.length && existing
                          ? 'Chưa tìm thấy khách.'
                          : null}
                    {!!matches.length && !existing && <strong>Khách có số tương tự</strong>}
                    {matches.map((item) => (
                      <button key={item.id} type="button" onClick={() => choose(item)}>
                        <strong>{item.full_name}</strong>
                        <span>
                          {item.phone || 'Thiếu số điện thoại'}{' '}
                          {item.company_name && ' · ' + item.company_name}
                        </span>
                      </button>
                    ))}
                  </div>
                  {!existing && (
                    <details>
                      <summary>Email và công ty</summary>
                      <div className={styles.row}>
                        <label>
                          Email
                          <input type="email" name="email" maxLength={150} />
                        </label>
                        <label>
                          Công ty
                          <input name="company" maxLength={150} />
                        </label>
                      </div>
                    </details>
                  )}
                </>
              )}
              <label>
                {selected ? 'Nhu cầu mới' : 'Nhu cầu của khách'}
                <textarea name="message" rows={3} required maxLength={1000} />
              </label>
              {error && <p role="alert">{error}</p>}
              <button
                className={styles.primary}
                type="submit"
                disabled={busy || (existing ? !selected : loading)}
              >
                {busy ? 'Đang tạo…' : 'Tạo phiếu liên hệ'}
              </button>
            </fieldset>
          </form>
        )}
      </dialog>
    </>
  );
}
