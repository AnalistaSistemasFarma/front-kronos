'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { IconChevronRight } from '@tabler/icons-react';
import { panelStyles as ps, toneClass, type StatusTone } from '../../ui/panel/Panel';
import styles from './biomed.module.css';

/**
 * Panel-kit page pieces of the biomedical module (2026-12-15): the same markup and look as the request lists
 * (RequestsPage, RequestsHeader, StatFilterTile in components/request-general/list), copied here because the SGC code
 * cannot import the general request modules (isolation test SGC-REQ-001).
 */

export function BiomedPage({ children }: { children: ReactNode }) {
  return (
    <div className={`${ps.root} ${ps.page}`}>
      <div className={ps.container}>{children}</div>
    </div>
  );
}

export function BiomedHeader({
  crumbs,
  icon,
  title,
  subtitle,
  actions,
}: {
  crumbs: Array<{ title: string; href?: string }>;
  icon: ReactNode;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <header className={ps.header}>
      <div style={{ minWidth: 0 }}>
        <nav className={styles.crumbs} aria-label='Ruta'>
          {crumbs.map((c, i) => (
            <span key={c.title} className={styles.crumbs}>
              {i > 0 ? <IconChevronRight size={14} aria-hidden /> : null}
              {c.href ? <Link href={c.href}>{c.title}</Link> : <span>{c.title}</span>}
            </span>
          ))}
        </nav>
        <div className={styles.titleRow} style={{ marginTop: 10 }}>
          <span className={styles.titleIcon} aria-hidden>
            {icon}
          </span>
          <h1 className={ps.largeTitle} style={{ margin: 0 }}>
            {title}
          </h1>
        </div>
        {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
      </div>
      {actions ? <div className={ps.headerControls}>{actions}</div> : null}
    </header>
  );
}

/** Tile that filters when tapped (marked while its filter is on). */
export function BiomedStatTile({
  icon,
  label,
  value,
  tone,
  active,
  onClick,
  ariaLabel,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  tone: StatusTone | 'violet';
  active?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
}) {
  return (
    <button
      type='button'
      className={`${styles.statTile} ${tone === 'violet' ? styles.toneViolet : toneClass(tone)} ${active ? styles.statTileActive : ''}`}
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={Boolean(active)}
    >
      <span className={styles.statIcon} aria-hidden>
        {icon}
      </span>
      <span style={{ minWidth: 0 }}>
        <span className={styles.statLabel} style={{ display: 'block' }}>
          {label}
        </span>
        <span className={styles.statValue} style={{ display: 'block' }}>
          {value}
        </span>
      </span>
    </button>
  );
}
