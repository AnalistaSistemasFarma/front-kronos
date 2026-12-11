'use client';

import { useEffect, useState } from 'react';
import { PORTFOLIO_PATH, portfolioListHref } from '../../../lib/proyectos/portfolio-state';

/**
 * Href of the "← Proyectos" links (2026-12-11): the list with the view the person left (zoom,
 * filters, search), read from sessionStorage after mount so the server render and the first client
 * render match (plain /process/proyectos until then).
 */
export function usePortfolioListHref(): string {
  const [href, setHref] = useState(PORTFOLIO_PATH);
  useEffect(() => setHref(portfolioListHref()), []);
  return href;
}
