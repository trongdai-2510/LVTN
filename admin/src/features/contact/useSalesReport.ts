import { useEffect, useState, type RefObject } from 'react';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { endpoint } from './careMetrics';

export function useSalesReport<T>(
  month: string,
  revision: number,
  view: 'reviews' | 'report' | 'overview',
  report?: RefObject<HTMLElement | null>,
) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  useEffect(() => {
    let generation = 0;
    const editing = () => report?.current?.querySelector('[data-review-editing]');
    const url = endpoint + '?month=' + month + (view === 'overview' ? '&view=overview' : '');
    async function load(background: boolean) {
      if (background && editing()) return;
      const current = ++generation;
      try {
        const result = await apiClient.get<T>(url);
        // A manager may have started editing while the refresh was in flight.
        if (current !== generation || (background && editing())) return;
        setData(result);
        setError('');
      } catch (e) {
        if (current !== generation || (background && editing())) return;
        setError(e instanceof ApiClientError ? e.serverMessage : 'Không tải được dữ liệu.');
      }
    }
    setData(undefined);
    setError('');
    void load(false);
    const refresh = () => void load(true);
    if (view !== 'report') {
      window.addEventListener('focus', refresh);
      window.addEventListener('care-reviews-changed', refresh);
    }
    return () => {
      generation++;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('care-reviews-changed', refresh);
    };
  }, [month, revision, view, report]);
  return {data, error, setError};
}
