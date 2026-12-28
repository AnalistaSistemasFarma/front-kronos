'use client';

import { useState } from 'react';
import { ActionIcon, Button, Loader, Menu } from '@mantine/core';
import { IconDownload, IconFileSpreadsheet, IconFileTypePdf } from '@tabler/icons-react';
import type { PortfolioFilter } from '../../../lib/proyectos/schedule-rules';
import type { PortfolioSort } from '../../../lib/proyectos/priority-rules';

export type ExportFormat = 'pdf' | 'xlsx';

/** Download of the current view; the phone menu uses it too (ProjectsPhoneHeader, 2026-12-25). */
export function usePortfolioExport({ filter, search, sort, onError }: { filter: PortfolioFilter; search: string; sort?: PortfolioSort; onError: (message: string) => void }) {
  const [busy, setBusy] = useState<ExportFormat | null>(null);

  const download = async (format: 'pdf' | 'xlsx') => {
    setBusy(format);
    try {
      const r = await fetch(`/api/proyectos/portfolio/export?format=${format}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filter, search, sort }),
      });
      if (!r.ok) {
        const d = (await r.json().catch(() => ({}))) as { error?: string };
        onError(d.error ?? 'No se pudo exportar el portafolio.');
        return;
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? `portafolio-proyectos.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      onError('No se pudo exportar el portafolio. Revise la conexión e intente de nuevo.');
    } finally {
      setBusy(null);
    }
  };
  return { busy, download };
}

/**
 * "Exportar" of the projects portfolio (2026-12-10): PDF or Excel of the CURRENT view (filters,
 * search and grouping by company). The server rebuilds the list for the person and applies the same
 * filter (app/api/proyectos/portfolio/export/route.ts).
 */
export default function PortfolioExportMenu({
  filter,
  search,
  sort,
  compact,
  onError,
}: {
  filter: PortfolioFilter;
  search: string;
  /** Same order as the screen (2026-12-11). */
  sort?: PortfolioSort;
  compact: boolean;
  onError: (message: string) => void;
}) {
  const { busy, download } = usePortfolioExport({ filter, search, sort, onError });

  const icon = busy ? <Loader size={16} /> : <IconDownload size={16} />;
  return (
    <Menu position='bottom-end' withinPortal>
      <Menu.Target>
        {compact ? (
          <ActionIcon variant='default' size={36} radius='xl' aria-label='Exportar el portafolio' disabled={busy !== null} data-testid='portafolio-exportar'>
            {icon}
          </ActionIcon>
        ) : (
          <Button variant='default' radius='xl' leftSection={icon} disabled={busy !== null} data-testid='portafolio-exportar'>
            Exportar
          </Button>
        )}
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>Vista actual (filtros aplicados)</Menu.Label>
        <Menu.Item leftSection={<IconFileTypePdf size={18} />} onClick={() => void download('pdf')} style={{ minHeight: 44 }} data-testid='portafolio-exportar-pdf'>
          PDF
        </Menu.Item>
        <Menu.Item leftSection={<IconFileSpreadsheet size={18} />} onClick={() => void download('xlsx')} style={{ minHeight: 44 }} data-testid='portafolio-exportar-excel'>
          Excel
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
