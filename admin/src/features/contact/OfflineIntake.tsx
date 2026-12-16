'use client';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient, ApiClientError } from '@/lib/api-client';
import styles from './followup.module.css';

export function OfflineIntake() {
  const router = useRouter();
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const fields = Object.fromEntries(new FormData(event.currentTarget));
      const row = await apiClient.post<{ id: string }>('/song-thanh/offline-intake', fields);
      router.push('/contacts/' + row.id);
    } catch (e) {
      setError(e instanceof ApiClientError ? e.serverMessage : 'Không thể tạo phiếu.');
      setBusy(false);
    }
  }
  return (
    <details className={styles.form}>
      <summary>Ghi nhận khách ngoài website</summary>
      <form onSubmit={save}>
        <div className={styles.row}>
          <label>
            Tên khách
            <input name="name" required maxLength={150} />
          </label>
          <label>
            Số điện thoại
            <input name="phone" type="tel" required maxLength={20} />
          </label>
        </div>
        <div className={styles.row}>
          <label>
            Email (nếu có)
            <input type="email" name="email" maxLength={150} />
          </label>
          <label>
            Công ty (nếu có)
            <input name="company" maxLength={150} />
          </label>
        </div>
        <label>
          Kênh tiếp nhận
          <select name="channel">
            {['Hotline', 'Zalo', 'Trực tiếp', 'Email'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Nhu cầu của khách
          <textarea name="message" required maxLength={1000} />
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? 'Đang tạo…' : 'Tạo phiếu liên hệ'}
        </button>
      </form>
    </details>
  );
}
