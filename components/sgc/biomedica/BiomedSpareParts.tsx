'use client';

import BiomedTable from './BiomedTable';
import { useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Group, Loader, Modal, NumberInput, SegmentedControl, SimpleGrid, Stack, Switch, Table, Text, TextInput, Textarea, Tooltip } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconHistory, IconPencil, IconPlus, IconSearch, IconAdjustments, IconFileSpreadsheet } from '@tabler/icons-react';
import { SheetImportModal } from './BiomedBulkTools';
import { sgcSend, useSgcFetch } from '../useSgcFetch';
import { MOVEMENT_KIND_LABELS, SPARE_PART_KIND_LABELS, type MovementKind, type SparePartDto, type SparePartKind, type SparePartMovementDto } from '../../../lib/biomedica/spareParts';

/**
 * SPARE PARTS AND SUPPLIES (Biomedical engineering, 2026-11-26): inventory separate from equipment. Inputs, outputs
 * (linked to the equipment where the part was used, by its serial) and adjustments with a reason; stock below the minimum
 * is highlighted; history.
 */
const noAutofill = { autoComplete: 'off', 'data-1p-ignore': 'true', 'data-lpignore': 'true' } as const;
const formatQty = (v: number) => v.toLocaleString('es-CO', { maximumFractionDigits: 2 });
const formatDateTime = (iso: string) => new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' });

