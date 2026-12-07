'use client';

import { useTheme } from '../components/providers';
import { paletteSecondaryHex } from '../lib/theme/palettes';

/**
 * Color for soft secondary actions (Cancel, Edit, outline/subtle buttons).
 * When the free theme has a secondary color, Mantine's `secondary` scale is used;
 * otherwise gray keeps the neutral chrome of the fixed palettes.
 */
export function useSoftAccentColor(): 'secondary' | 'gray' {
  const { palette, theme } = useTheme();
  const mode = theme === 'dark' ? 'dark' : 'light';
  return paletteSecondaryHex(palette, mode) ? 'secondary' : 'gray';
}

/**
 * Props for Cancel buttons that were `variant='default'` (white with a border). With a secondary
 * color they become subtle in that color; without one they stay exactly as they were.
 */
export function useSoftCancelButtonProps(): { variant: 'subtle' | 'default'; color?: 'secondary' } {
  return useSoftAccentColor() === 'secondary' ? { variant: 'subtle', color: 'secondary' } : { variant: 'default' };
}
