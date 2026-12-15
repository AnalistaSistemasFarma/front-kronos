'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Collapse,
  Grid,
  Group,
  Loader,
  LoadingOverlay,
  Pagination,
  Paper,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCalendarEvent,
  IconCheck,
  IconClockHour4,
  IconDownload,
  IconExternalLink,
  IconFilter,
  IconListDetails,
  IconMapPin,
  IconSearch,
  IconX,
} from '@tabler/icons-react';
import {
  FilterPanel,
  RequestsHeader,
  RequestsPage,
} from '../../../../../components/request-general/list/RequestListUi';
import { ResizableTh, useColumnWidths } from '../../../../../components/ui/ResizableTh';
import { addDataSheet, downloadWorkbook } from '../../../../../lib/dashboard/excel/excelHelpers';
import {
  ART_DESIGN_COLUMNS,
  ART_LEGALIZATION_COLUMNS,
  ART_TABS,
  DEFAULT_ART_TAB,
  EMPTY_ART_FILTERS,
  getArtTab,
  type ArtColumn,
  type ArtFilters,
  type ArtLinkTarget,
  type ArtRow,
  type ArtTab,
  type ArtTabConfig,
} from './types';

const PAGE_SIZE = 50;

function formatDate(raw: unknown): string {
  if (!raw) return '—';
  const text = String(raw);
  const [y, m, d] = text.slice(0, 10).split('-');
  if (!y || !m || !d) return text;
  const time = text.slice(11, 16);
  return /^\d{2}:\d{2}$/.test(time) ? `${d}-${m}-${y} ${time}` : `${d}-${m}-${y}`;
}

function cellText(row: ArtRow, column: ArtColumn): string {
  if (!column.field) return '';
  const value = row[column.field];
  if (value === null || value === undefined || value === '') return '';
  return column.kind === 'text' ? String(value) : formatDate(value);
}

async function fetchArts(tab: ArtTabConfig): Promise<ArtRow[]> {
  const params = new URLSearchParams({ process: tab.value });
  const response = await fetch(`${tab.endpoint}?${params.toString()}`);
  const data = (await response.json().catch(() => null)) as ArtRow[] | { error?: string } | null;
  if (!response.ok) {
    throw new Error((data && !Array.isArray(data) && data.error) || 'No se pudieron cargar las solicitudes.');
  }
  return Array.isArray(data) ? data : [];
}

function TaskDateBadge({ value, clickable = false }: { value: unknown; clickable?: boolean }) {
  const style = clickable ? { cursor: 'pointer' } : undefined;
  if (!value) {
    return (
      <Badge variant='light' color='gray' radius='xl' leftSection={<IconClockHour4 size={12} />} style={style}>
        Pendiente
      </Badge>
    );
  }
  return (
    <Badge
      variant='light'
      color='green'
      radius='xl'
      leftSection={<IconCheck size={12} />}
      rightSection={clickable ? <IconExternalLink size={11} /> : undefined}
      style={style}
    >
      {formatDate(value)}
    </Badge>
  );
}

function requestUrl(id: number): string {
  return `/process/request-general/view-request?id=${id}&from=general-requests`;
}

