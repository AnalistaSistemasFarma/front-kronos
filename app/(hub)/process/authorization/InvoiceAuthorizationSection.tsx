'use client';

import { useCallback, useEffect, useState } from 'react';
import { ActionIcon, Alert, Badge, Card, Group, Loader, ScrollArea, Table, Text, Tooltip } from '@mantine/core';
import { IconFileInvoice, IconRefresh } from '@tabler/icons-react';
import InvoiceAuthorizationModal, { type InvoiceAuthorizationTarget } from './InvoiceAuthorizationModal';

interface InvoiceRow {
  companyId: number;
  company: string;
  docEntry: number;
  cardName: string;
  cardCode: string;
  invoiceNumber: string;
  total: number;
  currency: string;
  createdAt: string | null;
  createdBy: string | null;
  department: string;
}

interface Inbox {
  enabled: boolean;
  invoices: InvoiceRow[];
  unassigned: { companyId: number; company: string; drafts: { docEntry: number; sendDep: string | null }[] }[];
  failedCompanies: { companyId: number; company: string; error: string }[];
}

const money = (v: number) => (Number.isFinite(v) ? v.toLocaleString('es-CO', { maximumFractionDigits: 0 }) : '');
const day = (v: string | null) => (v ? String(v).slice(0, 10) : '');

export default function InvoiceAuthorizationSection() {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<InvoiceAuthorizationTarget | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/invoices/authorizations', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudieron cargar las facturas');
      setInbox(data as Inbox);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!loading && !error && !inbox?.enabled) return null;

  const invoices = inbox?.invoices ?? [];

  return (
    <Card withBorder radius='lg' p='md' mt='lg' data-testid='invoice-authorizations'>
      <Group justify='space-between' mb='sm'>
        <Group gap='xs'>
          <IconFileInvoice size={20} />
          <Text fw={700}>Facturas de proveedor por autorizar</Text>
          <Badge variant='light' color='grape'>
            {loading ? '…' : invoices.length}
          </Badge>
        </Group>
        <Tooltip label='Actualizar facturas'>
          <ActionIcon variant='subtle' onClick={() => void load()} disabled={loading} aria-label='Actualizar facturas'>
            {loading ? <Loader size={14} /> : <IconRefresh size={16} />}
          </ActionIcon>
        </Tooltip>
      </Group>

      {error && (
        <Alert color='red' mb='sm'>
          {error}
        </Alert>
      )}
      {inbox?.failedCompanies.length ? (
        <Alert color='yellow' mb='sm' title='Algunas empresas no respondieron'>
          No se pudo consultar SAP de:{' '}
          {inbox.failedCompanies.map((f) => `${f.company} (${f.error})`).join(' · ')}. Se muestran las demás.
        </Alert>
      ) : null}

      {!loading && invoices.length === 0 && !error ? (
        <Text size='sm' c='dimmed'>
          No tienes facturas pendientes de autorizar.
        </Text>
      ) : null}

      {invoices.length > 0 && (
        <ScrollArea type='auto'>
          <Table highlightOnHover verticalSpacing='xs' miw={900} fz='sm'>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Tipo</Table.Th>
                <Table.Th>Empresa</Table.Th>
                <Table.Th>Proveedor</Table.Th>
                <Table.Th>N.º factura</Table.Th>
                <Table.Th>Departamento</Table.Th>
                <Table.Th ta='right'>Total</Table.Th>
                <Table.Th>Creada</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {invoices.map((inv) => (
                <Table.Tr
                  key={`${inv.companyId}-${inv.docEntry}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setTarget({ companyId: inv.companyId, docEntry: inv.docEntry })}
                >
                  <Table.Td>
                    <Badge color='grape' variant='light'>
                      Factura
                    </Badge>
                  </Table.Td>
                  <Table.Td>{inv.company}</Table.Td>
                  <Table.Td>{inv.cardName || inv.cardCode}</Table.Td>
                  <Table.Td>{inv.invoiceNumber || `Borrador #${inv.docEntry}`}</Table.Td>
                  <Table.Td>{inv.department}</Table.Td>
                  <Table.Td ta='right'>
                    {money(inv.total)} {inv.currency}
                  </Table.Td>
                  <Table.Td>
                    {day(inv.createdAt)}
                    {inv.createdBy ? (
                      <Text size='xs' c='dimmed'>
                        {inv.createdBy}
                      </Text>
                    ) : null}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      )}

      {inbox?.unassigned.length ? (
        <Text size='xs' c='dimmed' mt='sm'>
          Sin departamento (no llegan a ninguna bandeja):{' '}
          {inbox.unassigned
            .map(
              (u) =>
                `${u.company}: ${u.drafts
                  .map((d) => `#${d.docEntry}${d.sendDep ? ` (U_SEND_Dep ${d.sendDep})` : ''}`)
                  .join(', ')}`
            )
            .join(' · ')}
        </Text>
      ) : null}

      <InvoiceAuthorizationModal
        target={target}
        onClose={() => setTarget(null)}
        onDecided={() => {
          setTarget(null);
          void load();
        }}
      />
    </Card>
  );
}
