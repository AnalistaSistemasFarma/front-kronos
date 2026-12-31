'use client';

import { useEffect } from 'react';
import { useMediaQuery, useReducedMotion } from '@mantine/hooks';
import { useSession } from 'next-auth/react';
import { usePathname } from 'next/navigation';
import { applyCursor, normalizeCursor } from '../../lib/theme/cursor';
import { PERSONAL_FONT_PATHS } from '../../lib/theme/fontPaint';
import { PREF_CURSOR } from '../../lib/ui/preferences';
import { useTheme } from '../providers';
import { useUiPreference } from '../ui/useUiPreference';

/** Shows the cursor that the person chose: only with a mouse and only in the pages with a session. */
export default function CursorStyle() {
  const { status } = useSession();
  const mouse = useMediaQuery('(pointer: fine)');
  const personal = PERSONAL_FONT_PATHS.test(usePathname() ?? '');
  // «loading» with a saved profile keeps the cursor on.
  return mouse && personal && status !== 'unauthenticated' ? <ChosenCursor /> : null;
}

function ChosenCursor() {
  const [saved] = useUiPreference<unknown>(PREF_CURSOR, null);
  const { set, size } = normalizeCursor(saved);
  const { theme, palette } = useTheme();
  const reduced = useReducedMotion();

  // The palette and the mode change the color of one of the drawings.
  useEffect(() => {
    if (set === 'original') return;
    const turn = new AbortController();
    // Without the file of the drawings the native cursor stays.
    applyCursor({ set, size }, Boolean(reduced), turn.signal).catch(() => {});
    return () => turn.abort();
  }, [set, size, reduced, theme, palette]);

  return null;
}
