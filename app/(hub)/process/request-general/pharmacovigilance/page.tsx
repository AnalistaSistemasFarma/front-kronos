'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Anchor,
  Badge,
  Breadcrumbs,
  Card,
  Group,
  Loader,
  Pagination,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { IconAlertTriangle, IconChevronRight, IconSearch, IconShieldHeart } from '@tabler/icons-react';

/**
 * PHARMACOVIGILANCE REQUESTS (2026-12-15). Adverse event reports received from the company
 * websites, separated from the general requests. Only users with the module subprocess for
 * the company see them (the server enforces it). Serious events first.
 */

type Row = {
  id: number;
  consecutive: string | null;
  company: string;
  createdAt: string;
  status: string;
  open: boolean;
  owners: string | null;
  daysOpen: number;
  drug: string | null;
  batch: string | null;
  seriousness: string | null;
  serious: boolean;
  eventDate: string | null;
  country: string | null;
};

type InboxResponse = {
  rows: Row[];
  total: number;
  page: number;
  pageSize: number;
  counts: { open: number; seriousOpen: number; thisMonth: number; total: number };
  companies: { id: number; name: string }[];
  truncated: boolean;
};

const PAGE_SIZE = 50;

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
}

function StatCard({ label, value, color }: { label: string; value: number; color?: string }) {
  return (
    <Card withBorder radius='md' p='md'>
      <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
        {label}
      </Text>
      <Text fz={28} fw={700} c={color}>
        {value}
      </Text>
    </Card>
  );
}

