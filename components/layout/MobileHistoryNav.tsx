'use client';

/**
 * Mobile back / forward buttons (2026-12-13, Juan Fonseca: "on the phone I need a better way to go
 * back: small back and forward buttons at the bottom, like the «Proyectos» button, not invasive").
 *
 * Two small glass pills at the bottom center, same look as the «Proyectos ↗» link of the projects
 * bubble, without its spinning ring. Phones only (below the 62em desktop breakpoint, in CSS).
 * Hidden in the full-screen chat (its composer lives at the bottom) and while the keyboard is open.
 * A button is disabled when there is nowhere to go, so «Atrás» never leaves SynerLink.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import { historyAvailability, nextStepsBack, type HistoryAvailability, type NavigationLike, type PendingMove } from '../../lib/navigation/historyNav';
import css from './mobileHistoryNav.module.css';

function readNavigation(): (NavigationLike & EventTarget) | undefined {
  return (window as unknown as { navigation?: NavigationLike & EventTarget }).navigation;
}

export default function MobileHistoryNav() {
  const router = useRouter();
  const pathname = usePathname();
  const [available, setAvailable] = useState<HistoryAvailability>({ back: false, forward: false });
  const stepsBack = useRef(0);
  const pending = useRef<PendingMove>(null);
  const fromPopState = useRef(false);

  // Navigation API `currententrychange` can fire during React's insertion/commit phase
  // (App Router). Scheduling setState there triggers "useInsertionEffect must not schedule
  // updates"; always defer the button state to a microtask.
  const refresh = useCallback(() => {
    queueMicrotask(() => {
      setAvailable(historyAvailability(readNavigation(), window.history.length, stepsBack.current));
    });
  }, []);

  // Every route change: update the fallback counter, then the buttons.
  useEffect(() => {
    stepsBack.current = nextStepsBack(stepsBack.current, pending.current, fromPopState.current);
    pending.current = null;
    fromPopState.current = false;
    refresh();
  }, [pathname, refresh]);

  useEffect(() => {
    const onPopState = () => {
      fromPopState.current = true;
    };
    window.addEventListener('popstate', onPopState);
    const navigation = readNavigation();
    navigation?.addEventListener?.('currententrychange', refresh);
    return () => {
      window.removeEventListener('popstate', onPopState);
      navigation?.removeEventListener?.('currententrychange', refresh);
    };
  }, [refresh]);

  const goBack = () => {
    if (!available.back) return;
    pending.current = 'back';
    router.back();
  };
  const goForward = () => {
    if (!available.forward) return;
    pending.current = 'forward';
    router.forward();
  };

  return (
    <nav className={css.bar} aria-label='Navegación del historial' data-testid='mobile-history-nav'>
      <button type='button' className={css.pill} onClick={goBack} disabled={!available.back} aria-label='Atrás'>
        <IconChevronLeft size={14} aria-hidden />
        <span>Atrás</span>
      </button>
      <button type='button' className={css.pill} onClick={goForward} disabled={!available.forward} aria-label='Adelante'>
        <span>Adelante</span>
        <IconChevronRight size={14} aria-hidden />
      </button>
    </nav>
  );
}
