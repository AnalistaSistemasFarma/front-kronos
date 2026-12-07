'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Alert, Anchor, Badge, Breadcrumbs, Button, Card, Group, Loader, ScrollArea, Select, SimpleGrid, Table, Text, TextInput, Title, UnstyledButton,
} from '@mantine/core';
import { IconCheck, IconChevronRight, IconListDetails, IconSearch } from '@tabler/icons-react';
import toast from 'react-hot-toast';
import { STATE_LABELS } from '../../../../lib/sales/states';
import SalesOfferLogModal, { type OfferLogDetail } from './SalesOfferLogModal';

/**
 * «Logs Proceso Ventas» board (SAPSEND app/process/sells/logsells) with the SynerLink layout: open offers per state
 * (cards that filter the list), search by customer, NIT, reference or offer number, dates, status filter, and per
 * offer the stages it went through (draft, quantities, prices, commercial and administrative credit), total and how
 * it ended (order created or cancelled with its reason). Row click opens the offer view. Read only.
 */

type Company = { idCompany: number; companyName: string; ready: boolean };
interface Row {
  docEntry: number; docNum: number; docDate: string; cardCode: string; cardName: string; numAtCard: string; total: number; currency: string;
  open: boolean; state: string | null; stateLabel: string; createdBy: string;
  steps: { draft: boolean; quantities: boolean; prices: boolean; commercial: boolean; administrative: boolean };
  orderCreated: string; cancelled: string; cancelReason: string;
}

const money = (v: number) => `$ ${Math.round(v).toLocaleString('es-CO')}`;
const SUMMARY_STATES = ['B', 'AP', 'NAP', 'AE', 'AEDA', 'NADC', 'NADA'] as const;
const STATE_COLOR = new Map<string, string>([
  ['B', 'gray'], ['AP', 'orange'], ['NAP', 'yellow'], ['AE', 'blue'], ['AEDA', 'indigo'], ['NADC', 'red'], ['NADA', 'red'], ['A', 'green'],
]);
const STATUS_OPTIONS = [
  { value: 'abiertas', label: 'Abiertas' },
  { value: 'todas', label: 'Todas (abiertas y cerradas)' },
  { value: 'cerradas', label: 'Cerradas' },
  ...SUMMARY_STATES.map((s) => ({ value: s, label: (STATE_LABELS as Record<string, string>)[s] })),
];

function Step({ done }: { done: boolean }) {
  return done
    ? <Badge size='sm' color='green' variant='light' leftSection={<IconCheck size={11} />}>{'Sí'}</Badge>
    : <Text size='xs' c='dimmed'>{'No requiere'}</Text>;
}

