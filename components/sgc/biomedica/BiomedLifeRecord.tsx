'use client';

import BiomedTable from './BiomedTable';
import React, { useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Card, Group, Loader, Modal, NumberInput, SegmentedControl, SimpleGrid, Stack, Table, Tabs, Text, Textarea, TextInput, Tooltip } from '@mantine/core';
import { IconAlertTriangle, IconBan, IconCheck, IconFileTypePdf, IconHistory, IconPlus, IconTool, IconTrash, IconFiles, IconHeartbeat } from '@tabler/icons-react';
import { sgcSend, useSgcFetch } from '../useSgcFetch';
import {
  CHECK_RESULTS,
  CHECK_RESULT_LABELS,
  SELECTABLE_MAINTENANCE_KINDS,
  MAINTENANCE_KIND_LABELS,
  SUGGESTED_CHECKLIST,
  historyActionLabel,
  type CheckResult,
  type ChecklistItem,
  type MaintenanceKind,
} from '../../../lib/biomedica/lifeRecordTypes';
import type { LifeRecordDto } from '../../../lib/biomedica/lifeRecord';
import { ESTADOS_EQUIPO, ETIQUETA_ESTADO } from '../../../lib/biomedica/inventario';
import type { EstadoEquipo } from '../../../lib/biomedica/inventario';

/**
 * Equipment LIFE RECORD (Biomedical engineering, phase 3, 2026-11-23; meeting of Nicolás Rivera with Juan Mora):
 * life record data (intake, useful life, preventive interval), «Nuevo mantenimiento» with its checklist, the filled forms
 * of the equipment, traceability (history) and «Generar reporte» as a PDF.
 */

const STATUS_LABELS = ETIQUETA_ESTADO;
/** Badge color per equipment status (the keys are the stored status values). */
const STATUS_COLORS = Object.fromEntries(ESTADOS_EQUIPO.map((status, i) => [status, ['blue', 'teal', 'orange', 'red', 'yellow'][i]])) as Record<EstadoEquipo, string>;
const formatDate = (s: string | null) => (s ? s.split('-').reverse().join('/') : '—');
const formatDateTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' }) : '—');
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const noAutofill = { autoComplete: 'off', 'data-1p-ignore': 'true', 'data-lpignore': 'true' } as const;

