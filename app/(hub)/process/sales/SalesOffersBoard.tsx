'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Alert, Anchor, Badge, Breadcrumbs, Button, Card, Group, Loader, ScrollArea, Select, SimpleGrid, Table, Text, TextInput, Title, UnstyledButton,
} from '@mantine/core';
import { IconChevronRight, IconFileDescription, IconSearch } from '@tabler/icons-react';
import toast from 'react-hot-toast';
import SalesOfferLogModal, { type OfferLogDetail } from './SalesOfferLogModal';

/**
 * «Ofertas de Ventas» board (SAPSEND app/process/quotations) with the SynerLink layout. Consultation only: no create,
 * bulk upload, bulk approve, duplicate or actions. Offers in process per state (cards that filter the list), the
 * SAPSEND views (por tramitar, each state, open quotations with pending quantities, backorder, all offers), search by
 * customer, NIT, reference or offer number, dates, paging, and the read-only offer view on row click.
 */

type Company = { idCompany: number; companyName: string; ready: boolean };
interface Row {
  entity: 'Drafts' | 'Quotations'; docEntry: number; docNum: number; createdOn: string; dueDate: string; cardCode: string; cardName: string;
  numAtCard: string; comments: string; interComments: string; total: number; currency: string; open: boolean; state: string | null; stateLabel: string;
  backorderLines: number;
}

const money = (v: number) => `$ ${Math.round(v).toLocaleString('es-CO')}`;
const STATES = ['B', 'AP', 'NAP', 'AE', 'AEDA', 'NADC', 'NADA'] as const;
const STATE_LABEL = new Map<string, string>([
  ['B', 'En borrador'], ['AP', 'En autorización de precios'], ['NAP', 'Devuelto a corregir precio'],
  ['AE', 'En autorización de extracupo (dirección comercial)'], ['AEDA', 'En autorización por dirección administrativa'],
  ['NADC', 'No aprobó dirección comercial'], ['NADA', 'No aprobó dirección administrativa'],
]);
const STATE_COLOR = new Map<string, string>([
  ['B', 'gray'], ['AP', 'orange'], ['NAP', 'yellow'], ['AE', 'red'], ['AEDA', 'indigo'], ['NADC', 'red'], ['NADA', 'red'], ['A', 'green'],
]);
const VIEW_OPTIONS = [
  { value: 'por_tramitar', label: 'Por tramitar' },
  ...STATES.map((s) => ({ value: s, label: STATE_LABEL.get(s) ?? s })),
  { value: 'pendientes', label: 'Ofertas abiertas y con cantidades pendientes' },
  { value: 'backorder', label: 'Ofertas marcadas en backorder' },
  { value: 'todas', label: 'Todas las ofertas' },
];

