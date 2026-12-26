import type { CSSProperties } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { IconHome } from '@tabler/icons-react';
import BackButton from '../components/not-found/BackButton';
import styles from '../components/not-found/notFound.module.css';
import { brandName, brandText, instanceBrand } from '../lib/brand/config';
import { brandScale } from '../lib/brand/colors';

export function generateMetadata(): Metadata {
  return {
    title: brandText('Página no encontrada · SynerLink'),
    robots: { index: false },
  };
}

/** Colors of the page (notFound.module.css) in an installation with its own brand. */
function notFoundColors(): CSSProperties | undefined {
  const scale = brandScale();
  return scale ? ({ '--navy': scale[8], '--navy-deep': scale[9], '--sky': scale[4], '--brand-mid': scale[6], '--brand-light': scale[3] } as CSSProperties) : undefined;
}

/** 404 de toda la app (reemplaza "This page could not be found." de Next.js). */
export default function NotFound() {
  return (
    <div className={styles.page} style={notFoundColors()}>
      <div className={styles.bg} aria-hidden>
        <span className={`${styles.blob} ${styles.blobA}`} />
        <span className={`${styles.blob} ${styles.blobB}`} />
        <span className={styles.dots} />
      </div>

      <main className={styles.card}>
        <div className={styles.titlebar} aria-hidden>
          <span className={`${styles.light} ${styles.red}`} />
          <span className={`${styles.light} ${styles.yellow}`} />
          <span className={`${styles.light} ${styles.green}`} />
          <span className={styles.titlebarText}>{brandName()}</span>
        </div>

        <div className={styles.body}>
          <div className={styles.orbitBox} aria-hidden>
            <div className={styles.orbit}>
              <span className={styles.sat} />
              <span className={styles.sat} />
              <span className={styles.sat} />
              <span className={styles.lost} />
            </div>
            <div className={`${styles.orbit} ${styles.orbitInner}`}>
              <span className={styles.sat} />
              <span className={styles.sat} />
            </div>
            <div className={styles.core}>{instanceBrand() ? brandName().slice(0, 1) : 'SL'}</div>
          </div>

          <p className={styles.code} aria-hidden>
            404
          </p>
          <h1 className={styles.title}>No encontramos esta página</h1>
          <p className={styles.text}>
            Puede que la dirección esté mal escrita o que la página se haya movido. Revisa el enlace o vuelve al
            inicio.
          </p>

          <div className={styles.actions}>
            <Link href='/' className={`${styles.btn} ${styles.primary}`}>
              <IconHome size={18} />
              Ir al inicio
            </Link>
            <BackButton />
          </div>
        </div>

        <div className={styles.foot}>{brandText('Group Shared Services Latinoamérica')}</div>
      </main>
    </div>
  );
}