function Inbox() {
  const [company, setCompany] = useState<string | null>(null);
  const [status, setStatus] = useState('open');
  const [serious, setSerious] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<InboxResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ status, page: String(page), pageSize: String(PAGE_SIZE) });
    if (company) params.set('company', company);
    if (serious) params.set('serious', serious);
    if (query) params.set('search', query);
    try {
      const r = await fetch(`/api/pharmacovigilance/requests?${params}`, { cache: 'no-store' });
      const j = (await r.json().catch(() => null)) as (InboxResponse & { error?: string }) | null;
      if (!r.ok || !j) throw new Error(j?.error || 'No se pudieron cargar las solicitudes.');
      setData(j);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [company, status, serious, query, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <Stack gap='md' p='md' maw={1400} mx='auto'>
      <Breadcrumbs separator={<IconChevronRight size={16} />}>
        <Anchor component={Link} href='/process'>
          Procesos
        </Anchor>
        <Text size='sm'>Solicitudes Farmacovigilancia</Text>
      </Breadcrumbs>

      <Group gap='xs'>
        <IconShieldHeart size={26} color='var(--mantine-color-teal-6)' />
        <Title order={2}>Solicitudes Farmacovigilancia</Title>
      </Group>
      <Text size='sm' c='dimmed'>
        Reportes de eventos adversos recibidos desde los sitios web. Contienen datos de salud: solo los ve el personal autorizado de cada empresa.
      </Text>

      {data && (
        <SimpleGrid cols={{ base: 2, md: 4 }}>
          <StatCard label='Abiertas' value={data.counts.open} />
          <StatCard label='Serias abiertas' value={data.counts.seriousOpen} color={data.counts.seriousOpen > 0 ? 'red' : undefined} />
          <StatCard label='Recibidas este mes' value={data.counts.thisMonth} />
          <StatCard label='Total' value={data.counts.total} />
        </SimpleGrid>
      )}

      <Card withBorder radius='md' p='md'>
        <Group gap='sm' wrap='wrap' align='flex-end'>
          {data && data.companies.length > 1 && (
            <Select
              label='Empresa'
              placeholder='Todas'
              clearable
              data={data.companies.map((c) => ({ value: String(c.id), label: c.name }))}
              value={company}
              onChange={(v) => {
                setCompany(v);
                setPage(1);
              }}
              w={240}
            />
          )}
          <div>
            <Text size='sm' fw={500} mb={4}>
              Estado
            </Text>
            <SegmentedControl
              value={status}
              onChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
              data={[
                { value: 'open', label: 'Abiertas' },
                { value: 'done', label: 'Resueltas' },
                { value: 'cancelled', label: 'Canceladas' },
                { value: 'all', label: 'Todas' },
              ]}
            />
          </div>
          <Select
            label='¿Evento serio?'
            placeholder='Todos'
            clearable
            data={[
              { value: 'yes', label: 'Serio' },
              { value: 'no', label: 'No serio' },
            ]}
            value={serious}
            onChange={(v) => {
              setSerious(v);
              setPage(1);
            }}
            w={160}
          />
          <TextInput
            label='Buscar'
            placeholder='Radicado, medicamento, lote, país'
            leftSection={<IconSearch size={16} />}
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              setPage(1);
            }}
            w={280}
          />
        </Group>
      </Card>

      {error ? (
        <Alert color='red' variant='light'>
          {error}
        </Alert>
      ) : loading && !data ? (
        <Group justify='center' py='xl'>
          <Loader size='sm' />
        </Group>
      ) : data && data.rows.length === 0 ? (
        <Alert variant='light'>No hay reportes con estos filtros.</Alert>
      ) : (
        data && (
          <Card withBorder radius='md' p={0}>
            <Table.ScrollContainer minWidth={1000}>
              <Table striped highlightOnHover fz='sm'>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Radicado</Table.Th>
                    <Table.Th>Empresa</Table.Th>
                    <Table.Th>Recibido</Table.Th>
                    <Table.Th>Fecha del evento</Table.Th>
                    <Table.Th>Medicamento</Table.Th>
                    <Table.Th>Lote</Table.Th>
                    <Table.Th>¿Serio?</Table.Th>
                    <Table.Th>País</Table.Th>
                    <Table.Th>Estado</Table.Th>
                    <Table.Th>Responsable</Table.Th>
                    <Table.Th ta='right'>Días</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.rows.map((r) => (
                    <Table.Tr key={r.id}>
                      <Table.Td>
                        <Anchor component={Link} href={`/process/request-general/pharmacovigilance/request?id=${r.id}`} fw={600}>
                          {r.consecutive || `#${r.id}`}
                        </Anchor>
                      </Table.Td>
                      <Table.Td>{r.company}</Table.Td>
                      <Table.Td>{formatDate(r.createdAt)}</Table.Td>
                      <Table.Td>{formatDate(r.eventDate)}</Table.Td>
                      <Table.Td>{r.drug ?? '—'}</Table.Td>
                      <Table.Td>{r.batch ?? '—'}</Table.Td>
                      <Table.Td>
                        {r.serious ? (
                          <Badge color='red' variant='light' leftSection={<IconAlertTriangle size={12} />} title={r.seriousness ?? ''}>
                            Serio
                          </Badge>
                        ) : (
                          <Text size='sm' c='dimmed'>
                            {r.seriousness ?? '—'}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>{r.country ?? '—'}</Table.Td>
                      <Table.Td>
                        <Badge variant='light' color={r.open ? 'blue' : 'gray'}>
                          {r.status}
                        </Badge>
                      </Table.Td>
                      <Table.Td>{r.owners ?? '—'}</Table.Td>
                      <Table.Td ta='right'>{r.daysOpen}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Card>
        )
      )}

      {data && totalPages > 1 && (
        <Group justify='center'>
          <Pagination total={totalPages} value={page} onChange={setPage} />
        </Group>
      )}
      {data?.truncated && (
        <Text size='xs' c='dimmed' ta='center'>
          Se muestran los 2.000 reportes más recientes. Use las fechas o la búsqueda para acotar.
        </Text>
      )}
    </Stack>
  );
}

export default function PharmacovigilancePage() {
  return (
    <Suspense fallback={null}>
      <Inbox />
    </Suspense>
  );
}