export default function BiomedLifeRecord({ idCompany, equipmentId, onClose, onChanged }: { idCompany: number; equipmentId: number; onClose: () => void; onChanged?: () => void }) {
  const record = useSgcFetch<LifeRecordDto>(`/api/biomedica/inventario/${equipmentId}/life-record?company=${idCompany}`);
  const [tab, setTab] = useState<string | null>('summary');
  const [creating, setCreating] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = () => {
    record.reload();
    onChanged?.();
  };

  const openReport = async () => {
    setPdfBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/biomedica/inventario/${equipmentId}/life-record/pdf?company=${idCompany}`, { credentials: 'include', cache: 'no-store' });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `No se pudo generar el reporte (HTTP ${res.status}).`);
      const url = URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPdfBusy(false);
    }
  };

  const d = record.data;
  return (
    <Modal
      opened
      onClose={onClose}
      size='90rem'
      title={
        <Group gap='xs'>
          <IconHeartbeat size={20} />
          <Text fw={700}>Hoja de vida · {d ? `${d.equipment.equipo} · ${d.equipment.serie}` : '…'}</Text>
          {d && (
            <Badge color={STATUS_COLORS[d.equipment.estado]} variant='light'>
              {STATUS_LABELS[d.equipment.estado]}
            </Badge>
          )}
        </Group>
      }
      data-testid='biomed-hoja-vida'
    >
      {record.error ? (
        <Alert color='orange'>{record.error}</Alert>
      ) : !d ? (
        <Group justify='center' my='md'>
          <Loader />
        </Group>
      ) : (
        <Stack gap='sm'>
          {error && (
            <Alert color='red' icon={<IconAlertTriangle size={16} />} withCloseButton onClose={() => setError(null)}>
              {error}
            </Alert>
          )}
          <Group justify='space-between'>
            <Text size='sm' c='dimmed'>
              {[d.equipment.marca, d.equipment.modelo, d.equipment.codigoInterno, [d.equipment.cliente, d.equipment.sede, d.equipment.ciudad].filter(Boolean).join(' · ')].filter(Boolean).join(' · ')}
            </Text>
            <Group gap='xs'>
              <Button size='xs' leftSection={<IconPlus size={14} />} onClick={() => setCreating(true)} data-testid='biomed-mant-nuevo'>
                Nuevo mantenimiento
              </Button>
              <Button size='xs' variant='light' leftSection={<IconFileTypePdf size={14} />} loading={pdfBusy} onClick={() => void openReport()} data-testid='biomed-hv-reporte'>
                Generar reporte
              </Button>
            </Group>
          </Group>
          <Tabs value={tab} onChange={setTab}>
            <Tabs.List>
              <Tabs.Tab value='summary' leftSection={<IconHeartbeat size={14} />}>
                Hoja de vida
              </Tabs.Tab>
              <Tabs.Tab value='maintenance' leftSection={<IconTool size={14} />}>
                Mantenimientos ({d.maintenance.filter((m) => m.status === 'active').length})
              </Tabs.Tab>
              <Tabs.Tab value='forms' leftSection={<IconFiles size={14} />}>
                Formatos diligenciados ({d.formRecords.length})
              </Tabs.Tab>
              <Tabs.Tab value='history' leftSection={<IconHistory size={14} />}>
                Trazabilidad
              </Tabs.Tab>
            </Tabs.List>
            <Tabs.Panel value='summary' pt='sm'>
              <SummaryPanel idCompany={idCompany} equipmentId={equipmentId} d={d} onDone={changed} />
            </Tabs.Panel>
            <Tabs.Panel value='maintenance' pt='sm'>
              <MaintenancePanel idCompany={idCompany} equipmentId={equipmentId} d={d} onDone={changed} />
            </Tabs.Panel>
            <Tabs.Panel value='forms' pt='sm'>
              <FormRecordsPanel d={d} />
            </Tabs.Panel>
            <Tabs.Panel value='history' pt='sm'>
              <HistoryPanel d={d} />
            </Tabs.Panel>
          </Tabs>
        </Stack>
      )}
      {creating && d && (
        <MaintenanceModal
          idCompany={idCompany}
          target={{ equipmentId, serial: d.equipment.serie, intervalMonths: d.summary.maintenanceIntervalMonths }}
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            setTab('maintenance');
            changed();
          }}
        />
      )}
    </Modal>
  );
}

function StatCard({ label, value, color }: { label: string; value: React.ReactNode; color?: string }) {
  return (
    <Card withBorder padding='xs' radius='md'>
      <Text size='xs' c='dimmed'>
        {label}
      </Text>
      <Text fw={600} c={color}>
        {value}
      </Text>
    </Card>
  );
}

function SummaryPanel({ idCompany, equipmentId, d, onDone }: { idCompany: number; equipmentId: number; d: LifeRecordDto; onDone: () => void }) {
  const s = d.summary;
  const [intakeDate, setIntakeDate] = useState(s.intakeDate ?? '');
  const [usefulLife, setUsefulLife] = useState<number | string>(s.usefulLifeYears ?? '');
  const [interval, setInterval] = useState<number | string>(s.maintenanceIntervalMonths ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const changesWrittenValue =
    (s.intakeDate && intakeDate !== s.intakeDate) ||
    (s.usefulLifeYears !== null && String(usefulLife) !== String(s.usefulLifeYears)) ||
    (s.maintenanceIntervalMonths !== null && String(interval) !== String(s.maintenanceIntervalMonths));
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await sgcSend<{ changed: boolean }>(`/api/biomedica/inventario/${equipmentId}/life-record`, 'PATCH', {
        company: idCompany,
        intakeDate: intakeDate || null,
        usefulLifeYears: usefulLife === '' ? null : usefulLife,
        maintenanceIntervalMonths: interval === '' ? null : interval,
        reason,
      });
      setMsg({ ok: true, text: r.changed ? 'Hoja de vida actualizada.' : 'No había cambios.' });
      setReason('');
      if (r.changed) onDone();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap='sm'>
      {msg && (
        <Alert color={msg.ok ? 'green' : 'red'} icon={msg.ok ? <IconCheck size={16} /> : <IconAlertTriangle size={16} />} withCloseButton onClose={() => setMsg(null)}>
          {msg.text}
        </Alert>
      )}
      <SimpleGrid cols={{ base: 2, md: 4 }} spacing='xs'>
        <StatCard label='Último preventivo' value={formatDate(s.lastPreventive)} />
        <StatCard
          label={s.scheduledMaintenance ? 'Próximo mantenimiento (programado)' : 'Próximo preventivo'}
          value={s.nextMaintenance ? `${formatDate(s.nextMaintenance)}${s.overdue ? ' · vencido' : ''}` : 'Sin periodicidad'}
          color={s.overdue ? 'red' : undefined}
        />
        <StatCard label='Fin de vida útil' value={formatDate(s.usefulLifeEnd)} />
        <StatCard label='Registro sanitario · riesgo' value={[d.equipment.registroSanitario, d.equipment.clasificacionRiesgo].filter(Boolean).join(' · ') || '—'} />
      </SimpleGrid>
      <Card withBorder padding='sm' radius='md'>
        <Text fw={600} size='sm' mb='xs'>
          Datos de la hoja de vida
        </Text>
        <SimpleGrid cols={{ base: 1, md: 3 }} spacing='xs'>
          <TextInput type='date' label='Fecha de ingreso' max={today()} value={intakeDate} onChange={(e) => setIntakeDate(e.currentTarget.value)} {...noAutofill} data-testid='biomed-hv-ingreso' />
          <NumberInput label='Vida útil (años)' min={1} max={50} allowDecimal={false} value={usefulLife} onChange={setUsefulLife} data-testid='biomed-hv-vida' />
          <NumberInput label='Mantenimiento preventivo cada (meses)' min={1} max={120} allowDecimal={false} value={interval} onChange={setInterval} data-testid='biomed-hv-periodo' />
        </SimpleGrid>
        {changesWrittenValue && <Textarea mt='xs' label='Por qué cambia (queda en el historial)' required minRows={2} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />}
        <Group justify='flex-end' mt='xs'>
          <Button size='xs' loading={busy} disabled={Boolean(changesWrittenValue) && reason.trim().length < 5} onClick={() => void save()} data-testid='biomed-hv-guardar'>
            Guardar
          </Button>
        </Group>
      </Card>
    </Stack>
  );
}

function MaintenancePanel({ idCompany, equipmentId, d, onDone }: { idCompany: number; equipmentId: number; d: LifeRecordDto; onDone: () => void }) {
  const [voidingId, setVoidingId] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmVoid = async () => {
    if (voidingId === null) return;
    setBusy(true);
    setError(null);
    try {
      await sgcSend(`/api/biomedica/inventario/${equipmentId}/maintenance/${voidingId}`, 'POST', { company: idCompany, reason });
      setVoidingId(null);
      setReason('');
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  if (d.maintenance.length === 0) return <Text c='dimmed'>Sin mantenimientos registrados. Use «Nuevo mantenimiento».</Text>;
  return (
    <>
      <Table.ScrollContainer minWidth={900}>
        <BiomedTable
          id='maintenance'
          columns={[
            { key: 'date', label: 'Fecha', width: 110 },
            { key: 'kind', label: 'Tipo', width: 110 },
            { key: 'report', label: 'Reporte', width: 110 },
            { key: 'checklist', label: 'Lista de chequeo', width: 260 },
            { key: 'notes', label: 'Observaciones', width: 240 },
            { key: 'responsible', label: 'Responsables', width: 200 },
            { key: 'next', label: 'Próximo', width: 110 },
            { key: 'actions', width: 90, fixed: true },
          ]}
          verticalSpacing='xs' fz='sm' data-testid='biomed-mant-tabla'
        >
          <Table.Tbody>
            {d.maintenance.map((m) => (
              <Table.Tr key={m.id} style={m.status === 'voided' ? { opacity: 0.55 } : undefined}>
                <Table.Td>{formatDate(m.performedOn)}</Table.Td>
                <Table.Td>
                  <Badge variant='light' color={m.kind === 'corrective' ? 'orange' : m.kind === 'metrological' ? 'grape' : 'blue'}>
                    {MAINTENANCE_KIND_LABELS[m.kind]}
                  </Badge>
                  {m.status === 'voided' && (
                    <Badge ml={4} color='gray' variant='outline'>
                      Anulado
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>{m.reportNumber ?? '—'}</Table.Td>
                <Table.Td>
                  {m.checklist.length === 0
                    ? '—'
                    : m.checklist.map((c) => (
                        <Text key={c.item} size='xs' c={c.result === 'not_ok' ? 'red' : undefined}>
                          {c.item}: <b>{CHECK_RESULT_LABELS[c.result]}</b>
                          {c.note ? ` (${c.note})` : ''}
                        </Text>
                      ))}
                </Table.Td>
                <Table.Td>
                  {m.notes ?? '—'}
                  {m.status === 'voided' && (
                    <Text size='xs' c='dimmed'>
                      Anulado por {m.voidedBy} el {formatDateTime(m.voidedAt)}: {m.voidReason}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>{m.responsible}</Table.Td>
                <Table.Td>{formatDate(m.nextDue)}</Table.Td>
                <Table.Td>
                  {m.status === 'active' && (
                    <Tooltip label='Anular (con motivo)'>
                      <ActionIcon variant='subtle' color='red' aria-label='Anular' onClick={() => setVoidingId(m.id)}>
                        <IconBan size={16} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </BiomedTable>
      </Table.ScrollContainer>
      <Modal opened={voidingId !== null} onClose={() => setVoidingId(null)} title={<Text fw={700}>Anular mantenimiento</Text>}>
        <Stack gap='sm'>
          <Text size='sm'>El mantenimiento no se borra: queda anulado en la hoja de vida con su motivo.</Text>
          <Textarea label='Motivo' required minRows={2} value={reason} onChange={(e) => setReason(e.currentTarget.value)} data-testid='biomed-mant-motivo' />
          {error && <Alert color='red'>{error}</Alert>}
          <Group justify='flex-end'>
            <Button variant='default' onClick={() => setVoidingId(null)}>
              Cancelar
            </Button>
            <Button color='red' loading={busy} disabled={reason.trim().length < 5} onClick={() => void confirmVoid()}>
              Anular
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

/** One equipment (from its life record) or several (bulk maintenance from the inventory selection, 2026-11-30). */
export type MaintenanceTarget = { equipmentId: number; serial: string; intervalMonths: number | null } | { equipmentIds: number[] };

/**
 * «Nuevo mantenimiento». The responsible is the person registering it (2026-11-30, Calidad OLP): no field to fill.
 * With several equipment, the same maintenance is recorded for each one.
 */
export function MaintenanceModal({ idCompany, target, onClose, onDone }: { idCompany: number; target: MaintenanceTarget; onClose: () => void; onDone: (created: number) => void }) {
  const bulk = 'equipmentIds' in target;
  const [performedOn, setPerformedOn] = useState(today());
  const [kind, setKind] = useState<MaintenanceKind>('preventive');
  const [reportNumber, setReportNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<ChecklistItem[]>(SUGGESTED_CHECKLIST.map((item) => ({ item, result: 'ok' as CheckResult, note: null })));
  const [extraItem, setExtraItem] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const updateItem = (i: number, p: Partial<ChecklistItem>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const payload = { company: idCompany, performedOn, kind, reportNumber, notes, checklist: items };
      if (bulk) {
        const r = await sgcSend<{ created: number }>('/api/biomedica/inventario/bulk-maintenance', 'POST', { ...payload, equipmentIds: target.equipmentIds });
        onDone(r.created);
      } else {
        await sgcSend(`/api/biomedica/inventario/${target.equipmentId}/maintenance`, 'POST', payload);
        onDone(1);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      opened
      onClose={onClose}
      size='xl'
      title={<Text fw={700}>{bulk ? `Mantenimiento masivo · ${target.equipmentIds.length.toLocaleString('es-CO')} equipo(s)` : `Nuevo mantenimiento · ${target.serial}`}</Text>}
      closeOnClickOutside={false}
      data-testid='biomed-mant-modal'
    >
      <Stack gap='sm'>
        <SimpleGrid cols={{ base: 1, md: 2 }} spacing='xs'>
          <TextInput type='date' label='Fecha' required max={today()} value={performedOn} onChange={(e) => setPerformedOn(e.currentTarget.value)} {...noAutofill} data-testid='biomed-mant-fecha' />
          <TextInput label='Número de reporte' value={reportNumber} onChange={(e) => setReportNumber(e.currentTarget.value)} maxLength={50} {...noAutofill} />
        </SimpleGrid>
        <Text size='xs' c='dimmed'>
          Responsable: usted, quien registra el mantenimiento.{bulk ? ' Se registra el mismo mantenimiento en cada equipo seleccionado.' : ''}
        </Text>
        <div>
          <Text size='sm' fw={500} mb={4}>
            Tipo de mantenimiento
          </Text>
          <SegmentedControl value={kind} onChange={(v) => setKind(v as MaintenanceKind)} data={SELECTABLE_MAINTENANCE_KINDS.map((t) => ({ value: t, label: MAINTENANCE_KIND_LABELS[t] }))} data-testid='biomed-mant-tipo' />
          {kind === 'preventive' && (
            <Text size='xs' c='dimmed' mt={4}>
              {bulk
                ? 'Cada equipo calcula su próximo preventivo con su propia periodicidad.'
                : target.intervalMonths
                  ? `El próximo preventivo queda ${target.intervalMonths} mes(es) después.`
                  : 'Sin periodicidad en la hoja de vida: no se calcula el próximo preventivo.'}
            </Text>
          )}
        </div>
        <Card withBorder padding='xs' radius='md'>
          <Text size='sm' fw={600} mb={4}>
            Lista de chequeo
          </Text>
          <Stack gap={6}>
            {items.map((x, i) => (
              <Group key={x.item} gap='xs' wrap='nowrap'>
                <Text size='sm' w={180}>
                  {x.item}
                </Text>
                <SegmentedControl size='xs' value={x.result} onChange={(v) => updateItem(i, { result: v as CheckResult })} data={CHECK_RESULTS.map((r) => ({ value: r, label: CHECK_RESULT_LABELS[r] }))} />
                <TextInput size='xs' placeholder='Nota (opcional)' style={{ flex: 1 }} value={x.note ?? ''} onChange={(e) => updateItem(i, { note: e.currentTarget.value || null })} maxLength={300} {...noAutofill} />
                <ActionIcon variant='subtle' color='gray' aria-label='Quitar' onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}>
                  <IconTrash size={14} />
                </ActionIcon>
              </Group>
            ))}
            <Group gap='xs'>
              <TextInput size='xs' placeholder='Otro ítem' value={extraItem} onChange={(e) => setExtraItem(e.currentTarget.value)} maxLength={120} {...noAutofill} />
              <Button
                size='xs'
                variant='light'
                disabled={!extraItem.trim() || items.some((x) => x.item.toLowerCase() === extraItem.trim().toLowerCase())}
                onClick={() => {
                  setItems((xs) => [...xs, { item: extraItem.trim(), result: 'ok', note: null }]);
                  setExtraItem('');
                }}
              >
                Agregar
              </Button>
            </Group>
          </Stack>
        </Card>
        <Textarea label='Observaciones' minRows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} />
        {error && (
          <Alert color='red' icon={<IconAlertTriangle size={16} />}>
            {error}
          </Alert>
        )}
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={busy} disabled={!performedOn} onClick={() => void save()} data-testid='biomed-mant-guardar'>
            Registrar mantenimiento
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function FormRecordsPanel({ d }: { d: LifeRecordDto }) {
  if (d.formRecords.length === 0)
    return (
      <Text c='dimmed' size='sm'>
        Sin formatos diligenciados ligados al equipo. Los formatos de Ingeniería biomédica quedan aquí cuando se diligencian con la serie de este equipo.
      </Text>
    );
  return (
    <BiomedTable
      id='forms'
      columns={[
        { key: 'form', label: 'Formato', width: 180 },
        { key: 'activity', label: 'Actividad', width: 240 },
        { key: 'status', label: 'Estado', width: 120 },
        { key: 'date', label: 'Fecha', width: 150 },
        { key: 'by', label: 'Diligenció', width: 220 },
      ]}
      verticalSpacing='xs' fz='sm'
    >
      <Table.Tbody>
        {d.formRecords.map((r) => (
          <Table.Tr key={r.id}>
            <Table.Td>{r.code}</Table.Td>
            <Table.Td>{r.activity}</Table.Td>
            <Table.Td>{r.status}</Table.Td>
            <Table.Td>{formatDateTime(r.createdAt)}</Table.Td>
            <Table.Td>{r.createdBy}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </BiomedTable>
  );
}

function HistoryPanel({ d }: { d: LifeRecordDto }) {
  const summarize = (o: Record<string, unknown> | null) =>
    o
      ? Object.entries(o)
          .filter(([, x]) => x !== null && x !== undefined && x !== '')
          .map(([k, x]) => `${k}: ${k === 'estado' ? (STATUS_LABELS[x as EstadoEquipo] ?? String(x)) : Array.isArray(x) ? x.join(', ') : String(x)}`)
          .join(' · ')
      : '';
  return (
    <Table.ScrollContainer minWidth={700}>
      <BiomedTable
        id='history'
        columns={[
          { key: 'date', label: 'Fecha', width: 150 },
          { key: 'action', label: 'Acción', width: 180 },
          { key: 'before', label: 'Antes', width: 220 },
          { key: 'after', label: 'Después', width: 220 },
          { key: 'reason', label: 'Justificación', width: 240 },
          { key: 'by', label: 'Por', width: 200 },
        ]}
        verticalSpacing='xs' fz='sm' data-testid='biomed-inv-historial'
      >
        <Table.Tbody>
          {d.history.map((x) => (
            <Table.Tr key={x.id}>
              <Table.Td>{formatDateTime(x.at)}</Table.Td>
              <Table.Td>{historyActionLabel(x.action)}</Table.Td>
              <Table.Td>{summarize(x.before)}</Table.Td>
              <Table.Td>{summarize(x.after)}</Table.Td>
              <Table.Td>{x.reason ?? '—'}</Table.Td>
              <Table.Td>{x.actor}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </BiomedTable>
    </Table.ScrollContainer>
  );
}
