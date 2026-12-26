'use client';

/**
 * Mobile back / forward buttons (2026-12-13, Juan Fonseca: "on the phone I need a better way to go
 * back: small back and forward buttons at the bottom, like the «Proyectos» button, not invasive").
 *
 * Two small glass pills at the bottom center, same look as the «Proyectos ↗» link of the projects
 * bubble, without its spinning ring. Tablets only (768px up to the 62em desktop breakpoint, in CSS):
 * phones have the bottom tab bar and a back arrow in the header (PhoneBackButton, 2026-12-25).
 * Hidden in the full-screen chat (its composer lives at the bottom) and while the keyboard is open.
 * A button is disabled when there is nowhere to go, so «Atrás» never leaves SynerLink.
 */
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import { useHistoryNav } from '../../hooks/useHistoryNav';
import css from './mobileHistoryNav.module.css';

export default function MobileHistoryNav() {
  const { available, goBack, goForward } = useHistoryNav();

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
