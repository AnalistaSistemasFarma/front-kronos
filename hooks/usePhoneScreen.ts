import { useSyncExternalStore } from 'react';
import { PHONE_TAB_BAR_QUERY } from '../lib/navigation/phoneTabBar';

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia(PHONE_TAB_BAR_QUERY);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

/** Whether the screen is a phone (the width of the bottom bar). Null on the server and during hydration: not known yet. */
export function usePhoneScreen(): boolean | null {
  return useSyncExternalStore<boolean | null>(
    subscribe,
    () => window.matchMedia(PHONE_TAB_BAR_QUERY).matches,
    () => null
  );
}
