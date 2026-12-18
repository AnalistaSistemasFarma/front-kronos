'use client';

import BiomedTable from './BiomedTable';
import { useMemo, useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Card, Group, Loader, ScrollArea, SegmentedControl, Stack, Table, Text } from '@mantine/core';
import { IconChevronLeft, IconChevronRight, IconFileSpreadsheet } from '@tabler/icons-react';
import { useSgcFetch } from '../useSgcFetch';
import BiomedLifeRecord from './BiomedLifeRecord';
import { SheetImportModal, useBiomedEngineers } from './BiomedBulkTools';
import type { MaintenanceScheduleItem } from '../../../lib/biomedica/lifeRecord';

/**
 * MAINTENANCE SCHEDULE (Biomedical engineering, 2026-11-26; meeting of Nicolás Rivera with Juan Mora, who asked for a
 * small table with the dates when each equipment is due for maintenance): next preventive of each equipment with an
 * interval, by month or as a list, overdue first. Clicking an equipment opens its life record.
 */
const MONTH_NAMES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const formatDate = (s: string) => s.split('-').reverse().join('/');

export default function BiomedMaintenanceSchedule({ idCompany }: { idCompany: number }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [mode, setMode] = useState<'month' | 'list'>('month');
  const [openId, setOpenId] = useState<number | null>(null);
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const engineers = useBiomedEngineers(idCompany);
  const engineerName = (email: string | null) => (email ? (engineers.data?.engineers.find((x) => x.email === email)?.name ?? email) : '—');
  const r = useSgcFetch<{ items: MaintenanceScheduleItem[] }>(`/api/biomedica/inventario/maintenance-schedule?company=${idCompany}&year=${year}`);
  const items = r.data?.items ?? [];
  const overdue = items.filter((i) => i.overdue);
  const byMonth = useMemo(() => {
    const m = new Map<number, MaintenanceScheduleItem[]>();
    for (const it of items) {
      if (it.overdue || !it.nextDue.startsWith(String(year))) continue;
      const month = Number(it.nextDue.slice(5, 7));
      m.set(month, [...(m.get(month) ?? []), it]);
    }
    return m;
  }, [items, year]);

  const EquipmentLine = ({ it }: { it: MaintenanceScheduleItem }) => (
    <Text size='xs' style={{ cursor: 'pointer' }} onClick={() => setOpenId(it.id)}>
      <b>{formatDate(it.nextDue).slice(0, 5)}</b> · {it.equipment} · {it.serial}
      {it.customer ? ` · ${it.customer}` : ''}
    </Text>
  );

  return (
    <Stack gap='sm' data-testid='biomed-cronograma'>
      <Group justify='space-between'>
        <Group gap='xs'>
          <ActionIcon variant='default' aria-label='Año anterior' onClick={() => setYear((y) => y - 1)}>
            <IconChevronLeft size={16} />
          </ActionIcon>
          <Text fw={700}>{year}</Text>
          <ActionIcon variant='default' aria-label='Año siguiente' onClick={() => setYear((y) => y + 1)}>
            <IconChevronRight size={16} />
          </ActionIcon>
        </Group>
        <Group gap='xs'>
          {engineers.data?.canAdmin && (
          <Button size='xs' variant='light' leftSection={<IconFileSpreadsheet size={16} />} onClick={() => setImporting(true)} data-testid='biomed-schedule-import'>
            Cargar programación (Excel)
          </Button>
          )}
          <SegmentedControl size='xs' value={mode} onChange={(v) => setMode(v as typeof mode)} data={[{ value: 'month', label: 'Por mes' }, { value: 'list', label: 'Lista' }]} />
        </Group>
      </Group>
      {message && (
        <Alert color='green' withCloseButton onClose={() => setMessage(null)}>
          {message}
        </Alert>
      )}
      {r.error && <Alert color='orange'>{r.error}</Alert>}
      {!r.data && !r.error && <Loader />}
      {r.data && items.length === 0 && (
        <Alert color='blue' variant='light'>
          Ningún equipo tiene mantenimiento programado ni periodicidad. Programe varios a la vez desde la lista de equipos (Programar mantenimiento) o con Cargar programación (Excel).
        </Alert>
      )}
      {overdue.length > 0 && (
        <Alert color='red' variant='light' title={`${overdue.length} equipo(s) con el preventivo vencido`}>
          <Stack gap={2}>
            {overdue.slice(0, 50).map((it) => (
              <EquipmentLine key={it.id} it={it} />
            ))}
          </Stack>
        </Alert>
      )}
      {r.data && mode === 'month' && items.length > 0 && (
        <ScrollArea>
          <Group align='flex-start' wrap='nowrap' gap='xs' miw={1400}>
            {MONTH_NAMES.map((m, i) => (
              <Card key={m} withBorder radius='md' p='xs' w={230}>
                <Group justify='space-between' mb={4}>
                  <Text fw={600} size='sm'>
                    {m}
                  </Text>
                  <Badge variant='light'>{byMonth.get(i + 1)?.length ?? 0}</Badge>
                </Group>
                <Stack gap={2}>
                  {(byMonth.get(i + 1) ?? []).map((it) => (
                    <EquipmentLine key={it.id} it={it} />
                  ))}
                </Stack>
              </Card>
            ))}
          </Group>
        </ScrollArea>
      )}
      {r.data && mode === 'list' && items.length > 0 && (
        <BiomedTable
          id='schedule'
          columns={[
            { key: 'next', label: 'Próximo', width: 120 },
            { key: 'equipment', label: 'Equipo', width: 180 },
            { key: 'serial', label: 'Serie', width: 140 },
            { key: 'model', label: 'Modelo', width: 150 },
            { key: 'customer', label: 'Cliente', width: 220 },
            { key: 'interval', label: 'Cada', width: 140 },
            { key: 'engineer', label: 'Responsable', width: 200 },
            { key: 'limit', label: 'Fecha máxima', width: 130 },
          ]}
          fz='sm' verticalSpacing='xs'
        >
          <Table.Tbody>
            {items.map((it) => (
              <Table.Tr key={it.id} style={{ cursor: 'pointer' }} onClick={() => setOpenId(it.id)}>
                <Table.Td>
                  <Badge color={it.overdue ? 'red' : 'blue'} variant='light'>
                    {formatDate(it.nextDue)}
                  </Badge>
                </Table.Td>
                <Table.Td>{it.equipment}</Table.Td>
                <Table.Td>{it.serial}</Table.Td>
                <Table.Td>{it.model ?? '—'}</Table.Td>
                <Table.Td>{it.customer ?? '—'}</Table.Td>
                <Table.Td>
                  {it.intervalMonths ? `${it.intervalMonths} mes(es)` : '—'}
                  {it.scheduled && (
                    <Badge ml={6} size='xs' variant='outline'>
                      Programado
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>{engineerName(it.engineerEmail)}</Table.Td>
                <Table.Td>{it.dueLimit ? formatDate(it.dueLimit) : '—'}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </BiomedTable>
      )}
      {importing && (
        <SheetImportModal
          idCompany={idCompany}
          title='Cargar programación de mantenimientos'
          description='Una fila por equipo: la serie y la fecha programada (y, si quiere, la periodicidad en meses y el correo del responsable). Primero se simula; no se escribe nada hasta Cargar. Solo para administradores del módulo.'
          withReason
          templateUrl='/api/biomedica/inventario/maintenance-schedule/template'
          templateName='plantilla-programacion-mantenimiento.xlsx'
          importUrl='/api/biomedica/inventario/maintenance-schedule/import'
          summary={(res) => `${Number(res.applied ?? res.valid ?? 0).toLocaleString('es-CO')} equipo(s) para programar`}
          onClose={() => setImporting(false)}
          onDone={(msg) => {
            setImporting(false);
            setMessage(msg);
            r.reload();
          }}
        />
      )}
      {openId !== null && <BiomedLifeRecord idCompany={idCompany} equipmentId={openId} onClose={() => setOpenId(null)} onChanged={() => r.reload()} />}
    </Stack>
  );
}