function RequestLink({ row, target, children }: { row: ArtRow; target: ArtLinkTarget; children: React.ReactNode }) {
  const id = target === 'design' ? row.design_request_id : row.request_id;
  if (!id) return <>{children}</>;
  const label = target === 'design' ? `Ver solicitud de diseño #${id}` : `Ver solicitud #${id}`;
  return (
    <Tooltip label={label} withArrow openDelay={300}>
      <Anchor
        href={requestUrl(id)}
        target='_blank'
        rel='noopener noreferrer'
        underline='hover'
        aria-label={label}
        style={{ display: 'inline-block', maxWidth: '100%' }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </Anchor>
    </Tooltip>
  );
}

function ArtCell({ row, column }: { row: ArtRow; column: ArtColumn }) {
  const content = <ArtCellContent row={row} column={column} />;
  return column.link ? (
    <RequestLink row={row} target={column.link}>
      {content}
    </RequestLink>
  ) : (
    content
  );
}

function ArtCellContent({ row, column }: { row: ArtRow; column: ArtColumn }) {
  if (column.kind === 'pending') {
    return (
      <Text size='sm' c='dimmed'>
        —
      </Text>
    );
  }
  const value = column.field ? row[column.field] : null;
  if (column.kind === 'task') return <TaskDateBadge value={value} clickable={Boolean(column.link)} />;
  if (column.field === 'request_id') {
    return (
      <Text size='sm' fw={700} c='var(--mantine-color-blue-light-color)'>
        #{row.request_id}
      </Text>
    );
  }
  if (column.kind === 'date') {
    const text = cellText(row, column);
    return text ? (
      <Text size='sm' c={column.link ? 'var(--mantine-color-blue-light-color)' : undefined} style={{ whiteSpace: 'nowrap' }}>
        {text}
      </Text>
    ) : (
      <Text size='sm' c='dimmed'>
        —
      </Text>
    );
  }
  const text = cellText(row, column);
  if (!text) {
    return (
      <Text size='sm' c='dimmed'>
        —
      </Text>
    );
  }
  return (
    <Tooltip label={text} multiline maw={320} withArrow openDelay={400}>
      <Text size='sm' fw={column.field === 'product' ? 600 : 400} lineClamp={2} style={{ overflowWrap: 'anywhere' }}>
        {text}
      </Text>
    </Tooltip>
  );
}

function matchesFilters(row: ArtRow, f: ArtFilters): boolean {
  const search = f.search.trim().toLowerCase();
  if (search) {
    const haystack = [row.request_id, row.product, row.art_code, row.sap_code, row.health_registration, row.holder]
      .filter((v) => v !== null && v !== undefined)
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(search)) return false;
  }
  if (f.country && (row.country ?? '') !== f.country) return false;
  const requestDate = row.design_request_date ? String(row.design_request_date).slice(0, 10) : '';
  if (f.dateFrom && (!requestDate || requestDate < f.dateFrom)) return false;
  if (f.dateTo && (!requestDate || requestDate > f.dateTo)) return false;
  return true;
}

