'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { IconBook, IconChecklist, IconCopy, IconSchool, IconShieldCheck } from '@tabler/icons-react';
import { PanelSection } from '../ui/panel/Panel';
import { SGC_BASE_URL } from '../../lib/sgc/constants';
import { SGC_PENDING_GROUPS, SGC_PENDING_LABELS, type SgcPendingCounts, type SgcPendingGroup } from '../../lib/sgc/pendings';
import { SgcStatLinkTile, sgcPanelStyles as styles, type SgcTileTone } from './panel/SgcPanelUi';
import { sgcHref } from './useSgcCompany';
import { useSgcFetch } from './useSgcFetch';

/**
 * «MIS PENDIENTES DEL SGC» (Sprint 9, socialización con Calidad OLP del
 * 2026-10-07: menos correos, más avisos dentro de la app). Va en la entrada
 * del módulo.
 *
 * Since 2026-12-17 the counters are the Panel kit stat tiles (the same tiles as the request lists and the
 * biomedical module); the parity test compares their styles with the request-list tiles.
 */

/** One tone per group (same hues as before: blue, teal, orange, grape, gray). */
export const SGC_PENDING_TONES: Record<SgcPendingGroup, SgcTileTone> = {
  tareas: 'info',
  lecturas: 'ok',
  autorizaciones: 'warning',
  capacitaciones: 'violet',
  copias: 'idle',
};

const ICONS: Record<SgcPendingGroup, ReactNode> = {
  tareas: <IconChecklist size={20} stroke={2} />,
  lecturas: <IconBook size={20} stroke={2} />,
  autorizaciones: <IconShieldCheck size={20} stroke={2} />,
  capacitaciones: <IconSchool size={20} stroke={2} />,
  copias: <IconCopy size={20} stroke={2} />,
};
const LINKS: Record<SgcPendingGroup, string> = { tareas: 'tareas', lecturas: 'tareas', autorizaciones: 'autorizaciones', capacitaciones: 'tareas', copias: 'copias' };

export interface SgcPendingData {
  counts: SgcPendingCounts;
  items: { group: SgcPendingGroup; idTask: number; idRequest: number; subject: string; task: string; createdAt: string }[];
}

export function SgcPendingBoardView({ data, idCompany, groups = SGC_PENDING_GROUPS }: { data: SgcPendingData; idCompany: number; groups?: readonly SgcPendingGroup[] }) {
  return (
    <div data-testid='sgc-mis-pendientes'>
      <PanelSection
        title='Mis pendientes del SGC'
        hint={<span data-testid='sgc-mis-pendientes-total'>{data.counts.total === 0 ? 'No tiene pendientes.' : `${data.counts.total} pendiente(s)`}</span>}
      >
        <div className={styles.statGrid}>
          {groups.map((g) => (
            <SgcStatLinkTile
              key={g}
              href={sgcHref(`${SGC_BASE_URL}/${LINKS[g]}`, idCompany)}
              testId={`sgc-pendientes-${g}`}
              icon={ICONS[g]}
              label={SGC_PENDING_LABELS[g]}
              value={data.counts[g]}
              tone={SGC_PENDING_TONES[g]}
            />
          ))}
        </div>
        {data.items.length > 0 && (
          <div className={styles.recent}>
            <span>Lo más reciente:</span>
            {data.items.slice(0, 3).map((i, n) => (
              <Link key={`${i.idTask}-${n}`} href={sgcHref(`${SGC_BASE_URL}/tareas/${i.idTask}`, idCompany)} className={styles.recentLink} title={`#${i.idRequest} ${i.task}`}>
                #{i.idRequest} {i.task}
              </Link>
            ))}
          </div>
        )}
      </PanelSection>
    </div>
  );
}

export default function SgcPendingBoard({ idCompany }: { idCompany: number }) {
  const { data } = useSgcFetch<SgcPendingData>(`/api/sgc/pendings?company=${idCompany}`);
  if (!data) return null;
  // Las copias no controladas se suman cuando existan (Sprint 11); mientras tanto no se muestra la tarjeta vacía.
  const groups = SGC_PENDING_GROUPS.filter((g) => g !== 'copias' || data.counts.copias > 0);
  return <SgcPendingBoardView data={data} idCompany={idCompany} groups={groups} />;
}
