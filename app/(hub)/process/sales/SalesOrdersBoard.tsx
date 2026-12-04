'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Alert, Anchor, Badge, Breadcrumbs, Button, Card, Group, Loader, Modal, ScrollArea, SegmentedControl, Select, Table, Text, TextInput, Title,
} from '@mantine/core';
import { IconChevronRight, IconDownload, IconFileInvoice, IconSearch } from '@tabler/icons-react';
import toast from 'react-hot-toast';
import RelationMap, { type RelDoc } from './RelationMap';

/**
 * Sales orders board: firm sales orders in SAP (Orders), as the SAPSEND «Ordenes de Venta» board
 * (app/process/sells/salesorders): search by order, customer/NIT or customer PO, dates, status and origin, the
 * customer and internal comments, who created it, Excel export (previous and current month when no dates are given,
 * as SAPSEND) and the detail of each order with its lines and relation map. Read only.
 * Used by /process/sells/salesorders (SAPSEND menu entry) and /process/sales/pedidos.
 */

type Company = { idCompany: number; companyName: string; ready: boolean };
interface Row {
  docEntry: number; docNum: number; docDate: string; dueDate: string; cardCode: string; cardName: string; numAtCard: string; shipTo: string;
  total: number; vat: number; currency: string; status: 'Abierto' | 'Cerrado' | 'Cancelado'; comments: string; interComments: string; createdBy: string;
  draftDocEntry: number | null; requestId: number | null;
}
interface Detail {
  order: Row & { address: string };
  lines: { itemCode: string; description: string; warehouse: string; quantity: number; open: number; price: number; total: number; status: string }[];
  relations: RelDoc[];
  warnings: string[];
}

const money = (v: number | null | undefined) => (v == null ? '—' : `$ ${Math.round(v).toLocaleString('es-CO')}`);
const qty = (v: number) => v.toLocaleString('es-CO', { maximumFractionDigits: 2 });
/** Badge color by the status text the API returns. */
const STATUS_COLOR = new Map<string, string>([['Abierto', 'blue'], ['Cerrado', 'gray'], ['Cancelado', 'red']]);
const statusColor = (status: string) => STATUS_COLOR.get(status) ?? 'gray';
const isoDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(d);

/** SAPSEND exports the previous and the current month when no dates are given. */
function defaultExportRange(): { from: string; to: string } {
  const today = isoDay(new Date());
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const prev = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
  return { from: `${prev.y}-${String(prev.m).padStart(2, '0')}-01`, to: today };
}

