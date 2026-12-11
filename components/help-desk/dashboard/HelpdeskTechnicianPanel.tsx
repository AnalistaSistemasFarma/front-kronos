'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Drawer,
  Group,
  MultiSelect,
  Paper,
  Progress,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCalendar,
  IconFilterOff,
  IconRefresh,
  IconSearch,
  IconUser,
} from '@tabler/icons-react';
import type { CaseStatusGroup, HelpdeskCaseDetailResult } from '../../../lib/help-desk/dashboard/aggregate';
import { distinctValues } from '../../../lib/help-desk/dashboard/caseFilters';
import {
  countPanelFilters,
  EMPTY_PANEL_FILTERS,
  filterPanelCases,
  GROUP_DIMENSIONS,
  GROUP_LABELS,
  groupPanelCases,
  rangeFromYearMonth,
  summarizeStatus,
  toggleGroupValue,
  type GroupDimension,
  type PanelStatus,
  type TechnicianPanelFilters,
} from '../../../lib/help-desk/dashboard/technicianPanel';
import { companyRowStyle } from '../../../lib/ui/companyColors';
import { PREF_COMPANY_COLORS } from '../../../lib/ui/preferences';
import CompanyLogo from '../../ui/CompanyLogo';
import { useUiPreference } from '../../ui/useUiPreference';
import HelpdeskCaseDetailModal from './HelpdeskCaseDetailModal';

const STATUS_COLORS: Record<CaseStatusGroup, string> = { open: 'blue', resolved: 'green', cancelled: 'gray' };
const formatNumber = (n: number) => new Intl.NumberFormat('es-CO').format(n);
const formatDays = (d: number | null) =>
  d == null ? '—' : `${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 }).format(d)} días`;