export default function BiomedSpareParts({ idCompany }: { idCompany: number }) {
  const [kind, setKind] = useState<string>('');
  const [q, setQ] = useState('');
  const r = useSgcFetch<{ items: SparePartDto[] }>(`/api/biomedica/spare-parts?company=${idCompany}${kind ? `&kind=${kind}` : ''}${q.trim().length >= 2 ? `&q=${encodeURIComponent(q.trim())}` : ''}`);
  const [editing, setEditing] = useState<SparePartDto | 'new' | null>(null);
  const [moving, setMoving] = useState<{ part: SparePartDto; kind: MovementKind } | null>(null);
  const [historyId, setHistoryId] = useState<number | null>(null);
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const items = r.data?.items ?? [];
  const belowMin = items.filter((i) => i.active && i.belowMin).length;

  return (
    <Stack gap='sm' data-testid='biomed-repuestos'>
      <Group justify='space-between'>
        <Group gap='xs'>
          <SegmentedControl
            size='xs'
            value={kind}
            onChange={setKind}
            data={[
              { value: '', label: 'Todos' },
              { value: 'spare_part', label: 'Repuestos' },
              { value: 'supply', label: 'Insumos' },
            ]}
          />
          <TextInput size='xs' leftSection={<IconSearch size={14} />} placeholder='Buscar por nombre, código o modelo' value={q} onChange={(e) => setQ(e.currentTarget.value)} w={280} {...noAutofill} />
        </Group>
        <Group gap='xs'>
          <Button size='xs' variant='light' leftSection={<IconFileSpreadsheet size={14} />} onClick={() => setImporting(true)} data-testid='biomed-rep-import'>
            Cargue masivo (Excel)
          </Button>
          <Button size='xs' leftSection={<IconPlus size={14} />} onClick={() => setEditing('new')} data-testid='biomed-rep-nuevo'>
            Nuevo repuesto o insumo
          </Button>
        </Group>
      </Group>
      {message && (
        <Alert color='green' withCloseButton onClose={() => setMessage(null)}>
          {message}
        </Alert>
      )}
      {belowMin > 0 && (
        <Alert color='orange' variant='light'>
          {belowMin} referencia(s) en o por debajo de su existencia mínima.
        </Alert>
      )}
      {r.error && <Alert color='orange'>{r.error}</Alert>}
      {!r.data && !r.error && <Loader />}
      {r.data && (
        <BiomedTable
          id='spare-parts'
          columns={[
            { key: 'kind', label: 'Tipo', width: 110 },
            { key: 'code', label: 'Código', width: 120 },
            { key: 'name', label: 'Nombre', width: 240 },
            { key: 'model', label: 'Modelo compatible', width: 180 },
            { key: 'location', label: 'Ubicación', width: 140 },
            { key: 'stock', label: 'Existencia', width: 110, align: 'right' },
            { key: 'min', label: 'Mínimo', width: 100, align: 'right' },
            { key: 'actions', width: 130, fixed: true },
          ]}
          fz='sm' verticalSpacing='xs'
        >
          <Table.Tbody>
            {items.length === 0 && (
              <Table.Tr>
                <Table.Td colSpan={8}>
                  <Text c='dimmed' size='sm'>
                    Sin repuestos ni insumos registrados.
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
            {items.map((it) => (
              <Table.Tr key={it.id} style={it.active ? undefined : { opacity: 0.5 }}>
                <Table.Td>
                  <Badge variant='light' color={it.kind === 'spare_part' ? 'blue' : 'grape'}>
                    {SPARE_PART_KIND_LABELS[it.kind]}
                  </Badge>
                </Table.Td>
                <Table.Td>{it.code ?? '—'}</Table.Td>
                <Table.Td>{it.name}</Table.Td>
                <Table.Td>{it.compatibleModel ?? '—'}</Table.Td>
                <Table.Td>{it.location ?? '—'}</Table.Td>
                <Table.Td ta='right'>
                  <Text fw={600} c={it.belowMin ? 'orange' : undefined} size='sm'>
                    {formatQty(it.stock)} {it.unit}
                  </Text>
                </Table.Td>
                <Table.Td ta='right'>{it.minStock === null ? '—' : formatQty(it.minStock)}</Table.Td>
                <Table.Td>
                  <Group gap={2} wrap='nowrap'>
                    <Tooltip label='Entrada'>
                      <ActionIcon variant='subtle' color='green' aria-label='Entrada' disabled={!it.active} onClick={() => setMoving({ part: it, kind: 'in' })}>
                        <IconArrowDown size={16} />
                      </ActionIcon>
                    </Tooltip>
                    <Tooltip label='Salida (uso en un equipo)'>
                      <ActionIcon variant='subtle' color='red' aria-label='Salida' disabled={!it.active || it.stock <= 0} onClick={() => setMoving({ part: it, kind: 'out' })}>
                        <IconArrowUp size={16} />
                      </ActionIcon>
                    </Tooltip>
                    <Tooltip label='Ajuste por conteo'>
                      <ActionIcon variant='subtle' aria-label='Ajuste' disabled={!it.active} onClick={() => setMoving({ part: it, kind: 'adjustment' })}>
                        <IconAdjustments size={16} />
                      </ActionIcon>
                    </Tooltip>
                    <Tooltip label='Historial'>
                      <ActionIcon variant='subtle' aria-label='Historial' onClick={() => setHistoryId(it.id)}>
                        <IconHistory size={16} />
                      </ActionIcon>
                    </Tooltip>
                    <Tooltip label='Editar datos'>
                      <ActionIcon variant='subtle' aria-label='Editar' onClick={() => setEditing(it)}>
                        <IconPencil size={16} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </BiomedTable>
      )}
      {editing && (
        <SparePartModal
          idCompany={idCompany}
          part={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            r.reload();
          }}
        />
      )}
      {moving && (
        <MovementModal
          idCompany={idCompany}
          part={moving.part}
          kind={moving.kind}
          onClose={() => setMoving(null)}
          onDone={() => {
            setMoving(null);
            r.reload();
          }}
        />
      )}
      {importing && (
        <SheetImportModal
          idCompany={idCompany}
          title='Cargue masivo de repuestos e insumos'
          description='Una fila por repuesto o insumo. Si el código ya existe, la fila actualiza sus datos (la existencia solo cambia con movimientos); si es nuevo, se crea con su existencia inicial. Primero se simula.'
          templateUrl='/api/biomedica/spare-parts/template'
          templateName='plantilla-repuestos-insumos.xlsx'
          importUrl='/api/biomedica/spare-parts/import'
          summary={(res) => `${Number(res.created ?? 0).toLocaleString('es-CO')} nuevo(s) · ${Number(res.updated ?? 0).toLocaleString('es-CO')} actualizado(s)`}
          onClose={() => setImporting(false)}
          onDone={(msg) => {
            setImporting(false);
            setMessage(msg);
            r.reload();
          }}
        />
      )}
      {historyId !== null && <HistoryModal idCompany={idCompany} id={historyId} onClose={() => setHistoryId(null)} />}
    </Stack>
  );
}

function SparePartModal({ idCompany, part, onClose, onDone }: { idCompany: number; part: SparePartDto | null; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({
    kind: part?.kind ?? ('spare_part' as SparePartKind),
    code: part?.code ?? '',
    name: part?.name ?? '',
    unit: part?.unit ?? 'unidad',
    compatibleModel: part?.compatibleModel ?? '',
    location: part?.location ?? '',
    minStock: part?.minStock ?? ('' as number | string),
    itemCodeSap: part?.itemCodeSap ?? '',
    active: part?.active ?? true,
    initialStock: '' as number | string,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const update = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await sgcSend('/api/biomedica/spare-parts', 'POST', { company: idCompany, id: part?.id ?? null, ...v });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal opened onClose={onClose} size='lg' title={<Text fw={700}>{part ? `Editar · ${part.name}` : 'Nuevo repuesto o insumo'}</Text>}>
      <Stack gap='sm'>
        <SegmentedControl
          value={v.kind}
          onChange={(x) => update({ kind: x as SparePartKind })}
          data={[
            { value: 'spare_part', label: 'Repuesto' },
            { value: 'supply', label: 'Insumo' },
          ]}
          w='fit-content'
        />
        <SimpleGrid cols={2} spacing='xs'>
          <TextInput label='Nombre' required value={v.name} onChange={(e) => update({ name: e.currentTarget.value })} {...noAutofill} />
          <TextInput label='Código' value={v.code} onChange={(e) => update({ code: e.currentTarget.value })} {...noAutofill} />
          <TextInput label='Unidad' value={v.unit} onChange={(e) => update({ unit: e.currentTarget.value })} {...noAutofill} />
          <TextInput label='Modelo compatible' value={v.compatibleModel} onChange={(e) => update({ compatibleModel: e.currentTarget.value })} {...noAutofill} />
          <TextInput label='Ubicación' value={v.location} onChange={(e) => update({ location: e.currentTarget.value })} {...noAutofill} />
          <NumberInput label='Existencia mínima' min={0} decimalScale={2} value={v.minStock} onChange={(x) => update({ minStock: x })} />
          <TextInput label='Artículo de SAP (opcional)' value={v.itemCodeSap} onChange={(e) => update({ itemCodeSap: e.currentTarget.value })} {...noAutofill} />
          {!part && <NumberInput label='Existencia inicial' min={0} decimalScale={2} value={v.initialStock} onChange={(x) => update({ initialStock: x })} />}
        </SimpleGrid>
        {part && <Switch label='Activo' checked={v.active} onChange={(e) => update({ active: e.currentTarget.checked })} />}
        {part && (
          <Text size='xs' c='dimmed'>
            La existencia no se edita aquí: cambia con entradas, salidas y ajustes.
          </Text>
        )}
        {error && <Alert color='red'>{error}</Alert>}
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={busy} disabled={v.name.trim().length < 2} onClick={() => void save()} data-testid='biomed-rep-guardar'>
            Guardar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function MovementModal({ idCompany, part, kind, onClose, onDone }: { idCompany: number; part: SparePartDto; kind: MovementKind; onClose: () => void; onDone: () => void }) {
  const [quantity, setQuantity] = useState<number | string>(kind === 'adjustment' ? part.stock : '');
  const [serial, setSerial] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = kind === 'adjustment' ? 'Ajuste por conteo' : MOVEMENT_KIND_LABELS[kind];
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      let equipmentId: number | null = null;
      if (kind === 'out' && serial.trim()) {
        const res = await fetch(`/api/biomedica/inventario?company=${idCompany}&q=${encodeURIComponent(serial.trim())}&pageSize=5`, { cache: 'no-store' });
        const d = (await res.json().catch(() => ({}))) as { equipos?: { id: number; serie: string }[] }; // english-check-ignore: legacy inventory API field
        const match = (d.equipos ?? []).find((x) => x.serie.toLowerCase() === serial.trim().toLowerCase());
        if (!match) throw new Error(`No hay un equipo con la serie ${serial.trim()} en el inventario.`);
        equipmentId = match.id;
      }
      await sgcSend(`/api/biomedica/spare-parts/${part.id}`, 'POST', { company: idCompany, kind, quantity, equipmentId, reference, notes });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal opened onClose={onClose} title={<Text fw={700}>{title} · {part.name}</Text>}>
      <Stack gap='sm'>
        <Text size='sm' c='dimmed'>
          Existencia actual: {formatQty(part.stock)} {part.unit}
        </Text>
        <NumberInput label={kind === 'adjustment' ? 'Existencia contada' : 'Cantidad'} required min={0} decimalScale={2} value={quantity} onChange={setQuantity} data-testid='biomed-rep-cantidad' />
        {kind === 'out' && <TextInput label='Serie del equipo donde se usó (opcional)' value={serial} onChange={(e) => setSerial(e.currentTarget.value)} {...noAutofill} />}
        <TextInput label='Referencia (factura, reporte de mantenimiento…)' value={reference} onChange={(e) => setReference(e.currentTarget.value)} maxLength={100} {...noAutofill} />
        <Textarea label={kind === 'adjustment' ? 'Motivo del ajuste' : 'Observación'} required={kind === 'adjustment'} minRows={2} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} />
        {error && <Alert color='red'>{error}</Alert>}
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={busy} disabled={quantity === '' || (kind === 'adjustment' && notes.trim().length < 5)} onClick={() => void save()} data-testid='biomed-rep-mover'>
            Registrar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function HistoryModal({ idCompany, id, onClose }: { idCompany: number; id: number; onClose: () => void }) {
  const h = useSgcFetch<{ sparePart: SparePartDto; movements: SparePartMovementDto[] }>(`/api/biomedica/spare-parts/${id}?company=${idCompany}`);
  return (
    <Modal opened onClose={onClose} size='xl' title={<Text fw={700}>Historial · {h.data?.sparePart.name ?? '…'}</Text>}>
      {h.error ? (
        <Alert color='orange'>{h.error}</Alert>
      ) : !h.data ? (
        <Loader />
      ) : (
        <BiomedTable
          id='spare-part-moves'
          columns={[
            { key: 'date', label: 'Fecha', width: 150 },
            { key: 'kind', label: 'Movimiento', width: 130 },
            { key: 'qty', label: 'Cantidad', width: 100, align: 'right' },
            { key: 'left', label: 'Queda', width: 100, align: 'right' },
            { key: 'equipment', label: 'Equipo', width: 160 },
            { key: 'ref', label: 'Referencia / observación', width: 280 },
            { key: 'by', label: 'Por', width: 200 },
          ]}
          fz='sm' verticalSpacing='xs'
        >
          <Table.Tbody>
            {h.data.movements.map((m) => (
              <Table.Tr key={m.id}>
                <Table.Td>{formatDateTime(m.at)}</Table.Td>
                <Table.Td>{MOVEMENT_KIND_LABELS[m.kind]}</Table.Td>
                <Table.Td ta='right'>{formatQty(m.quantity)}</Table.Td>
                <Table.Td ta='right'>{formatQty(m.resultingStock)}</Table.Td>
                <Table.Td>{m.equipment ?? '—'}</Table.Td>
                <Table.Td>{[m.reference, m.notes].filter(Boolean).join(' · ') || '—'}</Table.Td>
                <Table.Td>{m.actor}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </BiomedTable>
      )}
    </Modal>
  );
}