export default function SalesOrdersBoard({ crumbs, showDetail = true }: {
  crumbs: { label: string; href?: string }[];
  /** Open the order detail on row click. Off in /process/sells/salesorders until its own order view is defined. */
  showDetail?: boolean;
}) {
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState('todos');
  const [origin, setOrigin] = useState('todos');
  const [rows, setRows] = useState<Row[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailLoading, setDetailLoading] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    fetch('/api/sales/orders?companies=1', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        const list = ((d.companies ?? []) as Company[]).filter((c) => c.ready);
        setCompanies(list);
        if (list[0]) setCompanyId(String(list[0].idCompany));
      })
      .catch(() => setCompanies([]));
  }, []);

  const params = useCallback(
    // Query parameter names are the existing /api/sales/orders contract.
    (pg: number) => new URLSearchParams([
      ['companyId', companyId ?? ''], ['q', q], ['desde', from], ['hasta', to], ['estado', status], ['origen', origin], ['page', String(pg)],
    ]),
    [companyId, q, from, to, status, origin]
  );

  const load = useCallback(
    async (pg: number, append: boolean) => {
      if (!companyId) return;
      setLoading(true);
      setError(null);
      try {
        const r = await fetch(`/api/sales/orders?${params(pg)}`, { cache: 'no-store' });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'No se pudieron consultar las órdenes de venta');
        setRows((prev) => (append ? [...prev, ...(d.rows ?? [])] : d.rows ?? []));
        setHasMore(Boolean(d.hasMore));
        setPage(pg);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [companyId, params]
  );

  useEffect(() => {
    const t = setTimeout(() => load(0, false), 400);
    return () => clearTimeout(t);
  }, [load]);

  const openDetail = async (r: Row) => {
    setDetailLoading(r.docEntry);
    try {
      const res = await fetch(`/api/sales/orders?companyId=${companyId}&docEntry=${r.docEntry}`, { cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'No se pudo abrir la orden de venta');
      setDetail(d);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDetailLoading(null);
    }
  };

  const exportExcel = async () => {
    setExporting(true);
    try {
      const p = params(0);
      p.set('export', '1');
      const range = defaultExportRange();
      if (!from && !to) {
        p.set('desde', range.from);
        p.set('hasta', range.to);
      }
      const r = await fetch(`/api/sales/orders?${p}`, { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'No se pudo exportar');
      const list = (d.rows ?? []) as Row[];
      if (!list.length) {
        toast.error('No hay órdenes de venta con esos filtros.');
        return;
      }
      const { default: ExcelJS } = await import('exceljs');
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Ordenes de venta');
      ws.columns = [
        { header: 'Orden', key: 'docNum', width: 10 }, { header: 'Fecha', key: 'docDate', width: 12 }, { header: 'Entrega', key: 'dueDate', width: 12 },
        { header: 'NIT', key: 'cardCode', width: 15 }, { header: 'Cliente', key: 'cardName', width: 45 }, { header: 'Referencia (OC del cliente)', key: 'numAtCard', width: 22 },
        { header: 'Punto de entrega', key: 'shipTo', width: 20 }, { header: 'Total', key: 'total', width: 16 }, { header: 'IVA', key: 'vat', width: 14 },
        { header: 'Estado', key: 'status', width: 11 }, { header: 'Creado por', key: 'createdBy', width: 28 }, { header: 'Origen', key: 'origin', width: 12 },
        { header: 'Solicitud SynerLink', key: 'requestId', width: 14 }, { header: 'Comentario para el cliente', key: 'comments', width: 50 },
        { header: 'Comentario interno', key: 'interComments', width: 40 },
      ];
      ws.getRow(1).font = { bold: true };
      for (const x of list) ws.addRow({ ...x, origin: x.draftDocEntry ? 'SynerLink' : 'SAP / otro' });
      ws.getColumn('total').numFmt = '#,##0';
      ws.getColumn('vat').numFmt = '#,##0';
      const buf = await wb.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `ordenes-venta-${p.get('desde') || 'inicio'}-a-${p.get('hasta') || isoDay(new Date())}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Descargadas ${list.length} orden(es)${!from && !to ? ` del ${range.from} al ${range.to}` : ''}.`);
      if (list.length >= 2000) toast('Se exportaron las primeras 2.000 órdenes; acote las fechas para ver el resto.');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  if (companies === null) return <Group justify='center' mt='xl'><Loader /></Group>;
  if (!companies.length) {
    return <Alert color='yellow' m='md' title='Órdenes de venta'>{'No tiene acceso a las órdenes de venta en ninguna empresa con SAP configurado (Ventas · Ordenes de Venta).'}</Alert>;
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)' }}>
      <div className='max-w-7xl mx-auto py-3 sm:py-8 px-3 sm:px-6 lg:px-8'>
        <Card shadow='sm' p={{ base: 'md', sm: 'xl' }} radius='md' withBorder mb='md'>
          <Breadcrumbs separator={<IconChevronRight size={16} />} mb='sm'>
            {crumbs.map((c) => (c.href ? <Anchor key={c.label} component={Link} href={c.href}>{c.label}</Anchor> : <Text key={c.label}>{c.label}</Text>))}
          </Breadcrumbs>
          <Group justify='space-between' align='flex-end' wrap='wrap'>
            <div>
              <Text c='dimmed' size='sm' fw={600}>Proceso de Ventas</Text>
              <Title order={1} fz={{ base: 26, sm: 30 }} className='font-bold mb-1 flex items-center gap-3'>
                <IconFileInvoice size={28} style={{ color: 'var(--mantine-primary-color-filled)' }} />
                {'Órdenes de venta'}
              </Title>
              <Text c='dimmed'>{'Tablero de las órdenes de venta en SAP, con su detalle, entregas y facturas.'}</Text>
            </div>
            <Group>
              {companies.length > 1 && (
                <Select data={companies.map((c) => ({ value: String(c.idCompany), label: c.companyName }))} value={companyId} onChange={setCompanyId} allowDeselect={false} w={220} aria-label='Empresa' />
              )}
              <Button variant='light' leftSection={<IconDownload size={16} />} loading={exporting} onClick={exportExcel}>Descargar Excel</Button>
            </Group>
          </Group>
        </Card>

        <Card withBorder radius='md' p='md' mb='md'>
          <Group align='flex-end' wrap='wrap' gap='sm'>
            <TextInput label='Buscar' placeholder='Orden, NIT, cliente o referencia (OC)' leftSection={<IconSearch size={16} />} value={q} onChange={(e) => setQ(e.currentTarget.value)} w={300} />
            <TextInput label='Desde' type='date' value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
            <TextInput label='Hasta' type='date' value={to} onChange={(e) => setTo(e.currentTarget.value)} />
            <div>
              <Text size='sm' fw={500} mb={4}>Estado</Text>
              <SegmentedControl value={status} onChange={setStatus} data={[{ value: 'todos', label: 'Todos' }, { value: 'abiertos', label: 'Abiertos' }, { value: 'cerrados', label: 'Cerrados' }, { value: 'cancelados', label: 'Cancelados' }]} />
            </div>
            <div>
              <Text size='sm' fw={500} mb={4}>Origen</Text>
              <SegmentedControl value={origin} onChange={setOrigin} data={[{ value: 'todos', label: 'Todos' }, { value: 'synerlink', label: 'SynerLink' }]} />
            </div>
          </Group>
          <Text size='xs' c='dimmed' mt='xs'>{'Sin fechas, el Excel trae el mes anterior y el actual (como SAPSEND).'}</Text>
        </Card>

        <Card withBorder radius='md' p='md'>
          {error && <Alert color='red' mb='sm'>{error}</Alert>}
          <ScrollArea type='auto'>
            <Table striped highlightOnHover verticalSpacing='xs' style={{ minWidth: 1250 }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Orden</Table.Th><Table.Th>Fechas</Table.Th><Table.Th>Comentarios</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>Total documento</Table.Th><Table.Th>Estado</Table.Th><Table.Th>Creado por</Table.Th><Table.Th>Origen</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => (
                  <Table.Tr key={r.docEntry} onClick={showDetail ? () => openDetail(r) : undefined} style={showDetail ? { cursor: 'pointer' } : undefined}>
                    <Table.Td style={{ minWidth: 260 }}>
                      <Group gap={6} wrap='nowrap'>
                        <Text fw={700} size='sm'>{r.docNum}</Text>
                        <Text size='sm'>{r.cardName}</Text>
                        {detailLoading === r.docEntry && <Loader size={12} />}
                      </Group>
                      <Text size='xs' c='dimmed'>{r.cardCode}{r.numAtCard ? ` · Referencia: ${r.numAtCard}` : ''}</Text>
                    </Table.Td>
                    <Table.Td style={{ whiteSpace: 'nowrap' }}>
                      <Text size='xs'><Text span fw={600} size='xs'>{'Creación: '}</Text>{r.docDate}</Text>
                      <Text size='xs'><Text span fw={600} size='xs'>{'Entrega: '}</Text>{r.dueDate}</Text>
                    </Table.Td>
                    <Table.Td style={{ maxWidth: 320 }}>
                      {r.comments ? <Text size='xs' lineClamp={2} title={r.comments}>{r.comments}</Text> : null}
                      {r.interComments ? <Text size='xs' c='dimmed' lineClamp={2} title={r.interComments}>{`Interno: ${r.interComments}`}</Text> : null}
                      {!r.comments && !r.interComments ? <Text size='xs' c='dimmed'>—</Text> : null}
                    </Table.Td>
                    <Table.Td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><Text size='sm' fw={600}>{money(r.total)}</Text><Text size='xs' c='dimmed'>{r.currency}</Text></Table.Td>
                    <Table.Td><Badge variant='light' color={statusColor(r.status)} style={{ overflow: 'visible' }} miw={84}>{r.status}</Badge></Table.Td>
                    <Table.Td><Text size='xs'>{r.createdBy || '—'}</Text></Table.Td>
                    <Table.Td>
                      {r.draftDocEntry ? (
                        r.requestId ? (
                          <Anchor size='sm' style={{ whiteSpace: 'nowrap' }} component={Link} href={`/process/request-general/view-request?id=${r.requestId}`} onClick={(e) => e.stopPropagation()}>SynerLink #{r.requestId}</Anchor>
                        ) : <Badge size='sm' variant='outline'>SynerLink</Badge>
                      ) : <Text size='xs' c='dimmed'>SAP / otro</Text>}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
          {!loading && !rows.length && !error && <Text c='dimmed' size='sm' ta='center' my='md'>{'No hay órdenes de venta con esos filtros.'}</Text>}
          {loading && <Group justify='center' my='md'><Loader size='sm' /></Group>}
          <Group justify='space-between' mt='sm'>
            <Text size='xs' c='dimmed'>{showDetail ? `${rows.length} orden(es) · clic en una fila para ver el detalle` : `${rows.length} orden(es)`}</Text>
            {hasMore && <Button size='xs' variant='light' loading={loading} onClick={() => load(page + 1, true)}>{'Cargar más'}</Button>}
          </Group>
        </Card>
      </div>

      <Modal opened={Boolean(detail)} onClose={() => setDetail(null)} size='90%' title={<Text fw={700}>{`Orden de venta #${detail?.order.docNum ?? ''}`}</Text>} centered>
        {detail && (
          <>
            <Group gap='xl' mb='md' wrap='wrap'>
              <div><Text size='xs' c='dimmed'>Cliente</Text><Text size='sm' fw={600}>{detail.order.cardName}</Text><Text size='xs'>{detail.order.cardCode}</Text></div>
              <div><Text size='xs' c='dimmed'>Punto de entrega</Text><Text size='sm'>{detail.order.shipTo || '—'}</Text><Text size='xs' c='dimmed' style={{ whiteSpace: 'pre-line', maxWidth: 280 }}>{detail.order.address}</Text></div>
              <div><Text size='xs' c='dimmed'>Referencia (OC del cliente)</Text><Text size='sm'>{detail.order.numAtCard || '—'}</Text></div>
              <div><Text size='xs' c='dimmed'>{'Creación / entrega'}</Text><Text size='sm'>{`${detail.order.docDate} · ${detail.order.dueDate}`}</Text></div>
              <div><Text size='xs' c='dimmed'>Total</Text><Text size='sm' fw={700}>{money(detail.order.total)}</Text><Text size='xs' c='dimmed'>IVA {money(detail.order.vat)}</Text></div>
              <div><Text size='xs' c='dimmed'>Estado</Text><Badge variant='light' color={statusColor(detail.order.status)}>{detail.order.status}</Badge></div>
              <div><Text size='xs' c='dimmed'>Creado por</Text><Text size='sm'>{detail.order.createdBy || '—'}</Text></div>
              {detail.order.requestId && (
                <div><Text size='xs' c='dimmed'>Solicitud</Text><Anchor size='sm' component={Link} href={`/process/request-general/view-request?id=${detail.order.requestId}`}>#{detail.order.requestId}</Anchor></div>
              )}
            </Group>
            {detail.order.comments && <Text size='sm' mb={4}><Text span c='dimmed'>{'Comentario para el cliente: '}</Text>{detail.order.comments}</Text>}
            {detail.order.interComments && <Text size='sm' mb='md'><Text span c='dimmed'>{'Comentario interno (bodega): '}</Text>{detail.order.interComments}</Text>}
            <RelationMap relations={detail.relations} warnings={detail.warnings} />
            <ScrollArea type='auto'>
              <Table withTableBorder striped verticalSpacing={4} style={{ minWidth: 820 }}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>#</Table.Th><Table.Th>{'Artículo'}</Table.Th><Table.Th>{'Descripción'}</Table.Th><Table.Th>Bodega</Table.Th>
                    <Table.Th style={{ textAlign: 'right' }}>Cantidad</Table.Th><Table.Th style={{ textAlign: 'right' }}>Pendiente</Table.Th>
                    <Table.Th style={{ textAlign: 'right' }}>Precio</Table.Th><Table.Th style={{ textAlign: 'right' }}>Total</Table.Th><Table.Th>{'Línea'}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {detail.lines.map((l, i) => (
                    <Table.Tr key={i}>
                      <Table.Td>{i + 1}</Table.Td><Table.Td>{l.itemCode}</Table.Td><Table.Td>{l.description}</Table.Td><Table.Td>{l.warehouse}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{qty(l.quantity)}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}><Text size='sm' c={l.open > 0 ? 'orange' : 'dimmed'}>{qty(l.open)}</Text></Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{money(l.price)}</Table.Td><Table.Td style={{ textAlign: 'right' }}>{money(l.total)}</Table.Td>
                      <Table.Td><Badge size='xs' variant='light' color={l.status === 'Abierta' ? 'blue' : 'gray'}>{l.status}</Badge></Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          </>
        )}
      </Modal>
    </div>
  );
}
