'use client';

import BiomedTable from './BiomedTable';
import { useEffect, useState } from 'react';
import { Alert, Button, FileInput, Group, Loader, Modal, NumberInput, Select, Stack, Table, Text, TextInput, Textarea } from '@mantine/core';
import { IconAlertTriangle, IconCheck, IconDownload, IconFileSpreadsheet, IconUpload } from '@tabler/icons-react';
import { sgcSend, useSgcFetch } from '../useSgcFetch';

/** Biomedical engineers of the company and whether the user administers the schedule (2026-12-15). */
export type EngineersInfo = { canAdmin: boolean; engineers: { email: string; name: string }[] };
export const useBiomedEngineers = (idCompany: number) => useSgcFetch<EngineersInfo>(`/api/biomedica/engineers?company=${idCompany}`);

/**
 * Bulk tools of Biomedical engineering (2026-11-30, Calidad OLP: with 6,128 pumps nothing can be done one by one):
 * scheduling for a selection, Excel loads (template, simulate, load), the SAP delivery point picker for distribution
 * and the life records ZIP download.
 */

const noAutofill = { autoComplete: 'off', 'data-1p-ignore': 'true', 'data-lpignore': 'true' } as const;

async function errorText(res: Response, fallback: string) {
  return ((await res.json().catch(() => ({}))) as { error?: string }).error ?? `${fallback} (HTTP ${res.status}).`;
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Downloads a file produced by the server (template or ZIP). */
export async function downloadFromServer(url: string, fileName: string, init?: RequestInit) {
  const res = await fetch(url, { credentials: 'include', cache: 'no-store', ...init });
  if (!res.ok) throw new Error(await errorText(res, 'No se pudo descargar el archivo'));
  saveBlob(await res.blob(), fileName);
}

/** Life records of the selected equipment in a ZIP (customer / delivery point / serial). */
export async function downloadLifeRecordsZip(idCompany: number, equipmentIds: number[]) {
  await downloadFromServer('/api/biomedica/inventario/life-records-zip', `hojas-de-vida-${new Date().toISOString().slice(0, 10)}.zip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ company: idCompany, equipmentIds }),
  });
}

/** QR labels (PDF) of the selected equipment, opened in a new tab to print (2026-12-15). */
export async function openQrLabels(idCompany: number, equipmentIds: number[]) {
  const win = window.open('', '_blank');
  const res = await fetch('/api/biomedica/inventario/qr-labels', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company: idCompany, equipmentIds }), credentials: 'include' });
  if (!res.ok) {
    win?.close();
    throw new Error(await errorText(res, 'No se pudieron generar las etiquetas'));
  }
  const url = URL.createObjectURL(await res.blob());
  if (win) win.location.href = url;
  else window.open(url, '_blank');
}

/** «Programar mantenimiento» for the selected equipment: one date and, optionally, the interval. */
export function ScheduleModal({ idCompany, equipmentIds, onClose, onDone }: { idCompany: number; equipmentIds: number[]; onClose: () => void; onDone: (n: number) => void }) {
  const [scheduledOn, setScheduledOn] = useState('');
  const [interval, setInterval] = useState<number | string>('');
  const [engineer, setEngineer] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const info = useBiomedEngineers(idCompany);
  const canAdmin = info.data?.canAdmin ?? false;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await sgcSend<{ scheduled: number }>('/api/biomedica/inventario/maintenance-schedule', 'POST', {
        company: idCompany,
        equipmentIds,
        scheduledOn,
        intervalMonths: interval === '' ? null : interval,
        ...(engineer ? { engineerEmail: engineer } : {}),
        reason,
      });
      onDone(r.scheduled);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal opened onClose={onClose} title={<Text fw={700}>Programar mantenimiento · {equipmentIds.length.toLocaleString('es-CO')} equipo(s)</Text>} data-testid='biomed-schedule-modal'>
      <Stack gap='sm'>
        <Text size='sm' c='dimmed'>
          La fecha queda como próximo mantenimiento de cada equipo y se ve en el cronograma. Cuando se registre el preventivo, la programación se cierra sola.
        </Text>
        <TextInput type='date' label='Fecha programada' required value={scheduledOn} onChange={(e) => setScheduledOn(e.currentTarget.value)} {...noAutofill} data-testid='biomed-schedule-date' />
        <NumberInput label='Periodicidad del preventivo (meses, opcional)' min={1} max={120} allowDecimal={false} value={interval} onChange={setInterval} />
        <Select
          label='Responsable del mantenimiento'
          placeholder='Ingeniero biomédico (opcional)'
          clearable
          searchable
          data={(info.data?.engineers ?? []).map((x) => ({ value: x.email, label: x.name }))}
          value={engineer}
          onChange={setEngineer}
          data-testid='biomed-schedule-engineer'
        />
        <Textarea
          label='Justificación'
          description='Obligatoria si cambia una fecha o un responsable ya programados. Queda en la hoja de vida.'
          autosize
          minRows={2}
          maxLength={1000}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          data-testid='biomed-schedule-reason'
        />
        <Text size='xs' c='dimmed'>
          La fecha se puede adelantar, pero no pasar la fecha máxima del mantenimiento. Al responsable le llega un correo.
        </Text>
        {info.data && !canAdmin && (
          <Alert color='yellow' icon={<IconAlertTriangle size={16} />}>
            Solo los administradores del módulo programan o reprograman mantenimientos.
          </Alert>
        )}
        {error && (
          <Alert color='red' icon={<IconAlertTriangle size={16} />}>
            {error}
          </Alert>
        )}
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={busy} disabled={!scheduledOn || !canAdmin} onClick={() => void save()} data-testid='biomed-schedule-save'>
            Programar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

interface ImportResult {
  sheet?: string;
  read: number;
  errors: { row: number; reason: string; serial?: string | null; name?: string | null }[];
  applied?: number | boolean;
  [k: string]: unknown;
}

/** Excel load like the other bulk loads of SynerLink: «Descargar plantilla», «Subir archivo», «Simular» and «Cargar». */
export function SheetImportModal({
  idCompany,
  title,
  description,
  templateUrl,
  templateName,
  importUrl,
  summary,
  onClose,
  onDone,
  withReason = false,
}: {
  idCompany: number;
  title: string;
  description: string;
  templateUrl: string;
  templateName: string;
  importUrl: string;
  /** Counts to show after simulating (e.g. «120 nuevos · 4 actualizados»). */
  summary: (r: ImportResult) => string;
  onClose: () => void;
  onDone: (message: string) => void;
  /** 2026-12-15: asks for a reason that goes with the load (rescheduling). */
  withReason?: boolean;
}) {
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState<'template' | 'simulate' | 'apply' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const send = async (mode: 'simulate' | 'apply') => {
    if (!file) return;
    setBusy(mode);
    setError(null);
    try {
      const fd = new FormData();
      fd.set('company', String(idCompany));
      fd.set('mode', mode);
      fd.set('file', file);
      if (withReason) fd.set('reason', reason);
      const res = await fetch(importUrl, { method: 'POST', body: fd, credentials: 'include' });
      if (!res.ok) throw new Error(await errorText(res, 'No se pudo procesar el archivo'));
      const r = (await res.json()) as ImportResult;
      if (mode === 'apply') onDone(`Cargue aplicado: ${summary(r)}.`);
      else setResult(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const template = async () => {
    setBusy('template');
    setError(null);
    try {
      await downloadFromServer(`${templateUrl}?company=${idCompany}`, templateName);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal opened onClose={onClose} size='xl' title={<Text fw={700}>{title}</Text>} closeOnClickOutside={false} data-testid='biomed-sheet-import'>
      <Stack gap='sm'>
        <Text size='sm' c='dimmed'>
          {description}
        </Text>
        <Group gap='xs' align='flex-end'>
          <Button variant='light' leftSection={<IconDownload size={16} />} loading={busy === 'template'} onClick={() => void template()}>
            Descargar plantilla
          </Button>
          <FileInput
            label='Subir archivo'
            placeholder='Excel (.xlsx)'
            accept='.xlsx'
            leftSection={<IconFileSpreadsheet size={16} />}
            value={file}
            onChange={(f) => {
              setFile(f);
              setResult(null);
            }}
            w={280}
            clearable
          />
          <Button leftSection={<IconUpload size={16} />} disabled={!file} loading={busy === 'simulate'} onClick={() => void send('simulate')} data-testid='biomed-sheet-simulate'>
            Simular
          </Button>
        </Group>
        {withReason && (
          <Textarea
            label='Justificación'
            description='Obligatoria si el archivo cambia fechas o responsables ya programados.'
            autosize
            minRows={2}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.currentTarget.value)}
          />
        )}
        {error && (
          <Alert color='red' icon={<IconAlertTriangle size={16} />}>
            {error}
          </Alert>
        )}
        {result && (
          <>
            <Alert color={result.errors.length ? 'orange' : 'green'} icon={result.errors.length ? <IconAlertTriangle size={16} /> : <IconCheck size={16} />}>
              {result.read.toLocaleString('es-CO')} fila(s) leída(s){result.sheet ? ` de la hoja ${result.sheet}` : ''}: {summary(result)}.
              {result.errors.length ? ` ${result.errors.length.toLocaleString('es-CO')} con error: corríjalas y vuelva a simular.` : ' Sin errores.'}
            </Alert>
            {result.errors.length > 0 && (
              <Table.ScrollContainer minWidth={500} mah={260}>
                <BiomedTable
                  id='import-errors'
                  columns={[
                    { key: 'row', label: 'Fila', width: 70 },
                    { key: 'data', label: 'Dato', width: 200 },
                    { key: 'error', label: 'Error', width: 360 },
                  ]}
                  fz='sm' verticalSpacing={4}
                >
                  <Table.Tbody>
                    {result.errors.map((e) => (
                      <Table.Tr key={`${e.row}-${e.reason}`}>
                        <Table.Td>{e.row}</Table.Td>
                        <Table.Td>{e.serial ?? e.name ?? '—'}</Table.Td>
                        <Table.Td>{e.reason}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </BiomedTable>
              </Table.ScrollContainer>
            )}
          </>
        )}
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button color='green' disabled={!result || result.errors.length > 0} loading={busy === 'apply'} onClick={() => void send('apply')} data-testid='biomed-sheet-apply'>
            Cargar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export interface DeliveryPointValue {
  customerCode: string;
  customerName: string;
  shipToCode: string;
}

/** SAP customer and one of its delivery points (2026-11-30: the only places where an equipment can be distributed). */
export function DeliveryPointPicker({ idCompany, value, onChange }: { idCompany: number; value: DeliveryPointValue | null; onChange: (v: DeliveryPointValue | null) => void }) {
  const [q, setQ] = useState('');
  const [customers, setCustomers] = useState<{ cardCode: string; cardName: string; city: string }[]>([]);
  const [customer, setCustomer] = useState<{ cardCode: string; cardName: string } | null>(value ? { cardCode: value.customerCode, cardName: value.customerName } : null);
  const [points, setPoints] = useState<{ code: string; street: string; city: string; isDefault: boolean }[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2 || (customer && text === `${customer.cardCode} · ${customer.cardName}`)) return;
    const t = setTimeout(() => {
      setLoading(true);
      fetch(`/api/biomedica/sap-customers?company=${idCompany}&q=${encodeURIComponent(text)}`, { cache: 'no-store' })
        .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error(await errorText(r, 'No se pudo buscar en SAP')))))
        .then((d: { customers?: typeof customers }) => {
          setCustomers(d.customers ?? []);
          setError(null);
        })
        .catch((e: Error) => setError(e.message))
        .finally(() => setLoading(false));
    }, 350);
    return () => clearTimeout(t);
  }, [q, idCompany, customer]);

  useEffect(() => {
    if (!customer) {
      setPoints(null);
      return;
    }
    setPoints(null);
    fetch(`/api/biomedica/sap-customers?company=${idCompany}&cardCode=${encodeURIComponent(customer.cardCode)}`, { cache: 'no-store' })
      .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error(await errorText(r, 'No se pudieron leer los puntos de entrega')))))
      .then((d: { points?: { code: string; street: string; city: string; isDefault: boolean }[] }) => {
        const list = d.points ?? [];
        setPoints(list);
        setError(null);
        const def = list.find((p) => p.isDefault) ?? (list.length === 1 ? list[0] : undefined);
        if (def && !value) onChange({ customerCode: customer.cardCode, customerName: customer.cardName, shipToCode: def.code });
      })
      .catch((e: Error) => setError(e.message));
    // onChange/value only seed the default point when the customer changes (not dependencies on purpose).
  }, [customer, idCompany]);

  return (
    <Stack gap='xs' data-testid='biomed-delivery-point'>
      <Select
        label='Cliente (SAP)'
        required
        searchable
        placeholder='Escriba el nombre o el código del cliente'
        searchValue={q}
        onSearchChange={setQ}
        data={customers.map((c) => ({ value: c.cardCode, label: `${c.cardCode} · ${c.cardName}${c.city ? ` (${c.city})` : ''}` }))}
        value={customer?.cardCode ?? null}
        onChange={(code) => {
          const c = customers.find((x) => x.cardCode === code) ?? null;
          setCustomer(c ? { cardCode: c.cardCode, cardName: c.cardName } : null);
          onChange(null);
        }}
        rightSection={loading ? <Loader size={14} /> : undefined}
        nothingFoundMessage={q.trim().length < 2 ? 'Escriba al menos 2 letras' : 'Sin clientes con ese texto'}
        filter={({ options }) => options}
        {...noAutofill}
      />
      {customer && (
        <Select
          label='Punto de entrega (SAP)'
          required
          placeholder={points === null ? 'Cargando…' : points.length ? 'Elija el punto de entrega' : 'El cliente no tiene puntos de entrega en SAP'}
          data={(points ?? []).map((p) => ({ value: p.code, label: `${p.code}${p.street ? ` · ${p.street}` : ''}${p.city ? ` · ${p.city}` : ''}` }))}
          value={value?.shipToCode ?? null}
          onChange={(code) => onChange(code ? { customerCode: customer.cardCode, customerName: customer.cardName, shipToCode: code } : null)}
          disabled={!points?.length}
          data-testid='biomed-delivery-point-select'
        />
      )}
      {error && (
        <Alert color='orange' p='xs'>
          {error}
        </Alert>
      )}
    </Stack>
  );
}
