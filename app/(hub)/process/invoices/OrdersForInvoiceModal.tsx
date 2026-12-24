'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Grid, Group, Loader, Modal, ScrollArea, Table, Text, TextInput, Title } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconBuildingStore, IconFilePlus, IconHash, IconUser } from '@tabler/icons-react';
import OrderInvoiceModal from './OrderInvoiceModal';

interface PurchaseOrderRow {
  DocEntry: number;
  DocNum: number;
  CardCode?: string;
  CardName?: string;
  U_SEND_UserName?: string | null;
  DocDate?: string | null;
  Comments?: string | null;
  DocTotal?: number | null;
  DocCurrency?: string | null;
}

interface OrderFilters {
  order: string;
  supplier: string;
  requester: string;
}

const EMPTY_FILTERS: OrderFilters = { order: '', supplier: '', requester: '' };

const FILTER_DEBOUNCE_MS = 400;

function formatTotal(row: PurchaseOrderRow): string {
  const n = Number(row.DocTotal);
  if (row.DocTotal == null || Number.isNaN(n)) return '';
  return n.toLocaleString('es-CO', { maximumFractionDigits: 0 });
}

interface Props {
  opened: boolean;
  companyId: number | null;
  onClose: () => void;
  onCreated: (docEntry: number) => void;
}

export default function OrdersForInvoiceModal({ opened, companyId, onClose, onCreated }: Props) {
  const [filters, setFilters] = useState<OrderFilters>(EMPTY_FILTERS);
  const [debouncedFilters] = useDebouncedValue(filters, FILTER_DEBOUNCE_MS);
  const [rows, setRows] = useState<PurchaseOrderRow[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<number | null>(null);
  const requestSeq = useRef(0);

  const load = useCallback(
    async (nextPage: number) => {
      if (companyId == null) return;
      const seq = ++requestSeq.current;
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/invoices/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId, filters: debouncedFilters, page: nextPage }),
        });
        const data = await res.json().catch(() => ({}));
        if (seq !== requestSeq.current) return;
        if (!res.ok) throw new Error(data.error || 'No se pudieron cargar las órdenes de compra');
        const pageRows: PurchaseOrderRow[] = Array.isArray(data.rows) ? data.rows : [];
        setRows((prev) => (nextPage === 0 ? pageRows : [...prev, ...pageRows]));
        setPage(nextPage);
        setHasMore(Boolean(data.hasMore));
      } catch (e) {
        if (seq === requestSeq.current) setError((e as Error).message);
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [companyId, debouncedFilters]
  );

  useEffect(() => {
    if (opened) void load(0);
  }, [opened, load]);

  useEffect(() => {
    if (!opened) {
      setFilters(EMPTY_FILTERS);
      setRows([]);
      setHasMore(false);
      setSelectedOrder(null);
    }
  }, [opened]);

  const set = (key: keyof OrderFilters) => (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.currentTarget.value;
    setFilters((f) => ({ ...f, [key]: value }));
  };

  return (
    <>
      <Modal
        opened={opened}
        onClose={onClose}
        size='70rem'
        radius='md'
        title={
          <Group gap='sm'>
            <IconFilePlus size={22} />
            <Title order={3}>Asigna facturas a órdenes</Title>
          </Group>
        }
      >
        <Grid mb='md'>
          <Grid.Col span={{ base: 12, sm: 4 }}>
            <TextInput
              label='Orden'
              placeholder='Ej. 29945'
              value={filters.order}
              onChange={set('order')}
              leftSection={<IconHash size={16} />}
              inputMode='numeric'
              data-autofocus
            />
          </Grid.Col>
          <Grid.Col span={{ base: 12, sm: 4 }}>
            <TextInput
              label='Proveedor'
              placeholder='Nombre del proveedor'
              value={filters.supplier}
              onChange={set('supplier')}
              leftSection={<IconBuildingStore size={16} />}
            />
          </Grid.Col>
          <Grid.Col span={{ base: 12, sm: 4 }}>
            <TextInput
              label='Solicitante'
              placeholder='Nombre del solicitante'
              value={filters.requester}
              onChange={set('requester')}
              leftSection={<IconUser size={16} />}
            />
          </Grid.Col>
        </Grid>

        {error && (
          <Alert color='red' title='Error' mb='md'>
            {error}
          </Alert>
        )}

        <ScrollArea type='auto'>
          <Table striped highlightOnHover verticalSpacing='xs' miw={820}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={90}>Orden</Table.Th>
                <Table.Th>Proveedor</Table.Th>
                <Table.Th w={180}>Solicitante</Table.Th>
                <Table.Th w={110}>Fecha de orden</Table.Th>
                <Table.Th>Comentarios</Table.Th>
                <Table.Th w={140} ta='right'>
                  Total
                </Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((row) => (
                <Table.Tr key={row.DocEntry} style={{ cursor: 'pointer' }} onClick={() => setSelectedOrder(row.DocEntry)}>
                  <Table.Td fw={600}>{row.DocNum}</Table.Td>
                  <Table.Td>
                    <Text size='sm' lineClamp={1} title={row.CardName}>
                      {row.CardName}
                    </Text>
                    <Text size='xs' c='dimmed'>
                      {row.CardCode}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size='sm' lineClamp={1}>
                      {row.U_SEND_UserName || '—'}
                    </Text>
                  </Table.Td>
                  <Table.Td>{row.DocDate ? String(row.DocDate).slice(0, 10) : ''}</Table.Td>
                  <Table.Td>
                    <Text size='sm' lineClamp={2} title={row.Comments ?? undefined}>
                      {row.Comments}
                    </Text>
                  </Table.Td>
                  <Table.Td ta='right' style={{ whiteSpace: 'nowrap' }}>
                    {row.DocCurrency ? `${row.DocCurrency} ` : ''}
                    {formatTotal(row)}
                  </Table.Td>
                </Table.Tr>
              ))}
              {!loading && rows.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={6}>
                    <Text c='dimmed' ta='center' py='lg'>
                      No hay órdenes de compra abiertas con esos filtros.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </ScrollArea>

        <Group justify='center' mt='md'>
          {loading ? (
            <Loader size='sm' />
          ) : hasMore ? (
            <Button variant='light' radius='xl' onClick={() => void load(page + 1)}>
              Cargar más
            </Button>
          ) : null}
        </Group>
      </Modal>

      <OrderInvoiceModal
        target={companyId != null && selectedOrder != null ? { companyId, docEntry: selectedOrder } : null}
        onClose={() => setSelectedOrder(null)}
        onCreated={(docEntry) => {
          setSelectedOrder(null);
          onCreated(docEntry);
        }}
      />
    </>
  );
}
