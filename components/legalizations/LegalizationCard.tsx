'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Collapse, Group, List, Text } from '@mantine/core';
import { IconAlertTriangle, IconFileInvoice } from '@tabler/icons-react';
import { brandName } from '../../lib/brand/config';
import type { LegalizationView } from '../../lib/legalizations/draftService';
import type { TableRow } from '../../lib/requests-general/tableField';
import TableFieldView from '../request-general/TableFieldView';
import InvoiceReader from './InvoiceReader';

const STATE_COLOR: Record<string, string> = { Borrador: 'blue', Contabilizada: 'teal', Aprobada: 'teal' }; // english-check-ignore: state names that the UI shows
const pesos = (n: number) => `$ ${Math.round(n).toLocaleString('es-CO')}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Legalization of a payment request, for accounting: the invoices that the agent read, the suppliers that SAP does not
 * have and the draft. It shows nothing in other requests, nor before the flow reaches accounting.
 */
export default function LegalizationCard({ requestId, inTask = false }: {
  requestId: number;
  /** In the page of the task, the reading starts when its owner opens it. */
  inTask?: boolean;
}) {
  const [view, setView] = useState<LegalizationView | null>(null);
  const [creating, setCreating] = useState(false);
  const [failure, setFailure] = useState('');
  const [open, setOpen] = useState(false);
  /** Reads again the invoices of a request that already has the table. */
  const [again, setAgain] = useState(false);

  useEffect(() => {
    let current = true;
    setView(null);
    setFailure('');
    setAgain(false);
    fetch(`/api/legalizations/draft?requestId=${requestId}`, { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: LegalizationView | null) => current && setView(data?.applies ? data : null))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [requestId]);

  const create = useCallback(async (rows?: TableRow[]) => {
    const response = await fetch('/api/legalizations/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, ...(rows ? { rows } : {}) }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'No se pudo crear el borrador. Intenta de nuevo.');
    setView(data);
    setAgain(false);
  }, [requestId]);

  const retry = async () => {
    setCreating(true);
    setFailure('');
    try {
      await create();
    } catch (error) {
      setFailure((error as Error).message);
    } finally {
      setCreating(false);
    }
  };

  if (!view) return null;
  const { draft, problems, suppliers, canCreate, rows, columns, invoicesTotal, amount } = view;
  const reading = !draft && canCreate && (rows.length === 0 || again);
  const difference = rows.length > 0 && amount > 0 && Math.round(invoicesTotal) !== Math.round(amount);
  return (
    <Card withBorder radius='md' p='md' shadow='sm' style={{ background: 'var(--app-surface)', borderColor: 'var(--app-border)' }} data-testid='legalization'>
      <Group justify='space-between' gap='xs'>
        <Group gap='xs' wrap='nowrap'>
          <IconFileInvoice size={18} aria-hidden />
          <Text fw={600}>Legalización en SAP</Text>
        </Group>
        {draft?.state && <Badge color={STATE_COLOR[draft.state] ?? 'gray'} variant='light'>{draft.state}</Badge>}
      </Group>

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

      {!draft && !reading && suppliers.length > 0 && (
        <Alert mt='sm' color='orange' icon={<IconAlertTriangle size={18} />} title={suppliers.length === 1 ? 'Falta crear un proveedor en SAP' : `Falta crear ${suppliers.length} proveedores en SAP`}>
          <List size='sm' spacing={4}>
            {suppliers.map(({ nit, name }) => <List.Item key={nit}>{name && <b>{name} · </b>}NIT {nit}</List.Item>)}
          </List>
          <Text size='sm' mt='xs'>Los datos están en las facturas adjuntas. Al resolver la tarea Crear proveedor en SAP, {brandName()} crea el borrador.</Text>
        </Alert>
      )}
      {!draft && !reading && problems.length > 0 && (
        <Alert mt='sm' color='orange' icon={<IconAlertTriangle size={18} />} title='No se creó el borrador'>
          <List size='sm' spacing={4}>
            {problems.map((problem) => <List.Item key={problem}>{problem}</List.Item>)}
          </List>
        </Alert>
      )}
      {!draft && !canCreate && rows.length === 0 && <Text size='sm' c='dimmed' mt='xs'>Contabilidad está revisando las facturas.</Text>}

      {reading && <InvoiceReader requestId={requestId} agentCode={view.agentCode} columns={columns} autoStart={inTask && view.isMine && rows.length === 0} onReady={create} />}

      {rows.length > 0 && !reading && (
        <>
          {difference && <Alert mt='sm' color='yellow' p='xs'>Las facturas suman {pesos(invoicesTotal)} y la solicitud pide {pesos(amount)}.</Alert>}
          <Group mt='sm' gap='xs'>
            {!draft && canCreate && <Button onClick={() => void retry()} loading={creating}>Crear borrador</Button>}
            {!draft && canCreate && <Button variant='default' disabled={creating} onClick={() => setAgain(true)}>Leer de nuevo</Button>}
            <Button variant='subtle' onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Ocultar facturas' : `Ver ${plural(rows.length, 'fila', 'filas')}`}</Button>
          </Group>
          <Collapse in={open}>
            <div style={{ marginTop: 12 }}><TableFieldView label='Tabla Legalizaciones' columns={columns} rows={rows} /></div>
          </Collapse>
        </>
      )}
      {failure && <Text mt='xs' size='sm' c='red' role='alert'>{failure}</Text>}
    </Card>
  );
}
