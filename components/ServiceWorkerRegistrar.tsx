'use client';

import { useEffect, useState } from 'react';

/**
 * Registers the service worker and shows a small notice while there is no connection.
 *
 * Offline phase 1 (2026-12-05): the worker is registered on every secure page, not only when
 * push notifications are available, because it also serves the «Sin conexión» page and keeps
 * the app files on the device. Push still depends on the person subscribing.
 */
export default function ServiceWorkerRegistrar() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;

    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('[SW] No se pudo registrar el service worker:', err);
    });

    // Installed app: ask the browser not to evict the stored files under storage pressure.
    const installed = window.matchMedia?.('(display-mode: standalone)').matches;
    if (installed) void navigator.storage?.persist?.().catch(() => undefined);
  }, []);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  if (!offline) return null;
  return (
    <div className='app-offline-notice' role='status' aria-live='polite'>
      Sin conexión. Lo que necesite internet se reanudará solo al volver la red.
    </div>
  );
}