function formatDate(isoDay: string | null): string {
  if (!isoDay) return '—';
  return new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${isoDay}T00:00:00Z`)
  );
}

/**
 * Dashboard Helpdesk · technician panel: every case of one technician, with
 * status, date, area, category, subcategory and activity filters, grouped
 * views and the detail of each case.
 */
export default function HelpdeskTechnicianPanel({
  technician,
  companyId,
  year,
  month,
  onClose,
}: {
  /** null = closed */
  technician: string | null;
  /** Dashboard company filter (undefined = all companies). */
  companyId?: string;
  /** Dashboard year / month, used as the initial date range. */
  year?: number | null;
  month?: number | null;
  onClose: () => void;
}) {
  const [data, setData] = useState<HelpdeskCaseDetailResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<TechnicianPanelFilters>(EMPTY_PANEL_FILTERS);
  const [groupBy, setGroupBy] = useState<GroupDimension>('department');
  const [detailId, setDetailId] = useState<number | null>(null);
  const [companyColors] = useUiPreference<boolean>(PREF_COMPANY_COLORS, false);

  const setFilter = <K extends keyof TechnicianPanelFilters>(key: K, value: TechnicianPanelFilters[K]) =>
    setFilters((prev) => ({ ...prev, [key]: value }));

  const load = useCallback(async () => {
    if (!technician) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ bucket: 'all', dimension: 'technician', value: technician });
      if (companyId) params.set('company', companyId);
      const res = await fetch(`/api/help-desk/dashboard/cases?${params.toString()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudieron cargar los casos del técnico.');
      setData(json as HelpdeskCaseDetailResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setLoading(false);
    }
  }, [technician, companyId]);

  // New technician: reset the filters (dates start at the dashboard period) and load.
  useEffect(() => {
    if (!technician) return;
    setData(null);
    setFilters({ ...EMPTY_PANEL_FILTERS, ...rangeFromYearMonth(year, month) });
    setGroupBy('department');
    void load();
  }, [technician, load, year, month]);

  const cases = useMemo(() => data?.cases ?? [], [data]);
  const visible = useMemo(() => filterPanelCases(cases, filters), [cases, filters]);
  const summary = useMemo(() => summarizeStatus(cases, filters), [cases, filters]);
  const groups = useMemo(() => groupPanelCases(cases, filters, groupBy), [cases, filters, groupBy]);
  const groupMax = Math.max(1, ...groups.map((g) => g.total));
  const options = useMemo(
    () => Object.fromEntries(GROUP_DIMENSIONS.map((d) => [d, distinctValues(cases, (c) => c[d])])) as Record<GroupDimension, string[]>,
    [cases]
  );
  const active = countPanelFilters(filters);
  const loadingFirst = loading && !data;

  const statusData = [
    { value: 'all', label: `Todos (${formatNumber(summary.all)})` },
    { value: 'open', label: `Abiertos (${formatNumber(summary.open)})` },
    { value: 'resolved', label: `Resueltos (${formatNumber(summary.resolved)})` },
    { value: 'cancelled', label: `Cancelados (${formatNumber(summary.cancelled)})` },
  ];

  return (
    <Drawer
      opened={technician != null}
      onClose={onClose}
      position='right'
      size='min(1280px, 96vw)'
      padding='md'
      title={
        <Group gap='xs' wrap='nowrap'>
          <IconUser size={20} />
          <Title order={4}>{technician}</Title>
          {data ? (
            <Badge variant='light' size='lg'>
              {formatNumber(data.total)} casos
            </Badge>
          ) : null}
        </Group>
      }
    >
      <Stack gap='md'>
        {error ? (
          <Alert color='red' variant='light' icon={<IconAlertCircle size={18} />} title='Error al cargar'>
            {error}
          </Alert>
        ) : null}
        {data?.truncated ? (
          <Alert color='yellow' variant='light' icon={<IconAlertCircle size={18} />}>
            Se cargaron los {formatNumber(data.cases.length)} casos más recientes de {formatNumber(data.total)}.
          </Alert>
        ) : null}

        {/* Filters */}
        <Paper withBorder radius='md' p='sm'>
          <Stack gap='sm'>
            <Group justify='space-between' wrap='wrap' gap='sm'>
              <SegmentedControl
                value={filters.status}
                onChange={(v) => setFilter('status', v as PanelStatus)}
                data={statusData}
                disabled={loadingFirst}
              />
              <Group gap='xs'>
                <Button
                  variant='light'
                  color='gray'
                  leftSection={<IconFilterOff size={16} />}
                  disabled={active === 0}
                  onClick={() => setFilters(EMPTY_PANEL_FILTERS)}
                >
                  Limpiar filtros{active > 0 ? ` (${active})` : ''}
                </Button>
                <Button variant='light' leftSection={<IconRefresh size={16} />} loading={loading} onClick={() => void load()}>
                  Actualizar
                </Button>
              </Group>
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing='sm'>
              <TextInput
                type='date'
                label='Creado desde'
                leftSection={<IconCalendar size={16} />}
                value={filters.from}
                onChange={(e) => setFilter('from', e.currentTarget.value)}
              />
              <TextInput
                type='date'
                label='Creado hasta'
                leftSection={<IconCalendar size={16} />}
                value={filters.to}
                onChange={(e) => setFilter('to', e.currentTarget.value)}
              />
              <TextInput
                label='Buscar'
                placeholder='Número, asunto, empresa…'
                leftSection={<IconSearch size={16} />}
                value={filters.search}
                onChange={(e) => setFilter('search', e.currentTarget.value)}
              />
            </SimpleGrid>
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing='sm'>
              {GROUP_DIMENSIONS.map((d) => (
                <MultiSelect
                  key={d}
                  label={GROUP_LABELS[d]}
                  data={options[d]}
                  value={filters[d]}
                  onChange={(v) => setFilter(d, v)}
                  placeholder={filters[d].length ? undefined : 'Todas'}
                  searchable
                  clearable
                  nothingFoundMessage='Sin coincidencias'
                  maxDropdownHeight={260}
                />
              ))}
            </SimpleGrid>
          </Stack>
        </Paper>

        {/* KPIs */}
        <SimpleGrid cols={{ base: 2, sm: 5 }} spacing='sm'>
          {[
            { label: 'Casos', value: formatNumber(visible.length), color: undefined },
            { label: 'Abiertos', value: formatNumber(summary.open), color: 'blue' },
            { label: 'Resueltos', value: formatNumber(summary.resolved), color: 'green' },
            { label: 'Cancelados', value: formatNumber(summary.cancelled), color: 'gray' },
            { label: 'Tiempo medio', value: formatDays(summary.avgResolutionDays), color: 'grape' },
          ].map((k) => (
            <Paper key={k.label} withBorder radius='md' p='sm'>
              <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
                {k.label}
              </Text>
              {loadingFirst ? (
                <Skeleton height={24} mt={4} />
              ) : (
                <Text fw={700} size='xl' c={k.color}>
                  {k.value}
                </Text>
              )}
            </Paper>
          ))}
        </SimpleGrid>

        {/* Grouped view */}
        <Paper withBorder radius='md' p='sm'>
          <Group justify='space-between' wrap='wrap' gap='xs' mb='xs'>
            <Text fw={600} size='sm'>
              Casos organizados por {GROUP_LABELS[groupBy].toLowerCase()}
            </Text>
            <SegmentedControl
              size='xs'
              value={groupBy}
              onChange={(v) => setGroupBy(v as GroupDimension)}
              data={GROUP_DIMENSIONS.map((d) => ({ value: d, label: GROUP_LABELS[d] }))}
            />
          </Group>
          <Text size='xs' c='dimmed' mb='xs'>
            Haga clic en una fila para filtrar los casos; vuelva a hacer clic para quitar el filtro.
          </Text>
          {loadingFirst ? (
            <Skeleton height={160} />
          ) : groups.length === 0 ? (
            <Text size='sm' c='dimmed' ta='center' py='sm'>
              Sin casos para los filtros seleccionados.
            </Text>
          ) : (
            <ScrollArea.Autosize mah={260} type='auto'>
              <Table highlightOnHover verticalSpacing={4} fz='sm'>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{GROUP_LABELS[groupBy]}</Table.Th>
                    <Table.Th ta='right'>Casos</Table.Th>
                    <Table.Th ta='right'>Abiertos</Table.Th>
                    <Table.Th ta='right'>Resueltos</Table.Th>
                    <Table.Th ta='right'>Cancelados</Table.Th>
                    <Table.Th w={180}>%</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {groups.map((g) => {
                    const selected = filters[groupBy].length === 1 && filters[groupBy][0] === g.name;
                    const dimmed = filters[groupBy].length > 0 && !filters[groupBy].includes(g.name);
                    return (
                      <Table.Tr
                        key={g.name}
                        onClick={() => setFilters((prev) => toggleGroupValue(prev, groupBy, g.name))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setFilters((prev) => toggleGroupValue(prev, groupBy, g.name));
                          }
                        }}
                        tabIndex={0}
                        role='button'
                        aria-pressed={selected}
                        style={{
                          cursor: 'pointer',
                          ...(selected ? { background: 'var(--mantine-color-blue-light)', fontWeight: 600 } : {}),
                          ...(dimmed ? { opacity: 0.55 } : {}),
                        }}
                      >
                        <Table.Td>{g.name}</Table.Td>
                        <Table.Td ta='right' fw={600}>
                          {formatNumber(g.total)}
                        </Table.Td>
                        <Table.Td ta='right' c='blue'>
                          {formatNumber(g.open)}
                        </Table.Td>
                        <Table.Td ta='right' c='green'>
                          {formatNumber(g.resolved)}
                        </Table.Td>
                        <Table.Td ta='right' c='dimmed'>
                          {formatNumber(g.cancelled)}
                        </Table.Td>
                        <Table.Td>
                          <Group gap={6} wrap='nowrap'>
                            <Progress value={(g.total / groupMax) * 100} size='sm' radius='xl' style={{ flex: 1 }} />
                            <Text size='xs' c='dimmed' w={44} ta='right'>
                              {new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 }).format(g.percent)} %
                            </Text>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </ScrollArea.Autosize>
          )}
        </Paper>

        {/* Cases */}
        <Paper withBorder radius='md' p='sm'>
          <Text fw={600} size='sm' mb={4}>
            Casos ({formatNumber(visible.length)})
          </Text>
          <Text size='xs' c='dimmed' mb='xs'>
            Haga clic en un caso para ver su detalle.
          </Text>
          {loadingFirst ? (
            <Skeleton height={240} />
          ) : visible.length === 0 ? (
            <Text size='sm' c='dimmed' ta='center' py='lg'>
              Ningún caso cumple los filtros.
            </Text>
          ) : (
            <ScrollArea.Autosize mah='50vh' type='auto'>
              <Table striped={!companyColors} highlightOnHover withTableBorder stickyHeader miw={1100} fz='sm'>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>N.º</Table.Th>
                    <Table.Th>Asunto</Table.Th>
                    <Table.Th>Estado</Table.Th>
                    <Table.Th>Empresa</Table.Th>
                    <Table.Th>Área</Table.Th>
                    <Table.Th>Categoría</Table.Th>
                    <Table.Th>Subcategoría</Table.Th>
                    <Table.Th>Artículo</Table.Th>
                    <Table.Th>Creado</Table.Th>
                    <Table.Th>Cierre</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {visible.map((c) => (
                    <Table.Tr
                      key={c.id}
                      onClick={() => setDetailId(c.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') setDetailId(c.id);
                      }}
                      tabIndex={0}
                      role='button'
                      aria-label={`Ver el detalle del caso ${c.id}`}
                      style={{ cursor: 'pointer', ...companyRowStyle(c.company, companyColors) }}
                    >
                      <Table.Td fw={600}>{c.id}</Table.Td>
                      <Table.Td>
                        <Text size='sm' lineClamp={2}>
                          {c.subject}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Badge size='sm' variant='light' color={STATUS_COLORS[c.statusGroup]}>
                          {c.status}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <CompanyLogo name={c.company} />
                      </Table.Td>
                      <Table.Td>{c.department}</Table.Td>
                      <Table.Td>{c.category}</Table.Td>
                      <Table.Td>{c.subcategory}</Table.Td>
                      <Table.Td>{c.activity}</Table.Td>
                      <Table.Td style={{ whiteSpace: 'nowrap' }}>{formatDate(c.createdAt)}</Table.Td>
                      <Table.Td style={{ whiteSpace: 'nowrap' }}>{formatDate(c.endDate)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea.Autosize>
          )}
        </Paper>
      </Stack>

      <HelpdeskCaseDetailModal caseId={detailId} onClose={() => setDetailId(null)} />
    </Drawer>
  );
}
