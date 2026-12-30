'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Collapse, Group, List, Loader, Text } from '@mantine/core';
import { IconAlertTriangle, IconFileInvoice, IconPencil, IconSparkles } from '@tabler/icons-react';
import TableFieldInput from '../../app/(hub)/process/request-general/create-request/TableFieldInput';
import { brandName } from '../../lib/brand/config';
import type { LegalizationView } from '../../lib/legalizations/draftService';
import type { TableRow } from '../../lib/requests-general/tableField';
import TableFieldView from '../request-general/TableFieldView';

const STATE_COLOR: Record<string, string> = { Borrador: 'blue', Contabilizada: 'teal', Aprobada: 'teal' }; // english-check-ignore: state names that the UI shows
/** While the agent reads, the card looks for the result by itself. */
const REFRESH_MS = 10_000;
const pesos = (n: number) => `$ ${Math.round(n).toLocaleString('es-CO')}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Legalization of a payment request: the agent that reads the invoices, what it had doubts about, the suppliers that
 * SAP does not have and the draft. It shows nothing in other requests, nor before the authorization.
 */
export default function LegalizationCard({ requestId, phone = false }: { requestId: number; phone?: boolean }) {
  const [view, setView] = useState<LegalizationView | null>(null);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState('');
  const [open, setOpen] = useState(false);
  /** Rows being corrected by hand. */
  const [editing, setEditing] = useState<TableRow[] | null>(null);
  const reader = view?.reader ?? null;

  const load = useCallback(async (): Promise<LegalizationView | null> => {
    const response = await fetch(`/api/legalizations/draft?requestId=${requestId}`, { cache: 'no-store' });
    const data = response.ok ? await response.json() : null;
    return data?.applies ? data : null;
  }, [requestId]);

  useEffect(() => {
    let current = true;
    setView(null);
    setFailure('');
    setEditing(null);
    load().then((data) => current && setView(data)).catch(() => undefined);
    return () => {
      current = false;
    };
  }, [load]);

  useEffect(() => {
    if (!reader) return;
    const timer = setInterval(() => void load().then((data) => data && setView(data)).catch(() => undefined), REFRESH_MS);
    return () => clearInterval(timer);
  }, [reader, load]);

  const send = async (body: { rows?: TableRow[]; read?: true } = {}) => {
    setWorking(true);
    setFailure('');
    try {
      const response = await fetch('/api/legalizations/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, ...body }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'No se pudo completar. Intenta de nuevo.');
      setView(data);
      setEditing(null);
    } catch (error) {
      setFailure((error as Error).message);
    } finally {
      setWorking(false);
    }
  };

  if (!view) return null;
  const { draft, problems, suppliers, warnings, canCreate, rows, columns, invoicesTotal, amount } = view;
  const difference = rows.length > 0 && amount > 0 && Math.round(invoicesTotal) !== Math.round(amount);
  const mayAct = canCreate && !draft && !reader && !editing;
  return (
    <Card withBorder radius='md' p='md' shadow='sm' style={{ background: 'var(--app-surface)', borderColor: 'var(--app-border)' }} data-testid='legalization'>
      <Group justify='space-between' gap='xs'>
        <Group gap='xs' wrap='nowrap'>
          <IconFileInvoice size={18} aria-hidden />
          <Text fw={600}>Legalización en SAP</Text>
        </Group>
        {draft?.state && <Badge color={STATE_COLOR[draft.state] ?? 'gray'} variant='light'>{draft.state}</Badge>}
      </Group>

      {reader && (
        <Group gap='xs' mt='xs' wrap='nowrap'>
          <Loader size='xs' aria-hidden />
          <Text size='sm'>{reader} está leyendo las facturas. Puedes cerrar esta página.</Text>
        </Group>
      )}
      {draft && (
        <>
          <Text mt='xs'>
            Número <b>{draft.number}</b>
            {draft.lines > 0 && ` · ${plural(draft.lines, 'línea', 'líneas')} · ${pesos(draft.total)}`}
            {draft.journal && ` · asiento ${draft.journal}`}
          </Text>
          {draft.state === 'Borrador' && <Text size='sm' c='dimmed' mt={4}>Ábrela en SAP, en el módulo Legalizaciones, para revisarla y contabilizarla. Después resuelve esta tarea.</Text>}
          {!draft.complete && <Alert mt='sm' color='orange' icon={<IconAlertTriangle size={18} />}>Las líneas no suman el total. Revísala en SAP antes de contabilizar.</Alert>}
        </>
      )}
      {!draft && !reader && suppliers.length > 0 && (
        <Alert mt='sm' color='orange' icon={<IconAlertTriangle size={18} />} title={suppliers.length === 1 ? 'Falta crear un proveedor en SAP' : `Falta crear ${suppliers.length} proveedores en SAP`}>
          <List size='sm' spacing={4}>
            {suppliers.map(({ nit, name }) => <List.Item key={nit}>{name && <b>{name} · </b>}NIT {nit}</List.Item>)}
          </List>
          <Text size='sm' mt='xs'>Los datos están en las facturas adjuntas. Al resolver la tarea Crear proveedor en SAP, {brandName()} crea el borrador.</Text>
        </Alert>
      )}
      {!draft && !reader && problems.length > 0 && (
        <Alert mt='sm' color='orange' icon={<IconAlertTriangle size={18} />} title='No se creó el borrador'>
          <List size='sm' spacing={4}>
            {problems.map((problem) => <List.Item key={problem}>{problem}</List.Item>)}
          </List>
        </Alert>
      )}
      {!reader && rows.length > 0 && (warnings.length > 0 || difference) && draft?.state !== 'Contabilizada' && (
        <Alert mt='sm' color='yellow' title='Revisa antes de contabilizar'>
          <List size='sm' spacing={4}>
            {difference && <List.Item>Las facturas suman {pesos(invoicesTotal)} y la solicitud pide {pesos(amount)}.</List.Item>}
            {warnings.map((warning) => <List.Item key={warning}>{warning}</List.Item>)}
          </List>
        </Alert>
      )}

      {editing && (
        <div style={{ marginTop: 12 }}>
          <TableFieldInput label='Tabla Legalizaciones' required={false} columns={columns} rows={editing} onChange={setEditing} cards={phone} />
          <Group mt='sm' gap='xs'>
            <Button loading={working} disabled={!editing.length} onClick={() => void send({ rows: editing })}>Guardar y crear borrador</Button>
            <Button variant='default' disabled={working} onClick={() => setEditing(null)}>Cancelar</Button>
          </Group>
        </div>
      )}
      {!editing && (rows.length > 0 || mayAct) && (
        <Group mt='sm' gap='xs'>
          {mayAct && rows.length > 0 && <Button loading={working} onClick={() => void send()}>Crear borrador</Button>}
          {mayAct && rows.length > 0 && <Button variant='default' disabled={working} leftSection={<IconPencil size={16} />} onClick={() => setEditing(rows)}>Corregir</Button>}
          {mayAct && <Button variant={rows.length ? 'default' : 'filled'} loading={working && !rows.length} disabled={working} leftSection={<IconSparkles size={16} />} onClick={() => void send({ read: true })}>{rows.length ? 'Leer de nuevo' : 'Leer facturas'}</Button>}
          {rows.length > 0 && <Button variant='subtle' onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Ocultar facturas' : `Ver ${plural(rows.length, 'fila', 'filas')}`}</Button>}
        </Group>
      )}
      <Collapse in={open && !editing}>
        <div style={{ marginTop: 12 }}><TableFieldView label='Tabla Legalizaciones' columns={columns} rows={rows} /></div>
      </Collapse>
      {failure && <Text mt='xs' size='sm' c='red' role='alert'>{failure}</Text>}
    </Card>
  );
}