export default function SalesOfferLogsBoard({ crumbs }: { crumbs: { label: string; href?: string }[] }) {
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState('abiertas');
  const [rows, setRows] = useState<Row[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<Record<string, number | null> | null>(null);
  const [detail, setDetail] = useState<OfferLogDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState<number | null>(null);

  useEffect(() => {
    fetch('/api/sales/offer-logs?companies=1', { cache: 'no-store' })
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
    fetch(`/api/sales/offer-logs?companyId=${companyId}&summary=1`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setSummary(d?.summary ?? {}))
      .catch(() => setSummary({}));
  }, [companyId]);

  const params = useCallback(
    (pg: number) => new URLSearchParams([['companyId', companyId ?? ''], ['q', q], ['from', from], ['to', to], ['status', status], ['page', String(pg)]]),
    [companyId, q, from, to, status]
  );

  const load = useCallback(
    async (pg: number, append: boolean) => {
      if (!companyId) return;
      setLoading(true);
      setError(null);
      try {
        const r = await fetch(`/api/sales/offer-logs?${params(pg)}`, { cache: 'no-store' });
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
      const res = await fetch(`/api/sales/offer-logs?companyId=${companyId}&docEntry=${r.docEntry}`, { cache: 'no-store' });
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
    return <Alert color='yellow' m='md' title='Logs del proceso de ventas'>{'No tiene acceso a los logs del proceso de ventas en ninguna empresa con SAP configurado (Ventas · Logs Proceso Ventas).'}</Alert>;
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
                <IconListDetails size={28} style={{ color: 'var(--mantine-primary-color-filled)' }} />
                {'Resultados del proceso'}
              </Title>
              <Text c='dimmed'>{'Tablero para ver tus ofertas de venta y por qué etapas pasaron.'}</Text>
            </div>
            {companies.length > 1 && (
              <Select data={companies.map((c) => ({ value: String(c.idCompany), label: c.companyName }))} value={companyId} onChange={setCompanyId} allowDeselect={false} w={220} aria-label='Empresa' />
            )}
          </Group>
        </Card>

        <SimpleGrid cols={{ base: 2, sm: 4, lg: 7 }} mb='md'>
          {SUMMARY_STATES.map((st) => (
            <UnstyledButton key={st} onClick={() => setStatus(status === st ? 'abiertas' : st)} aria-pressed={status === st}>
              <Card withBorder radius='md' p='sm' h='100%'
                style={{ borderLeft: `4px solid var(--mantine-color-${STATE_COLOR.get(st) ?? 'gray'}-6)`, outline: status === st ? '2px solid var(--mantine-primary-color-filled)' : undefined }}>
                <Text size='xs' c='dimmed' lineClamp={2}>{(STATE_LABELS as Record<string, string>)[st]}</Text>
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
            <Select label='Estado' data={STATUS_OPTIONS} value={status} onChange={(v) => setStatus(v ?? 'abiertas')} allowDeselect={false} w={320} />
          </Group>
        </Card>

        <Card withBorder radius='md' p='md'>
          {error && <Alert color='red' mb='sm'>{error}</Alert>}
          <ScrollArea type='auto'>
            <Table striped highlightOnHover verticalSpacing='xs' style={{ minWidth: 1250 }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{'Oferta'}</Table.Th><Table.Th>{'En borrador'}</Table.Th><Table.Th>{'Autorización cantidades'}</Table.Th>
                  <Table.Th>{'Autorización precios'}</Table.Th><Table.Th>{'Autorización dirección comercial'}</Table.Th>
                  <Table.Th>{'Autorización dirección administrativa'}</Table.Th><Table.Th style={{ textAlign: 'right' }}>{'Total documento'}</Table.Th>
                  <Table.Th>{'Estado del documento'}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => (
                  <Table.Tr key={r.docEntry} onClick={() => openDetail(r)} style={{ cursor: 'pointer' }}>
                    <Table.Td style={{ minWidth: 260 }}>
                      <Group gap={6} wrap='nowrap'>
                        <Text fw={700} size='sm'>{r.docNum}</Text>
                        <Text size='sm' fw={600}>{r.cardName}</Text>
                        {detailLoading === r.docEntry && <Loader size={12} />}
                      </Group>
                      <Text size='xs' c='dimmed'>{[r.docDate, r.numAtCard ? `Ref. ${r.numAtCard}` : '', r.createdBy].filter(Boolean).join(' · ')}</Text>
                    </Table.Td>
                    <Table.Td><Step done={r.steps.draft} /></Table.Td>
                    <Table.Td><Step done={r.steps.quantities} /></Table.Td>
                    <Table.Td><Step done={r.steps.prices} /></Table.Td>
                    <Table.Td><Step done={r.steps.commercial} /></Table.Td>
                    <Table.Td><Step done={r.steps.administrative} /></Table.Td>
                    <Table.Td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><Text size='sm' fw={600}>{money(r.total)}</Text><Text size='xs' c='dimmed'>{r.currency}</Text></Table.Td>
                    <Table.Td style={{ maxWidth: 300 }}>
                      {r.open ? (
                        <Group gap={4}>
                          <Badge color='green' variant='light'>Abierto</Badge>
                          {r.stateLabel && <Badge color={STATE_COLOR.get(r.state ?? '') ?? 'gray'} variant='outline' style={{ textTransform: 'none' }}>{r.stateLabel}</Badge>}
                        </Group>
                      ) : (
                        <>
                          <Badge color='gray' variant='light'>Cerrado</Badge>
                          {r.orderCreated && <Text size='xs' lineClamp={2} title={r.orderCreated}>{r.orderCreated}</Text>}
                          {r.cancelled && <Text size='xs' c='red' lineClamp={2} title={r.cancelled}>{r.cancelled}</Text>}
                          {r.cancelReason && <Text size='xs' c='dimmed'>{r.cancelReason}</Text>}
                        </>
                      )}
                    </Table.Td>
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
