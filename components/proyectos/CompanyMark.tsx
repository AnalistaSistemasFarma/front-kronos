'use client';

import type { CSSProperties } from 'react';
import { companyLogoSrc } from '../ui/CompanyLogo';

/**
 * Subtle company mark for a project (2026-12-04): the same company logos used in Requests
 * (components/ui/CompanyLogo), small and on a light chip so dark logos still read in dark mode.
 * Renders nothing when the company has no logo; the company name stays next to it as text.
 * Inline styles on purpose: it is also used by the header bubble, present on every page.
 */
const CHIP: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flex: '0 0 auto',
  padding: 1,
  borderRadius: 3,
  background: 'rgba(255, 255, 255, 0.92)',
  boxShadow: '0 0 0 1px rgba(15, 23, 42, 0.08)',
  verticalAlign: 'middle',
  boxSizing: 'content-box',
};

const IMG: CSSProperties = { width: '100%', height: '100%', objectFit: 'contain', display: 'block' };

export default function CompanyMark({ name, size = 12 }: { name: string | null | undefined; size?: number }) {
  const src = companyLogoSrc(name);
  if (!src) return null;
  return (
    <span style={{ ...CHIP, height: size, width: Math.round((size * 4) / 3) }} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element -- small static logos */}
      <img src={src} alt='' loading='lazy' decoding='async' style={IMG} />
    </span>
  );
}
