'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Collapse,
  Group,
  LoadingOverlay,
  Pagination,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconCalendarEvent,
  IconChartBar,
  IconCircleCheck,
  IconClipboardList,
  IconEye,
  IconFileTypePdf,
  IconFilter,
  IconMailCog,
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
import {
  PharmacovigilanceDashboard,
  type PharmacovigilanceDashboardData,
} from '../../../../../components/pharmacovigilance/PharmacovigilanceDashboard';
import { CASE_STATUSES, CLASSIFICATIONS, caseStatusOf, classificationOf } from '../../../../../lib/pharmacovigilance/cases';

/**
 * PHARMACOVIGILANCE REQUESTS — dashboard and inbox (2026-12-15; dashboard 2026-12-16).
 * Same shell as «Solicitudes y Tareas Asignadas». The server enforces per-company access.
 */

type Row = {
  id: number;
  consecutive: string | null;
  companyId: number;
  company: string;
  createdAt: string;
  caseStatus: string;
  caseStatusLabel: string;
  classification: string;
  open: boolean;
  owners: string | null;
  daysOpen: number;
  lastUpdate: string | null;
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
  counts: { open: number; seriousOpen: number; thisMonth: number; closed: number; total: number };
  dashboard: PharmacovigilanceDashboardData;
  casesAvailable: boolean;
  companies: { id: number; name: string }[];
  manageCompanies: number[];
  truncated: boolean;
};

const PAGE_SIZE = 50;
const CRUMBS = [{ title: 'Procesos', href: '/process' }, { title: 'Solicitudes Farmacovigilancia' }];

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
}

function CaseBadge({ statusKey }: { statusKey: string }) {
  const s = caseStatusOf(statusKey);
  return (
    <Badge color={s.color} variant='light' styles={{ label: { textTransform: 'none' } }}>
      {s.label}
    </Badge>
  );
}

function ClassificationBadge({ row }: { row: Row }) {
  const c = classificationOf(row.classification);
  if (row.classification === 'unclassified' && row.serious) {
    return (
      <Tooltip label={`El reportante indicó: ${row.seriousness ?? 'serio'}`}>
        <Badge color='red' variant='outline' leftSection={<IconAlertTriangle size={12} />} styles={{ label: { textTransform: 'none' } }}>
          Sin clasificar · posible serio
        </Badge>
      </Tooltip>
    );
  }
  return (
    <Badge color={c.color} variant='light' styles={{ label: { textTransform: 'none' } }}>
      {c.label}
    </Badge>
  );
}

