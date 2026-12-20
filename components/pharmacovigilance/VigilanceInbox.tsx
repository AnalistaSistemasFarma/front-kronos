'use client';

import { useCallback, useEffect, useState } from 'react';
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
  IconChartBar,
  IconEye,
  IconFileTypePdf,
  IconFilter,
  IconMailCog,
  IconShieldHeart,
} from '@tabler/icons-react';
import { FilterPanel, RequestsHeader, RequestsPage } from '../request-general/list/RequestListUi';
import IosSearchField from '../ui/IosSearchField';
import { ToneChip, panelStyles as ps, type StatusTone } from '../ui/panel/Panel';
import { PharmacovigilanceDashboard, type PharmacovigilanceDashboardData } from './PharmacovigilanceDashboard';
import { CASE_STATUSES, CLASSIFICATIONS, caseStatusOf, classificationOf } from '../../lib/pharmacovigilance/cases';
import { OVERDUE_DAYS, isPriorityCase } from '../../lib/pharmacovigilance/dashboard';
import { VIGILANCE_PROGRAMS, type VigilanceProgram } from '../../lib/pharmacovigilance/constants';

/**
 * VIGILANCE INBOX — dashboard and list of cases of one program (pharmacovigilance 2026-12-15;
 * technovigilance 2026-12-20). Same shell as «Solicitudes y Tareas Asignadas». The server
 * enforces the subprocess of the program per company.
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

/** UI copy that changes between programs. */
const COPY: Record<VigilanceProgram, { subtitle: string; product: string; noProduct: string; search: string }> = {
  pharmacovigilance: {
    subtitle:
      'Reportes de eventos adversos con medicamentos recibidos desde los sitios web. Contienen datos de salud: solo los ve el personal autorizado de cada empresa.',
    product: 'Medicamento',
    noProduct: 'Sin medicamento',
    search: 'Buscar radicado, medicamento, lote, país o estado',
  },
  technovigilance: {
    subtitle:
      'Reportes de eventos e incidentes con dispositivos médicos recibidos desde los sitios web. Contienen datos de salud: solo los ve el personal autorizado de cada empresa.',
    product: 'Dispositivo',
    noProduct: 'Sin dispositivo',
    search: 'Buscar radicado, dispositivo, lote, país o estado',
  },
};

const PAGE_SIZE = 50;

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
}

const STATUS_TONE: Record<string, StatusTone> = {
  received: 'info',
  in_review: 'info',
  info_requested: 'warning',
  investigating: 'info',
  sent_to_manufacturer: 'warning',
  closed_valid: 'ok',
  closed_invalid: 'idle',
};

const CLASSIFICATION_TONE: Record<string, StatusTone> = { unclassified: 'idle', serious: 'critical', non_serious: 'ok' };

/** List tabs: what the «Casos» card shows (counts come from the server). */
type ListTab = 'open' | 'priority' | 'closed' | 'all';

function CaseBadge({ statusKey }: { statusKey: string }) {
  const s = caseStatusOf(statusKey);
  return <ToneChip tone={STATUS_TONE[s.key] ?? 'idle'} label={s.label} />;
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
  return <ToneChip tone={CLASSIFICATION_TONE[c.key] ?? 'idle'} label={c.label} />;
}

/** Days open: green up to a week, amber until overdue, red after (closed cases stay neutral). */
function DaysPill({ row }: { row: Row }) {
  const tone: StatusTone = !row.open ? 'idle' : row.daysOpen > OVERDUE_DAYS ? 'critical' : row.daysOpen > 7 ? 'warning' : 'ok';
  return <ToneChip tone={tone} label={`${row.daysOpen} d`} />;
}

