'use client';

import { useReducedMotion } from '@mantine/hooks';
import { celebrates, normalizeCelebration, type CelebrationAction } from '../../lib/ui/celebration';
import { PREF_CELEBRATION } from '../../lib/ui/preferences';
import { useUiPreference } from './useUiPreference';

/** The emojis of the person without motion, inside the notice of the action. Only for who asks for less motion. */
export function StillCelebration({ action }: { action: CelebrationAction }) {
  const [saved, , ready] = useUiPreference<unknown>(PREF_CELEBRATION, null);
  const reduced = useReducedMotion();
  const prefs = normalizeCelebration(saved);
  if (!reduced || !ready || !celebrates(prefs, action)) return null;
  return (
    <span aria-hidden data-celebration-still style={{ display: 'block', marginTop: 6, fontSize: 22, lineHeight: 1.2, letterSpacing: 2 }}>
      {prefs.emojis.join('')}
    </span>
  );
}
