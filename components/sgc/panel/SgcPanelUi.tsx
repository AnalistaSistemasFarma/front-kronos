'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { IconChevronRight } from '@tabler/icons-react';
import { panelStyles as ps, toneClass, type StatusTone } from '../../ui/panel/Panel';
import styles from './sgcPanel.module.css';

/**
 * SGC page pieces on the SynerLink Panel kit (2026-12-15 biomedical module, shared with the SGC entry page on
 * 2026-12-17): the same markup and look as the request lists (RequestsPage, RequestsHeader, StatFilterTile in
 * components/request-general/list), copied here because the SGC code cannot import the general request modules
 * (isolation test SGC-REQ-001).
 */

export const sgcPanelStyles = styles;

export type SgcTileTone = StatusTone | 'violet';

export function sgcTileToneClass(tone: SgcTileTone): string {
  return tone === 'violet' ? styles.toneViolet : toneClass(tone);
}

export function SgcPanelPage({ children }: { children: ReactNode }) {
  return (
    <div className={`${ps.root} ${ps.page}`}>
      <div className={ps.container}>{children}</div>
    </div>
  );
}

export function SgcPanelHeader({
  crumbs,
  icon,
  title,
  subtitle,
  actions,
  titleTestId,
}: {
  crumbs: Array<{ title: string; href?: string }>;
  icon: ReactNode;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  titleTestId?: string;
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
          <h1 className={ps.largeTitle} style={{ margin: 0 }} data-testid={titleTestId}>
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
export function SgcStatTile({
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
  tone: SgcTileTone;
  active?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
}) {
  return (
    <button
      type='button'
      className={`${styles.statTile} ${sgcTileToneClass(tone)} ${active ? styles.statTileActive : ''}`}
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={Boolean(active)}
    >
      <SgcStatTileBody icon={icon} label={label} value={value} />
    </button>
  );
}

/** Same tile as a link (opens a page instead of filtering). */
export function SgcStatLinkTile({
  href,
  icon,
  label,
  value,
  tone,
  testId,
}: {
  href: string;
  icon: ReactNode;
  label: string;
  value: ReactNode;
  tone: SgcTileTone;
  testId?: string;
}) {
  return (
    <Link href={href} className={`${styles.statTile} ${sgcTileToneClass(tone)}`} data-testid={testId}>
      <SgcStatTileBody icon={icon} label={label} value={value} />
    </Link>
  );
}

function SgcStatTileBody({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <>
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
    </>
  );
}
