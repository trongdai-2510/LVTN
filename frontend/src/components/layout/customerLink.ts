import { useEffect, useState } from 'react';

const customerPaths = new Set(['/bg', '/dg', '/phan-hoi-bao-gia', '/danh-gia-ho-tro']);

export const isCustomerLink = (path: string | null) => customerPaths.has(path?.replace(/\/$/, '') ?? '');

// Keep the current form (including unsent input) when a customer switches apps.
export function useCustomerLink() {
  const [token, setToken] = useState<string | null>(null);
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    const sync = () => setToken(window.location.hash.slice(1));
    const resume = () => {
      if (!document.hidden) setVisit((n) => n + 1);
    };
    sync();
    window.addEventListener('hashchange', sync);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('hashchange', sync);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);
  return { token, visit };
}