function ArtsBoardPage() {
  const { data: session, status } = useSession();
  const router = useRouter();

  const [tab, setTab] = useState<ArtTab>(DEFAULT_ART_TAB);
  const [rows, setRows] = useState<ArtRow[]>([]);
  const [filters, setFilters] = useState<ArtFilters>(EMPTY_ART_FILTERS);
  const [filtersExpanded, setFiltersExpanded] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const tabConfig = getArtTab(tab);
  const columns = tabConfig.columns;

  const legalizationWidths = useColumnWidths(
    'arts-legalization',
    Object.fromEntries(ART_LEGALIZATION_COLUMNS.map((c) => [c.key, c.width]))
  );
  const designWidths = useColumnWidths(
    'arts-design',
    Object.fromEntries(ART_DESIGN_COLUMNS.map((c) => [c.key, c.width]))
  );
  const colWidths = tabConfig.widthsKey === 'legalization' ? legalizationWidths : designWidths;

  useEffect(() => {
    if (status === 'loading') return;
    if (!session) router.push('/login');
  }, [session, status, router]);

  useEffect(() => {
    if (!session) return;
    const seq = ++requestSeqRef.current;
    setRows([]);
    setCurrentPage(1);
    setError(null);
    setLoading(true);
    fetchArts(getArtTab(tab))
      .then((data) => {
        if (seq === requestSeqRef.current) setRows(data);
      })
      .catch((err) => {
        console.error('Error fetching arts:', err);
        if (seq === requestSeqRef.current) {
          setError(err instanceof Error ? err.message : 'No se pudieron cargar las solicitudes. Inténtalo de nuevo.');
        }
      })
      .finally(() => {
        if (seq === requestSeqRef.current) setLoading(false);
      });
  }, [session, tab]);

  const countryOptions = useMemo(
    () =>
      Array.from(new Set(rows.map((r) => r.country).filter((c): c is string => Boolean(c))))
        .sort((a, b) => a.localeCompare(b, 'es'))
        .map((c) => ({ value: c, label: c })),
    [rows]
  );

  const filteredRows = useMemo(() => rows.filter((r) => matchesFilters(r, filters)), [rows, filters]);
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const page = Math.min(currentPage, totalPages);
  const pageRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const activeFilters = Object.values(filters).filter(Boolean).length;

  const setFilter = <K extends keyof ArtFilters>(key: K, value: ArtFilters[K]) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setCurrentPage(1);
  };

  const clearFilters = () => {
    setFilters(EMPTY_ART_FILTERS);
    setCurrentPage(1);
  };

  async function exportToExcel() {
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    addDataSheet(
      workbook,
      tabConfig.label,
      columns.map((c) => ({ header: c.label, key: c.key, width: Math.round(c.width / 7) })),
      filteredRows.map((r) =>
        Object.fromEntries(
          columns.map((c) => [
            c.key,
            c.kind === 'task' && c.field && !r[c.field] ? 'Pendiente' : cellText(r, c),
          ])
        )
      )
    );
    const stamp = new Date().toISOString().slice(0, 10);
    await downloadWorkbook(workbook, `${tabConfig.fileName}-${stamp}.xlsx`);
  }

  if (status === 'loading') {
    return (
      <div
        style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)' }}
        className='flex items-center justify-center'
      >
        <Group gap='sm'>
          <Loader size='sm' />
          <Text c='dimmed'>Cargando...</Text>
        </Group>
      </div>
    );
  }

  if (!session) return null;

  const emptyTitle = rows.length === 0 ? 'No hay solicitudes' : 'No se encontraron solicitudes';
  const emptyMessage =
    rows.length === 0
      ? `Aún no hay solicitudes del proceso «${tab}»`
      : 'Ninguna solicitud coincide con los filtros aplicados';

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={[{ title: 'Procesos', href: '/process' }, { title: 'Artes' }, { title: 'Trazabilidad de artes' }]}
        title='Trazabilidad de artes'
        subtitle='Seguimiento de las solicitudes de artes y el avance de cada tarea del proceso'
        actions={
          <Tooltip label='Exporta las solicitudes filtradas de la pestaña actual' withArrow>
            <Button
              variant='default'
              radius='xl'
              leftSection={<IconDownload size={16} />}
              disabled={loading || filteredRows.length === 0}
              onClick={() => void exportToExcel()}
            >
              Descargar Excel
            </Button>
          </Tooltip>
        }
      />

      <Tabs
        value={tab}
        onChange={(v) => {
          if (v) setTab(v as ArtTab);
        }}
        variant='pills'
        radius='xl'
        mt='lg'
      >
        <Tabs.List>
          {ART_TABS.map((t) => (
            <Tabs.Tab key={t.value} value={t.value}>
              {t.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>

      <FilterPanel
        expanded={filtersExpanded}
        onToggle={() => setFiltersExpanded((v) => !v)}
        icon={<IconFilter size={18} />}
      >
        {activeFilters > 0 && !filtersExpanded ? (
          <Text size='sm' c='dimmed' mt={6}>
            {activeFilters} filtro{activeFilters === 1 ? '' : 's'} seleccionado{activeFilters === 1 ? '' : 's'}
          </Text>
        ) : null}
        <Collapse in={filtersExpanded}>
          <Box mt='md'>
            <Grid>
              <Grid.Col span={{ base: 12, sm: 6, md: 6 }}>
                <TextInput
                  label='Buscar'
                  description='N° solicitud, producto, titular, código arte, código SAP o registro sanitario'
                  placeholder='Ej. 0000-00-XX'
                  value={filters.search}
                  onChange={(e) => setFilter('search', e.currentTarget.value)}
                  leftSection={<IconSearch size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 2 }}>
                <Select
                  label='País'
                  description='País del arte'
                  placeholder='Todos'
                  clearable
                  searchable
                  data={countryOptions}
                  value={filters.country || null}
                  onChange={(v) => setFilter('country', v || '')}
                  leftSection={<IconMapPin size={16} />}
                  nothingFoundMessage='Sin coincidencias'
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 2 }}>
                <TextInput
                  label='Fecha desde'
                  description='Fecha de solicitud'
                  type='date'
                  value={filters.dateFrom}
                  onChange={(e) => setFilter('dateFrom', e.currentTarget.value)}
                  leftSection={<IconCalendarEvent size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 2 }}>
                <TextInput
                  label='Fecha hasta'
                  description='Fecha de solicitud'
                  type='date'
                  value={filters.dateTo}
                  onChange={(e) => setFilter('dateTo', e.currentTarget.value)}
                  leftSection={<IconCalendarEvent size={16} />}
                />
              </Grid.Col>
            </Grid>

            <Group justify='flex-end' mt='md'>
              <Button
                variant='outline'
                onClick={clearFilters}
                leftSection={<IconX size={16} />}
                disabled={activeFilters === 0}
              >
                Limpiar filtros
              </Button>
            </Group>
          </Box>
        </Collapse>
      </FilterPanel>

      {error && (
        <Alert icon={<IconAlertCircle size={20} />} title='Error' color='red' radius='lg' mt='md'>
          {error}
        </Alert>
      )}

      <Card shadow='sm' radius='md' withBorder className='overflow-hidden' mt='lg' pos='relative'>
        <LoadingOverlay visible={loading} />

        <Group justify='space-between' align='center' mb='md' wrap='wrap'>
          <Title order={3} className='flex items-center gap-2'>
            <IconListDetails size={20} />
            {tab}
          </Title>
          {!loading ? (
            <Text size='sm' c='dimmed'>
              {filteredRows.length === 0
                ? '0 resultados'
                : `${(page - 1) * PAGE_SIZE + 1}–${(page - 1) * PAGE_SIZE + pageRows.length} de ${filteredRows.length} solicitudes`}
            </Text>
          ) : null}
        </Group>

        <Stack gap='xs' hiddenFrom='md'>
          {pageRows.length === 0 ? (
            <Text size='sm' c='dimmed' ta='center' py='xl'>
              {loading ? 'Cargando...' : emptyMessage}
            </Text>
          ) : (
            pageRows.map((r, i) => (
              <Paper key={`${r.request_id}-${i}`} withBorder radius='md' p='sm'>
                <Group justify='space-between' wrap='nowrap' gap='xs' mb={6}>
                  <Text size='sm' fw={700} c='var(--mantine-color-blue-light-color)'>
                    #{r.request_id}
                  </Text>
                  <Text size='xs' c='dimmed'>
                    {formatDate(r.design_request_date)}
                  </Text>
                </Group>
                <Text size='sm' fw={600} mb={6} style={{ overflowWrap: 'anywhere' }}>
                  {r.product || '—'}
                </Text>
                <Grid gutter={6}>
                  {columns.filter(
                    (c) => !['request_id', 'product', 'design_request_date'].includes(c.key)
                  ).map((c) => (
                    <Grid.Col key={c.key} span={6}>
                      <Text size='xs' c='dimmed'>
                        {c.label}
                      </Text>
                      <ArtCell row={r} column={c} />
                    </Grid.Col>
                  ))}
                </Grid>
              </Paper>
            ))
          )}
        </Stack>

        <Box visibleFrom='md' className='overflow-x-auto'>
          <Table striped highlightOnHover style={{ tableLayout: 'fixed', minWidth: colWidths.total }}>
            <Table.Thead>
              <Table.Tr>
                {columns.map((c) => (
                  <ResizableTh key={c.key} col={c.key} width={colWidths.widths[c.key]} onResize={colWidths.setWidth}>
                    <Tooltip label={c.label} withArrow openDelay={400}>
                      <span>{c.label}</span>
                    </Tooltip>
                  </ResizableTh>
                ))}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {pageRows.length === 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={columns.length} py='xl'>
                    <div className='flex flex-col items-center gap-3 py-8 text-gray-500' style={{ position: 'sticky', left: 0, width: 'min(100%, 90vw)' }}>
                      <IconListDetails size={48} className='text-gray-300' />
                      <Text size='lg' fw={500}>
                        {loading ? 'Cargando...' : emptyTitle}
                      </Text>
                      {!loading ? (
                        <Text size='sm' c='gray.5'>
                          {emptyMessage}
                        </Text>
                      ) : null}
                    </div>
                  </Table.Td>
                </Table.Tr>
              ) : (
                pageRows.map((r, i) => (
                  <Table.Tr key={`${r.request_id}-${i}`}>
                    {columns.map((c) => (
                      <Table.Td key={c.key} style={{ verticalAlign: 'top' }}>
                        <ArtCell row={r} column={c} />
                      </Table.Td>
                    ))}
                  </Table.Tr>
                ))
              )}
            </Table.Tbody>
          </Table>
        </Box>

        {totalPages > 1 && (
          <Group justify='center' mt='md'>
            <Pagination total={totalPages} value={page} onChange={setCurrentPage} disabled={loading} />
          </Group>
        )}
      </Card>
    </RequestsPage>
  );
}

export default function ArtsTraceabilityPage() {
  return (
    <Suspense fallback={<div>Cargando...</div>}>
      <ArtsBoardPage />
    </Suspense>
  );
}