function Inbox() {
  const router = useRouter();
  const [company, setCompany] = useState<string | null>(null);
  const [status, setStatus] = useState('open');
  const [caseStatus, setCaseStatus] = useState<string | null>(null);
  const [classification, setClassification] = useState<string | null>(null);
  const [serious, setSerious] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dashboardOpen, setDashboardOpen] = useState(true);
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
    if (caseStatus) params.set('caseStatus', caseStatus);
    if (classification) params.set('classification', classification);
    if (serious) params.set('serious', serious);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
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
  }, [company, status, caseStatus, classification, serious, from, to, query, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const counts = data?.counts ?? { open: 0, seriousOpen: 0, thisMonth: 0, closed: 0, total: 0 };
  const canManage = (companyId: number) => Boolean(data?.manageCompanies.includes(companyId));

  const openRow = (id: number) => router.push(`/process/request-general/pharmacovigilance/request?id=${id}`);
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };
  const selectCaseStatus = (key: string | null) =>
    reset(() => {
      setCaseStatus(key);
      setStatus(key ? 'all' : 'open');
    });

  const actions = (r: Row) => (
    <Group gap={4} wrap='nowrap' onClick={(e) => e.stopPropagation()}>
      <Tooltip label='Abrir el caso'>
        <ActionIcon variant='subtle' aria-label='Abrir el caso' onClick={() => openRow(r.id)}>
          <IconEye size={18} />
        </ActionIcon>
      </Tooltip>
      {canManage(r.companyId) && (
        <Tooltip label='Descargar expediente en PDF'>
          <ActionIcon
            variant='subtle'
            color='red'
            aria-label='Descargar expediente en PDF'
            component='a'
            href={`/api/pharmacovigilance/requests/${r.id}/dossier`}
          >
            <IconFileTypePdf size={18} />
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={CRUMBS}
        title='Solicitudes Farmacovigilancia'
        subtitle='Reportes de eventos adversos recibidos desde los sitios web. Contienen datos de salud: solo los ve el personal autorizado de cada empresa.'
        actions={
          <Group gap='xs'>
            <Button
              variant='default'
              radius='xl'
              leftSection={<IconChartBar size={16} />}
              onClick={() => setDashboardOpen((v) => !v)}
            >
              {dashboardOpen ? 'Ocultar resumen' : 'Ver resumen'}
            </Button>
            {data && data.manageCompanies.length > 0 && (
              <Button
                variant='default'
                radius='xl'
                leftSection={<IconMailCog size={16} />}
                onClick={() => router.push('/process/request-general/pharmacovigilance/templates')}
              >
                Plantillas de correo
              </Button>
            )}
          </Group>
        }
      />

      {data && !data.casesAvailable && (
        <Alert color='yellow' variant='light' mt='md' title='Gestión de casos sin instalar'>
          Falta correr en la base el SQL 2026-12-16-pharmacovigilance-cases. Mientras tanto, todos los casos se ven como «Recibido» y no se pueden cambiar estados ni enviar correos.
        </Alert>
      )}

      <div className={requestListStyles.statGrid}>
        <StatFilterTile
          icon={<IconClipboardList size={20} />}
          label='Abiertos'
          value={counts.open}
          tone='info'
          active={status === 'open' && !serious && !caseStatus}
          onClick={() => reset(() => {
            setSerious(null);
            setCaseStatus(null);
            setStatus('open');
          })}
          ariaLabel='Mostrar casos abiertos'
        />
        <StatFilterTile
          icon={<IconAlertTriangle size={20} />}
          label='Serios abiertos'
          value={counts.seriousOpen}
          tone={counts.seriousOpen > 0 ? 'critical' : 'ok'}
          active={status === 'open' && serious === 'yes'}
          onClick={() => reset(() => {
            setCaseStatus(null);
            setStatus('open');
            setSerious('yes');
          })}
          ariaLabel='Mostrar eventos serios abiertos'
          hint={counts.seriousOpen > 0 ? 'Prioridad' : undefined}
        />
        <StatFilterTile icon={<IconCalendarEvent size={20} />} label='Recibidos este mes' value={counts.thisMonth} tone='violet' />
        <StatFilterTile
          icon={<IconCircleCheck size={20} />}
          label='Cerrados'
          value={counts.closed}
          tone='ok'
          active={status === 'closed' && !caseStatus}
          onClick={() => reset(() => {
            setSerious(null);
            setCaseStatus(null);
            setStatus('closed');
          })}
          ariaLabel='Mostrar casos cerrados'
        />
        <StatFilterTile
          icon={<IconShieldHeart size={20} />}
          label='Total'
          value={counts.total}
          tone='idle'
          active={status === 'all' && !serious && !caseStatus}
          onClick={() => reset(() => {
            setSerious(null);
            setCaseStatus(null);
            setStatus('all');
          })}
          ariaLabel='Mostrar todos los casos'
        />
      </div>

      <Collapse in={dashboardOpen && Boolean(data)}>
        {data && (
          <PharmacovigilanceDashboard data={data.dashboard} total={counts.total} activeStatus={caseStatus} onSelectStatus={selectCaseStatus} />
        )}
      </Collapse>

      <Box mt='md'>
        <FilterPanel expanded={filtersOpen} onToggle={() => setFiltersOpen((v) => !v)} icon={<IconFilter size={18} />}>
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
                    onChange={(v) => reset(() => setCompany(v))}
                    w={220}
                  />
                )}
                <div>
                  <Text size='sm' fw={500} mb={4}>
                    Casos
                  </Text>
                  <SegmentedControl
                    value={status}
                    onChange={(v) => reset(() => setStatus(v))}
                    data={[
                      { value: 'open', label: 'Abiertos' },
                      { value: 'closed', label: 'Cerrados' },
                      { value: 'all', label: 'Todos' },
                    ]}
                  />
                </div>
                <Select
                  label='Estado del caso'
                  placeholder='Todos'
                  clearable
                  data={CASE_STATUSES.map((s) => ({ value: s.key, label: s.label }))}
                  value={caseStatus}
                  onChange={selectCaseStatus}
                  w={240}
                />
                <Select
                  label='Clasificación'
                  placeholder='Todas'
                  clearable
                  data={CLASSIFICATIONS.map((c) => ({ value: c.key, label: c.label }))}
                  value={classification}
                  onChange={(v) => reset(() => setClassification(v))}
                  w={170}
                />
                <Select
                  label='Serio según el reportante'
                  placeholder='Todos'
                  clearable
                  data={[
                    { value: 'yes', label: 'Serio' },
                    { value: 'no', label: 'No serio' },
                  ]}
                  value={serious}
                  onChange={(v) => reset(() => setSerious(v))}
                  w={190}
                />
                <TextInput label='Recibido desde' type='date' value={from} onChange={(e) => reset(() => setFrom(e.currentTarget.value))} w={160} />
                <TextInput label='Recibido hasta' type='date' value={to} onChange={(e) => reset(() => setTo(e.currentTarget.value))} w={160} />
              </Group>
            </Box>
          )}
        </FilterPanel>
      </Box>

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
            Casos
          </Title>
          <Text size='sm' c='dimmed'>
            {data ? `${data.total} caso(s)` : '—'}
          </Text>
        </Group>

        <Box mb='md'>
          <IosSearchField
            value={search}
            onChange={(v) => reset(() => setSearch(v))}
            placeholder='Buscar radicado, medicamento, lote, país o estado'
            ariaLabel='Buscar casos de farmacovigilancia'
            meta={query ? `Buscando “${query}” · ${data?.total ?? 0} resultado(s)` : 'No importan tildes ni mayúsculas'}
          />
        </Box>

        {!data && loading ? null : data && data.rows.length === 0 ? (
          <Text size='sm' c='dimmed' ta='center' py='xl'>
            No hay casos con estos filtros.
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
                      <CaseBadge statusKey={r.caseStatus} />
                    </Group>
                    <Text size='sm' fw={600} lineClamp={2}>
                      {r.drug ?? 'Sin medicamento'}
                    </Text>
                    <Group justify='space-between' mt={6}>
                      <Text size='xs' c='dimmed'>
                        {[r.company, formatDate(r.createdAt), `${r.daysOpen} día(s)`].filter(Boolean).join(' · ')}
                      </Text>
                      {actions(r)}
                    </Group>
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
                      <Table.Th>Medicamento</Table.Th>
                      <Table.Th>Lote</Table.Th>
                      <Table.Th>Clasificación</Table.Th>
                      <Table.Th>Estado del caso</Table.Th>
                      <Table.Th>Responsable</Table.Th>
                      <Table.Th ta='right'>Días</Table.Th>
                      <Table.Th ta='right'>Acciones</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {data.rows.map((r) => (
                      <Table.Tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => openRow(r.id)}>
                        <Table.Td>
                          <Text size='sm' fw={700} c='var(--mantine-color-teal-light-color)'>
                            {r.consecutive || `#${r.id}`}
                          </Text>
                        </Table.Td>
                        <Table.Td>{r.company}</Table.Td>
                        <Table.Td>{formatDate(r.createdAt)}</Table.Td>
                        <Table.Td>{r.drug ?? '—'}</Table.Td>
                        <Table.Td>{r.batch ?? '—'}</Table.Td>
                        <Table.Td>
                          <ClassificationBadge row={r} />
                        </Table.Td>
                        <Table.Td>
                          <CaseBadge statusKey={r.caseStatus} />
                        </Table.Td>
                        <Table.Td>{r.owners ?? '—'}</Table.Td>
                        <Table.Td ta='right'>
                          <Text size='sm' c={r.open && r.daysOpen > 15 ? 'red' : undefined} fw={r.open && r.daysOpen > 15 ? 700 : undefined}>
                            {r.daysOpen}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Group justify='flex-end'>{actions(r)}</Group>
                        </Table.Td>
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
          Se muestran los 2.000 reportes más recientes. Use las fechas o la búsqueda para acotar.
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
