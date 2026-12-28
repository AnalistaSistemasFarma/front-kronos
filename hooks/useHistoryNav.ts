'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  historyAvailability,
  nextStepsBack,
  type HistoryAvailability,
  type NavigationLike,
  type PendingMove,
} from '../lib/navigation/historyNav';

function readNavigation(): (NavigationLike & EventTarget) | undefined {
  return (window as unknown as { navigation?: NavigationLike & EventTarget }).navigation;
}

/** Back / forward of the installed app, which has no browser buttons (lib/navigation/historyNav.ts). */
export function useHistoryNav() {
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

  return { available, goBack, goForward };
}
