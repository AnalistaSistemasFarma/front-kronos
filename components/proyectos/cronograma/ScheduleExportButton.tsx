'use client';

import { useState } from 'react';
import { ActionIcon, Button, Loader, Tooltip } from '@mantine/core';
import { IconFileSpreadsheet } from '@tabler/icons-react';

/**
 * "Exportar a Excel" of one project's schedule (2026-12-10). The server rebuilds the schedule for
 * the person (same gate as the screen) and only takes from here how the tasks are grouped
 * (app/api/proyectos/[id]/cronograma/export/route.ts).
 */
export default function ScheduleExportButton({
  idProject,
  groupByResponsible,
  compact,
  onError,
}: {
  idProject: number;
  groupByResponsible: boolean;
  compact: boolean;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);

  const download = async () => {
    setBusy(true);
    try {
      const r = await fetch(`/api/proyectos/${idProject}/cronograma/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupByResponsible }),
      });
      if (!r.ok) {
        const d = (await r.json().catch(() => ({}))) as { error?: string };
        onError(d.error ?? 'No se pudo exportar el cronograma.');
        return;
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? 'cronograma.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      onError('No se pudo exportar el cronograma. Revise la conexión e intente de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const icon = busy ? <Loader size={16} /> : <IconFileSpreadsheet size={18} />;
  return compact ? (
    <Tooltip label='Exportar a Excel' withArrow>
      <ActionIcon variant='default' size={36} radius='md' onClick={() => void download()} disabled={busy} aria-label='Exportar el cronograma a Excel' data-testid='cronograma-exportar-excel'>
        {icon}
      </ActionIcon>
    </Tooltip>
  ) : (
    <Button variant='default' leftSection={icon} onClick={() => void download()} disabled={busy} data-testid='cronograma-exportar-excel'>
      Exportar a Excel
    </Button>
  );
}