export default function SalesOffersBoard({ crumbs }: { crumbs: { label: string; href?: string }[] }) {
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [view, setView] = useState('por_tramitar');
  const [rows, setRows] = useState<Row[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<Record<string, number | null> | null>(null);
  const [detail, setDetail] = useState<OfferLogDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState<number | null>(null);

  useEffect(() => {
    fetch('/api/sales/offers-board?companies=1', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        const list = ((d.companies ?? []) as Company[]).filter((c) => c.ready);
        setCompanies(list);
        if (list[0]) setCompanyId(String(list[0].idCompany));
      })
      .catch(() => setCompanies([]));
  }, []);

  useEffect(() => {
    if (!companyId) return;
    setSummary(null);
    fetch(`/api/sales/offers-board?companyId=${companyId}&summary=1`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setSummary(d?.summary ?? {}))
      .catch(() => setSummary({}));
  }, [companyId]);

  const params = useCallback(
    (pg: number) => new URLSearchParams([['companyId', companyId ?? ''], ['q', q], ['from', from], ['to', to], ['view', view], ['page', String(pg)]]),
    [companyId, q, from, to, view]
  );

  const load = useCallback(
    async (pg: number, append: boolean) => {
      if (!companyId) return;
      setLoading(true);
      setError(null);
      try {
        const r = await fetch(`/api/sales/offers-board?${params(pg)}`, { cache: 'no-store' });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'No se pudieron consultar las ofertas de venta');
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
      const res = await fetch(`/api/sales/offers-board?companyId=${companyId}&entity=${r.entity}&docEntry=${r.docEntry}`, { cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'No se pudo abrir la oferta de venta');
      setDetail(d);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDetailLoading(null);
    }
  };

  if (companies === null) return <Group justify='center' mt='xl'><Loader /></Group>;
  if (!companies.length) {
    return <Alert color='yellow' m='md' title={'Ofertas de venta'}>{'No tiene acceso a las ofertas de venta en ninguna empresa con SAP configurado (Ventas · Ofertas de Ventas).'}</Alert>;
  }

  const quotations = view === 'pendientes' || view === 'backorder' || view === 'todas';

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)' }}>
      <div className='max-w-7xl mx-auto py-3 sm:py-8 px-3 sm:px-6 lg:px-8'>
        <Card shadow='sm' p={{ base: 'md', sm: 'xl' }} radius='md' withBorder mb='md'>
          <Breadcrumbs separator={<IconChevronRight size={16} />} mb='sm'>
            {crumbs.map((c) => (c.href ? <Anchor key={c.label} component={Link} href={c.href}>{c.label}</Anchor> : <Text key={c.label}>{c.label}</Text>))}
          </Breadcrumbs>
          <Group justify='space-between' align='flex-end' wrap='wrap'>
            <div>
              <Text c='dimmed' size='sm' fw={600}>{'Proceso de Ventas'}</Text>
              <Title order={1} fz={{ base: 26, sm: 30 }} className='font-bold mb-1 flex items-center gap-3'>
                <IconFileDescription size={28} style={{ color: 'var(--mantine-primary-color-filled)' }} />
                {'Ofertas de venta'}
              </Title>
              <Text c='dimmed'>{'Tablero para consultar tus ofertas de venta.'}</Text>
            </div>
            {companies.length > 1 && (
              <Select data={companies.map((c) => ({ value: String(c.idCompany), label: c.companyName }))} value={companyId} onChange={setCompanyId} allowDeselect={false} w={220} aria-label='Empresa' />
            )}
          </Group>
        </Card>

        <SimpleGrid cols={{ base: 2, sm: 4, lg: 7 }} mb='md'>
          {STATES.map((st) => (
            <UnstyledButton key={st} onClick={() => setView(view === st ? 'por_tramitar' : st)} aria-pressed={view === st}>
              <Card withBorder radius='md' p='sm' h='100%'
                style={{ borderLeft: `4px solid var(--mantine-color-${STATE_COLOR.get(st) ?? 'gray'}-6)`, outline: view === st ? '2px solid var(--mantine-primary-color-filled)' : undefined }}>
                <Text size='xs' c='dimmed' lineClamp={2}>{STATE_LABEL.get(st)}</Text>
                <Text fz={22} fw={700}>{summary === null ? <Loader size='xs' /> : summary[st] ?? '—'}</Text>
              </Card>
            </UnstyledButton>
          ))}
        </SimpleGrid>

        <Card withBorder radius='md' p='md' mb='md'>
          <Group align='flex-end' wrap='wrap' gap='sm'>
            <TextInput label='Buscar' placeholder='Cliente, NIT, referencia u oferta' leftSection={<IconSearch size={16} />} value={q} onChange={(e) => setQ(e.currentTarget.value)} w={300} />
            <TextInput label='Desde' type='date' value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
            <TextInput label='Hasta' type='date' value={to} onChange={(e) => setTo(e.currentTarget.value)} />
            <Select label='Ver' data={VIEW_OPTIONS} value={view} onChange={(v) => setView(v ?? 'por_tramitar')} allowDeselect={false} w={340} />
          </Group>
        </Card>

        <Card withBorder radius='md' p='md'>
          {error && <Alert color='red' mb='sm'>{error}</Alert>}
          <ScrollArea type='auto'>
            <Table striped highlightOnHover verticalSpacing='xs' style={{ minWidth: 1100 }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{'Oferta'}</Table.Th><Table.Th>{'Fechas'}</Table.Th><Table.Th>{'Comentarios'}</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>{'Total documento'}</Table.Th>
                  {quotations ? <Table.Th>{'Estado'}</Table.Th> : null}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => (
                  <Table.Tr key={`${r.entity}-${r.docEntry}`} onClick={() => openDetail(r)} style={{ cursor: 'pointer' }}>
                    <Table.Td style={{ minWidth: 280 }}>
                      <Group gap={6} wrap='wrap'>
                        <Text fw={700} size='sm'>{r.docNum}</Text>
                        {r.stateLabel && <Badge size='sm' variant='light' color={STATE_COLOR.get(r.state ?? '') ?? 'gray'} style={{ textTransform: 'none' }}>{r.stateLabel}</Badge>}
                        {r.backorderLines > 0 && <Badge size='sm' variant='light' color='orange'>{`${r.backorderLines} en backorder`}</Badge>}
                        {detailLoading === r.docEntry && <Loader size={12} />}
                      </Group>
                      <Text size='sm'>{r.cardName}</Text>
                      <Text size='xs' c='dimmed'>{[r.cardCode, r.numAtCard ? `Referencia: ${r.numAtCard}` : ''].filter(Boolean).join(' · ')}</Text>
                    </Table.Td>
                    <Table.Td style={{ whiteSpace: 'nowrap' }}>
                      <Text size='xs'><Text span fw={600} size='xs'>{'Creación: '}</Text>{r.createdOn}</Text>
                      <Text size='xs'><Text span fw={600} size='xs'>{'Entrega: '}</Text>{r.dueDate}</Text>
                    </Table.Td>
                    <Table.Td style={{ maxWidth: 340 }}>
                      {r.comments ? <Text size='xs' lineClamp={2} title={r.comments}>{r.comments}</Text> : null}
                      {r.interComments ? <Text size='xs' c='dimmed' lineClamp={2} title={r.interComments}>{`Interno: ${r.interComments}`}</Text> : null}
                      {!r.comments && !r.interComments ? <Text size='xs' c='dimmed'>—</Text> : null}
                    </Table.Td>
                    <Table.Td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><Text size='sm' fw={600}>{money(r.total)}</Text><Text size='xs' c='dimmed'>{r.currency}</Text></Table.Td>
                    {quotations ? (
                      <Table.Td><Badge color={r.open ? 'green' : 'gray'} variant='light'>{r.open ? 'Abierto' : 'Cerrado'}</Badge></Table.Td>
                    ) : null}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
          {!loading && !rows.length && !error && <Text c='dimmed' size='sm' ta='center' my='md'>{'No hay ofertas de venta con esos filtros.'}</Text>}
          {loading && <Group justify='center' my='md'><Loader size='sm' /></Group>}
          <Group justify='space-between' mt='sm'>
            <Text size='xs' c='dimmed'>{`${rows.length} oferta(s) · clic en una fila para ver el detalle`}</Text>
            {hasMore && <Button size='xs' variant='light' loading={loading} onClick={() => load(page + 1, true)}>{'Cargar más'}</Button>}
          </Group>
        </Card>
      </div>

      <SalesOfferLogModal detail={detail} onClose={() => setDetail(null)} />
    </div>
  );
}