export default function VigilanceInbox({ program }: { program: VigilanceProgram }) {
  const config = VIGILANCE_PROGRAMS[program];
  const copy = COPY[program];
  const router = useRouter();
  const [company, setCompany] = useState<string | null>(null);
  const [status, setStatus] = useState('open');
  const [caseStatus, setCaseStatus] = useState<string | null>(null);
  const [classification, setClassification] = useState<string | null>(null);
  const [serious, setSerious] = useState<string | null>(null);
  const [priority, setPriority] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Summary hidden by default; «Ver resumen» opens it.
  const [dashboardOpen, setDashboardOpen] = useState(false);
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
    const params = new URLSearchParams({ program, status, page: String(page), pageSize: String(PAGE_SIZE) });
    if (company) params.set('company', company);
    if (caseStatus) params.set('caseStatus', caseStatus);
    if (classification) params.set('classification', classification);
    if (serious) params.set('serious', serious);
    if (priority) params.set('priority', '1');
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
  }, [program, company, status, caseStatus, classification, serious, priority, from, to, query, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const counts = data?.counts ?? { open: 0, seriousOpen: 0, thisMonth: 0, closed: 0, total: 0 };
  const canManage = (companyId: number) => Boolean(data?.manageCompanies.includes(companyId));

  const openRow = (id: number) => router.push(`/process/request-general/view-request?id=${id}&from=${program}`);

  const downloadDossier = async (id: number, consecutive: string | null) => {
    try {
      const r = await fetch(`/api/pharmacovigilance/requests/${id}/dossier`, { cache: 'no-store' });
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        setError(j?.error || 'No se pudo generar el expediente.');
        return;
      }
      const blob = await r.blob();
      const cd = r.headers.get('Content-Disposition') || '';
      const match = /filename="([^"]+)"/i.exec(cd);
      const fileName = match?.[1] || `Expediente-${consecutive || id}.pdf`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError('No se pudo descargar el expediente. Revise su conexión e intente de nuevo.');
    }
  };
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };
  const selectCaseStatus = (key: string | null) =>
    reset(() => {
      setCaseStatus(key);
      setPriority(false);
      setStatus(key ? 'all' : 'open');
    });

  const activeTab: ListTab | null = caseStatus ? null : priority ? 'priority' : (status as ListTab);
  const selectTab = (tab: ListTab) =>
    reset(() => {
      setCaseStatus(null);
      setPriority(tab === 'priority');
      setStatus(tab === 'priority' ? 'open' : tab);
    });
  const tabs: { key: ListTab; label: string; count: number }[] = [
    { key: 'open', label: 'Abiertos', count: counts.open },
    { key: 'priority', label: 'Serios abiertos', count: counts.seriousOpen },
    { key: 'closed', label: 'Cerrados', count: counts.closed },
    { key: 'all', label: 'Todos', count: counts.total },
  ];

  const actions = (r: Row) => (
    <Group gap={4} wrap='nowrap' onClick={(e) => e.stopPropagation()}>
      <Tooltip label='Abrir el caso'>
        <ActionIcon variant='subtle' aria-label='Abrir el caso' onClick={() => openRow(r.id)}>
          <IconEye size={18} />
        </ActionIcon>
      </Tooltip>
      {canManage(r.companyId) && (
        <Tooltip label='Descargar expediente en PDF'>
          <ActionIcon variant='subtle' color='red' aria-label='Descargar expediente en PDF' onClick={() => void downloadDossier(r.id, r.consecutive)}>
            <IconFileTypePdf size={18} />
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={[{ title: 'Procesos', href: '/process' }, { title: config.moduleTitle }]}
        title={config.moduleTitle}
        subtitle={copy.subtitle}
        actions={
          <Group gap='xs'>
            <Button variant='default' radius='xl' leftSection={<IconChartBar size={16} />} onClick={() => setDashboardOpen((v) => !v)}>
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

      <Collapse in={dashboardOpen && Boolean(data)}>
        {data && (
          <PharmacovigilanceDashboard data={data.dashboard} counts={counts} activeStatus={caseStatus} onSelectStatus={selectCaseStatus} onOpenCase={openRow} />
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

        <Group justify='space-between' align='center' mb='sm' wrap='wrap' gap='sm'>
          <Title order={3} className='flex items-center gap-2 text-lg sm:text-xl'>
            <IconShieldHeart size={20} />
            Casos
          </Title>
          <Text size='sm' c='dimmed'>
            {data ? `${data.total} caso(s)${caseStatus ? ` · ${caseStatusOf(caseStatus).label}` : ''}` : '—'}
          </Text>
        </Group>

        <div className={ps.tabList} role='tablist' aria-label='Qué casos mostrar' style={{ marginBottom: 12 }}>
          {tabs.map((t) => (
            <button
              key={t.key}
              type='button'
              role='tab'
              aria-selected={activeTab === t.key}
              className={`${ps.tab} ${activeTab === t.key ? ps.tabActive : ''}`}
              onClick={() => selectTab(t.key)}
            >
              {t.key === 'priority' && t.count > 0 ? <IconAlertTriangle size={14} color='var(--pn-critical)' aria-hidden /> : null}
              {t.label}
              <span className={ps.pill} style={{ padding: '1px 8px' }}>
                {t.count}
              </span>
            </button>
          ))}
        </div>

        <Box mb='md'>
          <IosSearchField
            value={search}
            onChange={(v) => reset(() => setSearch(v))}
            placeholder={copy.search}
            ariaLabel={`Buscar casos de ${config.label.toLowerCase()}`}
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
                      {r.drug ?? copy.noProduct}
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
                      <Table.Th>{copy.product}</Table.Th>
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
                        <Table.Td style={r.open && isPriorityCase(r) ? { boxShadow: 'inset 3px 0 0 var(--pn-critical)' } : undefined}>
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
                          <DaysPill row={r} />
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
