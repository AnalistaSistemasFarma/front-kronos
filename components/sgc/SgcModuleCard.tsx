'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { IconChevronRight } from '@tabler/icons-react';
import { sgcPanelStyles as styles } from './panel/SgcPanelUi';

/**
 * Tarjeta del tablero de accesos del SGC documental. Con `href` es un acceso
 * activo; sin él queda como "Próximamente · Sprint N" (sin enlace).
 * Panel kit look since 2026-12-17 (same standard as the biomedical module).
 */
export interface SgcModuleCardProps {
  title: string;
  description: string;
  icon: ReactNode;
  /** Sprint del plan en el que se habilita (se muestra mientras no esté lista). */
  sprint: string;
  href?: string;
  /** Distintivo opcional para accesos activos (p. ej. "Calidad"). */
  badge?: string;
}

export default function SgcModuleCard({ title, description, icon, sprint, href, badge }: SgcModuleCardProps) {
  const enabled = !!href;
  const body = (
    <>
      <div className={styles.moduleTop}>
        <span className={styles.moduleIcon} aria-hidden>
          {icon}
        </span>
        {enabled ? (
          badge ? <span className={styles.moduleBadge}>{badge}</span> : null
        ) : (
          <span className={`${styles.moduleBadge} ${styles.moduleBadgeIdle}`}>Próximamente · {sprint}</span>
        )}
      </div>
      <h3 className={styles.moduleTitle}>
        <span style={{ minWidth: 0 }}>{title}</span>
        {enabled ? <IconChevronRight size={18} className={styles.moduleChevron} aria-hidden /> : null}
      </h3>
      <p className={styles.moduleDescription}>{description}</p>
    </>
  );

  if (enabled) {
    return (
      <Link href={href} data-testid='sgc-module-card' data-enabled='true' className={styles.moduleCard}>
        {body}
      </Link>
    );
  }

  return (
    <div aria-disabled='true' data-testid='sgc-module-card' data-enabled='false' className={`${styles.moduleCard} ${styles.moduleCardDisabled}`}>
      {body}
    </div>
  );
}
