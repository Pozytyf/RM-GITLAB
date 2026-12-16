import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './i18n';
import App from './App.tsx';
import './index.css';

declare global {
  interface Window {
    gm_authFailure?: () => void;
  }
}

if (typeof window !== 'undefined') {
  const GMP_QUOTA_REGEX =
    /OverQuotaMapError|QuotaExceeded|OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED/i;

  const dispatchQuotaExceeded = (message: string) => {
    window.dispatchEvent(
      new CustomEvent('gmp-quota-exceeded', {
        detail: { message },
      }),
    );
  };

  window.gm_authFailure = () => {
    dispatchQuotaExceeded(
      'Le service Google Maps est temporairement indisponible (quota ou autorisation). Saisissez votre adresse manuellement ci-dessous.',
    );
  };

  const originalConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const joined = args
        .map((arg) => (typeof arg === 'string' ? arg : String(arg)))
        .join(' ');
      if (GMP_QUOTA_REGEX.test(joined)) {
        dispatchQuotaExceeded(
          'Quota Google Maps dépassé. Saisissez votre adresse de livraison manuellement.',
        );
      }
    } catch {
      // Ignore error formatting failures
    }
    originalConsoleError(...args);
  };
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.DEV) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    void navigator.serviceWorker
      .getRegistrations()
      .then(async (registrations) => {
        if (registrations.length === 0) return;
        await Promise.all(registrations.map((reg) => reg.unregister()));
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((key) => caches.delete(key)));
        }
        if (hadController) {
          window.location.reload();
        }
      })
      .catch(() => {});
  } else {
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        void updateSW(true);
      },
    });
  }
}

createRoot(document.getElementById('root')!).render(<App />);
