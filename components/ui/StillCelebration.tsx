'use client';

import { useEffect, useState } from 'react';
import { useReducedMotion } from '@mantine/hooks';
import { celebrates, normalizeCelebration, type CelebrationAction, type CelebrationPrefs } from '../../lib/ui/celebration';
import { PREF_CELEBRATION } from '../../lib/ui/preferences';
import { readUiPreference } from './useUiPreference';

/** The emojis of the person without motion, inside the notice of the action. Only for who asks for less motion. */
export function StillCelebration({ action }: { action: CelebrationAction }) {
  const [prefs, setPrefs] = useState<CelebrationPrefs | null>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    let alive = true;
    readUiPreference(PREF_CELEBRATION)
      .then((saved) => {
        if (alive) setPrefs(normalizeCelebration(saved));
      })
      // The choice is not known: maybe the person turned them off.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  if (!reduced || !prefs || !celebrates(prefs, action)) return null;
  return (
    <span aria-hidden data-celebration-still style={{ display: 'block', marginTop: 6, fontSize: 22, lineHeight: 1.2, letterSpacing: 2 }}>
      {prefs.emojis.join('')}
    </span>
  );
}
