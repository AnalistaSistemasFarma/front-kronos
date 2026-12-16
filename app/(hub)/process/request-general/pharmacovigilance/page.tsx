'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Alert,
  Badge,
  Box,
  Card,
  Group,
  LoadingOverlay,
  Pagination,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconCalendarEvent,
  IconClipboardList,
  IconFilter,
  IconShieldHeart,
} from '@tabler/icons-react';
import {
  FilterPanel,
  RequestsHeader,
  RequestsPage,
  StatFilterTile,
} from '../../../../../components/request-general/list/RequestListUi';
import requestListStyles from '../../../../../components/request-general/list/requestList.module.css';
import IosSearchField from '../../../../../components/ui/IosSearchField';

/**
 * PHARMACOVIGILANCE REQUESTS (2026-12-15, UI parity 2026-12-16).
 * Same shell as «Solicitudes y Tareas Asignadas»: RequestsPage, clickable KPI tiles,
 * FilterPanel and list card with IosSearchField. Server still enforces per-company access.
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
const CRUMBS = [
  { title: 'Procesos', href: '/process' },
  { title: 'Solicitudes Farmacovigilancia' },
];

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
}

function Inbox() {
  const router = useRouter();
  const [company, setCompany] = useState<string | null>(null);
  const [status, setStatus] = useState('open');
  const [serious, setSerious] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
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
  const counts = data?.counts ?? { open: 0, seriousOpen: 0, thisMonth: 0, total: 0 };

  const openRow = (id: number) => {
    router.push(`/process/request-general/pharmacovigilance/request?id=${id}`);
  };

  const setStatusFilter = (next: string) => {
    setStatus(next);
    setPage(1);
  };

  const setSeriousFilter = (next: string | null) => {
    setSerious(next);
    setPage(1);
  };

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={CRUMBS}
        title='Solicitudes Farmacovigilancia'
        subtitle='Reportes de eventos adversos recibidos desde los sitios web. Contienen datos de salud: solo los ve el personal autorizado de cada empresa.'
      />

      <div className={requestListStyles.statGrid}>
        <StatFilterTile
          icon={<IconClipboardList size={20} />}
          label='Abiertas'
          value={counts.open}
          tone='info'
          active={status === 'open' && !serious}
          onClick={() => {
            setSeriousFilter(null);
            setStatusFilter('open');
          }}
          ariaLabel='Mostrar reportes abiertos'
        />
        <StatFilterTile
          icon={<IconAlertTriangle size={20} />}
          label='Serias abiertas'
          value={counts.seriousOpen}
          tone={counts.seriousOpen > 0 ? 'critical' : 'ok'}
          active={status === 'open' && serious === 'yes'}
          onClick={() => {
            setStatusFilter('open');
            setSeriousFilter('yes');
          }}
          ariaLabel='Mostrar eventos serios abiertos'
          hint={counts.seriousOpen > 0 ? 'Prioridad' : undefined}
        />
        <StatFilterTile
          icon={<IconCalendarEvent size={20} />}
          label='Recibidas este mes'
          value={counts.thisMonth}
          tone='violet'
        />
        <StatFilterTile
          icon={<IconShieldHeart size={20} />}
          label='Total'
          value={counts.total}
          tone='idle'
          active={status === 'all' && !serious}
          onClick={() => {
            setSeriousFilter(null);
            setStatusFilter('all');
          }}
          ariaLabel='Mostrar todos los reportes'
        />
      </div>

      <FilterPanel
        expanded={filtersOpen}
        onToggle={() => setFiltersOpen((v) => !v)}
        icon={<IconFilter size={18} />}
      >
        {filtersOpen && (
          <Box p='md' pt={0}>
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
                  onChange={setStatusFilter}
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
                onChange={setSeriousFilter}
                w={160}
              />
            </Group>
          </Box>
        )}
      </FilterPanel>

      {error && (
        <Alert color='red' variant='light' mt='md' title='Error'>
          {error}
        </Alert>
      )}

      <Card shadow='sm' radius='md' withBorder className='overflow-hidden' mt='md' pos='relative'>
        <LoadingOverlay visible={loading} />

        <Group justify='space-between' align='center' mb='xs' wrap='wrap' gap='sm'>
          <Title order={3} className='flex items-center gap-2 text-lg sm:text-xl'>
            <IconShieldHeart size={20} />
            Lista de reportes
          </Title>
          <Text size='sm' c='dimmed'>
            {data ? `${data.total} reporte(s)` : '—'}
          </Text>
        </Group>

        <Box mb='md'>
          <IosSearchField
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder='Buscar radicado, medicamento, lote o país'
            ariaLabel='Buscar reportes de farmacovigilancia'
            meta={
              query
                ? `Buscando “${query}” · ${data?.total ?? 0} resultado(s)`
                : 'No importan tildes ni mayúsculas'
            }
          />
        </Box>

        {!data && loading ? null : data && data.rows.length === 0 ? (
          <Text size='sm' c='dimmed' ta='center' py='xl'>
            No hay reportes con estos filtros.
          </Text>
        ) : (
          data && (
            <>
              <Stack gap='xs' hiddenFrom='md'>
                {data.rows.map((r) => (
                  <Paper
                    key={r.id}
                    withBorder
                    radius='md'
                    p='sm'
                    role='button'
                    tabIndex={0}
                    onClick={() => openRow(r.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') openRow(r.id);
                    }}
                    style={{ cursor: 'pointer' }}
                  >
                    <Group justify='space-between' wrap='nowrap' gap='xs' mb={4}>
                      <Text size='sm' fw={700} c='var(--mantine-color-teal-light-color)'>
                        {r.consecutive || `#${r.id}`}
                      </Text>
                      {r.serious ? (
                        <Badge color='red' variant='light' leftSection={<IconAlertTriangle size={12} />}>
                          Serio
                        </Badge>
                      ) : (
                        <Badge variant='light' color={r.open ? 'blue' : 'gray'}>
                          {r.status}
                        </Badge>
                      )}
                    </Group>
                    <Text size='sm' fw={600} lineClamp={2}>
                      {r.drug ?? 'Sin medicamento'}
                    </Text>
                    <Text size='xs' c='dimmed' mt={6}>
                      {[r.company, r.country, formatDate(r.createdAt), `${r.daysOpen} día(s)`]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </Paper>
                ))}
              </Stack>

              <Box visibleFrom='md' className='overflow-x-auto'>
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
                      <Table.Tr
                        key={r.id}
                        style={{ cursor: 'pointer' }}
                        onClick={() => openRow(r.id)}
                      >
                        <Table.Td>
                          <Text size='sm' fw={700} c='var(--mantine-color-teal-light-color)'>
                            {r.consecutive || `#${r.id}`}
                          </Text>
                        </Table.Td>
                        <Table.Td>{r.company}</Table.Td>
                        <Table.Td>{formatDate(r.createdAt)}</Table.Td>
                        <Table.Td>{formatDate(r.eventDate)}</Table.Td>
                        <Table.Td>{r.drug ?? '—'}</Table.Td>
                        <Table.Td>{r.batch ?? '—'}</Table.Td>
                        <Table.Td>
                          {r.serious ? (
                            <Badge
                              color='red'
                              variant='light'
                              leftSection={<IconAlertTriangle size={12} />}
                              title={r.seriousness ?? ''}
                            >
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
              </Box>
            </>
          )
        )}
      </Card>

      {data && totalPages > 1 && (
        <Group justify='center' mt='md'>
          <Pagination total={totalPages} value={page} onChange={setPage} />
        </Group>
      )}
      {data?.truncated && (
        <Text size='xs' c='dimmed' ta='center' mt='xs'>
          Se muestran los 2.000 reportes más recientes. Use la búsqueda o los filtros para acotar.
        </Text>
      )}
    </RequestsPage>
  );
}

export default function PharmacovigilancePage() {
  return (
    <Suspense fallback={null}>
      <Inbox />
    </Suspense>
  );
}
