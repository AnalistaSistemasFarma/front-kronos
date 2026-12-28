'use client';

import { useMemo, useState } from 'react';
import {
  Accordion,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Pagination,
  SegmentedControl,
  Select,
  SimpleGrid,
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
  IconAlertTriangle,
  IconChartBar,
  IconCheck,
  IconClockHour4,
  IconDatabase,
  IconDownload,
  IconExternalLink,
  IconFileDownload,
  IconListDetails,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconUserCheck,
} from '@tabler/icons-react';
import { RequestsHeader, RequestsPage, StatFilterTile } from '../request-general/list/RequestListUi';
import styles from '../request-general/list/requestList.module.css';
import {
  EMPTY_FILTERS,
  areaMetrics,
  bogotaDay,
  clarificationAlerts,
  clarificationRequestUrl,
  currentTasks,
  displayDay,
  displayNumber,
  filterOverview,
  findDuplicates,
  requestLabel,
  today,
  type ClarificationAlert,
  type Overview,
  type OverviewFilters,
  type OverviewRow,
  type ProductLine,
} from '../../lib/export-po-clarification/analytics';
import { AREA_ORDER } from '../../lib/export-po-clarification/constants';
import { exportClarifications } from './exportExcel';
import ForecastView from './ForecastView';
import MasterView from './MasterView';

type View = 'work' | 'management' | 'forecast' | 'master';
type Scope = 'mine' | 'pending' | 'all';
type Metric = 'all' | 'open' | 'closed' | 'overdue' | 'upcoming' | 'alerts' | 'pending';

const PAGE_SIZE = 25;

function unique(values: (string | null | undefined)[]): string[] {
  return [...new Set(values.filter((v): v is string => Boolean(v)))].sort((a, b) => a.localeCompare(b, 'es'));
}

function AlertBadges({ alerts }: { alerts: ClarificationAlert[] }) {
  if (!alerts.length) return <Text size='xs' c='dimmed'>Sin alertas</Text>;
  const errors = alerts.filter((a) => a.severity === 'error').length;
  return (
    <Tooltip
      multiline
      w={320}
      label={
        <Stack gap={4}>
          {alerts.map((a, i) => (
            <Text key={i} size='xs'>
              {a.message}
            </Text>
          ))}
        </Stack>
      }
    >
      <Badge
        variant='light'
        color={errors ? 'red' : 'yellow'}
        radius='xl'
        leftSection={<IconAlertTriangle size={12} />}
        aria-label={alerts.map((a) => a.message).join(' ')}
      >
        {alerts.length} alerta{alerts.length === 1 ? '' : 's'}
      </Badge>
    </Tooltip>
  );
}

function StateBadge({ row }: { row: OverviewRow }) {
  if (!row.open) {
    return (
      <Badge variant='light' color={row.statusCode === 2 ? 'green' : 'gray'} radius='xl' leftSection={<IconCheck size={12} />}>
        {row.status || 'Cerrada'}
      </Badge>
    );
  }
  return (
    <Stack gap={2} align='flex-start'>
      <Badge variant='light' color='blue' radius='xl' leftSection={<IconClockHour4 size={12} />}>
        {row.currentArea ? `En ${row.currentArea}` : row.status || 'Abierta'}
      </Badge>
      <Text size='xs' c='dimmed'>
        {row.tasksDone} de {row.tasksTotal} tareas hechas
      </Text>
    </Stack>
  );
}

export default function ClarificationWorkspace({
  data,
  onRefresh,
  onOpen,
  refreshing,
}: {
  data: Overview;
  onRefresh: () => void;
  onOpen: (id: number) => void;
  refreshing: boolean;
}) {
  const [view, setView] = useState<View>(() =>
    data.rows.some((r) => r.participates) || data.rows.length === 0 ? 'work' : 'management'
  );
  const [scope, setScope] = useState<Scope>(() => (data.rows.some((r) => r.participates) ? 'mine' : 'all'));
  const [metric, setMetric] = useState<Metric>('open');
  const [filters, setFilters] = useState<OverviewFilters>(EMPTY_FILTERS);
  const [layout, setLayout] = useState<'orders' | 'products'>('orders');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const now = today();

  const duplicates = useMemo(() => findDuplicates(data.rows), [data.rows]);
  const alerts = useMemo(
    () => new Map(data.rows.map((r) => [r.id, clarificationAlerts(r, duplicates, now)])),
    [data.rows, duplicates, now]
  );
  const has = (r: OverviewRow, code: ClarificationAlert['code']) => (alerts.get(r.id) ?? []).some((a) => a.code === code);

  const scoped = useMemo(() => {
    const base =
      view === 'work' && scope === 'mine'
        ? data.rows.filter((r) => r.participates)
        : view === 'work' && scope === 'pending'
          ? data.rows.filter((r) => r.pendingForMe)
          : data.rows;
    return filterOverview(base, filters);
  }, [data.rows, view, scope, filters]);

  const matches = (r: OverviewRow, m: Metric) => {
    switch (m) {
      case 'open':
        return r.open;
      case 'closed':
        return !r.open;
      case 'overdue':
        return has(r, 'overdue');
      case 'upcoming':
        return has(r, 'upcoming');
      case 'alerts':
        return (alerts.get(r.id) ?? []).length > 0;
      case 'pending':
        return r.pendingForMe;
      default:
        return true;
    }
  };

  const visible = scoped.filter((r) => matches(r, metric));
  const productLines: { r: OverviewRow; p: ProductLine | null; index: number }[] = visible.flatMap((r) => {
    const lines: { r: OverviewRow; p: ProductLine | null; index: number }[] = r.products.map((p, index) => ({ r, p, index }));
    return lines.length ? lines : [{ r, p: null, index: 0 }];
  });
  const totalItems = layout === 'products' ? productLines.length : visible.length;
  const pages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const start = (currentPage - 1) * PAGE_SIZE;

  const areas = useMemo(() => {
    const order = (a: string) => {
      const i = (AREA_ORDER as readonly string[]).indexOf(a);
      return i < 0 ? AREA_ORDER.length : i;
    };
    return areaMetrics(scoped, now).sort((a, b) => order(a.area) - order(b.area));
  }, [scoped, now]);

  const workload = useMemo(() => {
    const map = new Map<string, { assignee: string; active: number; overdue: number }>();
    for (const r of scoped) {
      const seen = new Set<string>();
      for (const t of currentTasks(r)) {
        const name = t.assignee || 'Sin responsable';
        if (seen.has(name)) continue;
        seen.add(name);
        const entry = map.get(name) ?? { assignee: name, active: 0, overdue: 0 };
        entry.active++;
        if ((alerts.get(r.id) ?? []).some((a) => a.code === 'overdue')) entry.overdue++;
        map.set(name, entry);
      }
    }
    return [...map.values()].sort((a, b) => b.active - a.active);
  }, [scoped, alerts]);

  const resolved = scoped.filter((r) => r.statusCode === 2 && r.createdAt && r.closedAt);
  const averageClose = resolved.length
    ? resolved.reduce((sum, r) => sum + Math.max(0, Date.parse(r.closedAt!) - Date.parse(r.createdAt!)) / 86400000, 0) /
      resolved.length
    : null;

  const setFilter = <K extends keyof OverviewFilters>(key: K, value: OverviewFilters[K]) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  };
  const chooseMetric = (m: Metric) => {
    setMetric(m);
    setPage(1);
  };
  const count = (m: Metric) => scoped.filter((r) => matches(r, m)).length;

  const download = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await exportClarifications(visible, duplicates);
    } catch {
      setExportError('No se pudo exportar el archivo de Excel');
    } finally {
      setExporting(false);
    }
  };

  const orderLink = (r: OverviewRow) => (
    <Anchor component='button' type='button' size='sm' fw={600} onClick={() => onOpen(r.id)}>
      {r.po || requestLabel(r)}
    </Anchor>
  );

  const actions = (r: OverviewRow) => (
    <Group gap={4} wrap='nowrap'>
      <Tooltip label='Abrir solicitud'>
        <Button
          size='compact-xs'
          variant={r.pendingForMe ? 'filled' : 'default'}
          component='a'
          href={clarificationRequestUrl(r.id)}
          target='_blank'
          rel='noopener noreferrer'
          rightSection={<IconExternalLink size={12} />}
        >
          {r.pendingForMe ? 'Atender' : 'Solicitud'}
        </Button>
      </Tooltip>
      <Tooltip label='Descargar PDF GCV-04-FR-015'>
        <Button
          size='compact-xs'
          variant='light'
          component='a'
          href={`/api/export-po-clarification/${r.id}/pdf`}
          leftSection={<IconFileDownload size={12} />}
          aria-label={`Descargar PDF de ${requestLabel(r)}`}
        >
          PDF
        </Button>
      </Tooltip>
    </Group>
  );

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={[{ title: 'Procesos', href: '/process' }, { title: 'Aclaración exterior' }]}
        title='Aclaración exterior'
        subtitle='Órdenes de compra de exportación, seguimiento por área y pronóstico'
        actions={
          <Group gap='xs'>
            <Badge variant='light' color='blue' radius='xl' leftSection={<IconCheck size={12} />}>
              Ambiente de pruebas
            </Badge>
            <Button variant='default' leftSection={<IconRefresh size={16} />} onClick={onRefresh} loading={refreshing}>
              Actualizar
            </Button>
            {data.createUrl ? (
              <Button component='a' href={data.createUrl} leftSection={<IconPlus size={16} />}>
                Nueva aclaración
              </Button>
            ) : null}
          </Group>
        }
      />

      <Tabs
        mt='md'
        value={view}
        onChange={(v) => {
          if (!v) return;
          setView(v as View);
          setPage(1);
        }}
        variant='pills'
        radius='xl'
        keepMounted={false}
        styles={{ tab: { width: 'auto', flex: '0 0 auto' } }}
      >
        <Tabs.List style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          <Tabs.Tab value='work' leftSection={<IconUserCheck size={16} />}>
            Trabajo de aclaraciones
          </Tabs.Tab>
          <Tabs.Tab value='management' leftSection={<IconChartBar size={16} />}>
            Gestión general
          </Tabs.Tab>
          <Tabs.Tab value='forecast' leftSection={<IconListDetails size={16} />}>
            Licitaciones y pronóstico
          </Tabs.Tab>
          <Tabs.Tab value='master' leftSection={<IconDatabase size={16} />}>
            Maestro de clientes
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value='forecast' pt='md'>
          <ForecastView rows={data.rows} truncated={data.truncated} onOpen={onOpen} />
        </Tabs.Panel>
        <Tabs.Panel value='master' pt='md'>
          <MasterView />
        </Tabs.Panel>
      </Tabs>

      {view === 'work' || view === 'management' ? (
        <Stack gap='md' mt='md'>
          {view === 'work' ? (
            <Group justify='space-between'>
              <Text size='sm' c='dimmed'>
                Cree sus aclaraciones, revise lo que respondió cada área y atienda lo que le corresponde.
              </Text>
              <div style={{ maxWidth: '100%', width: '100%' }}>
              <SegmentedControl
                fullWidth
                size='xs'
                value={scope}
                onChange={(v) => {
                  setScope(v as Scope);
                  setPage(1);
                }}
                data={[
                  { value: 'mine', label: `Mías (${data.rows.filter((r) => r.participates).length})` },
                  { value: 'pending', label: `Pendientes por mí (${data.rows.filter((r) => r.pendingForMe).length})` },
                  { value: 'all', label: 'Todas' },
                ]}
              />
              </div>
            </Group>
          ) : (
            <Text size='sm' c='dimmed'>
              Todas las aclaraciones de la empresa. Seleccione un indicador, un área o un responsable para ver las órdenes.
            </Text>
          )}

          <Card withBorder>
            <Stack gap='sm'>
              <TextInput
                leftSection={<IconSearch size={16} />}
                placeholder='Buscar por orden de compra, cliente, artículo, licitación o responsable'
                aria-label='Buscar aclaraciones'
                value={filters.search}
                onChange={(e) => setFilter('search', e.currentTarget.value)}
              />
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
                <Select
                  label='País'
                  placeholder='Todos'
                  clearable
                  searchable
                  data={unique(data.rows.map((r) => r.country))}
                  value={filters.country}
                  onChange={(v) => setFilter('country', v)}
                />
                <Select
                  label='Cliente'
                  placeholder='Todos'
                  clearable
                  searchable
                  data={unique(data.rows.map((r) => r.customer))}
                  value={filters.customer}
                  onChange={(v) => setFilter('customer', v)}
                />
                <Select
                  label='Área actual'
                  placeholder='Todas'
                  clearable
                  data={unique([...AREA_ORDER])}
                  value={filters.area}
                  onChange={(v) => setFilter('area', v)}
                />
                <Select
                  label='Responsable actual'
                  placeholder='Todos'
                  clearable
                  searchable
                  data={unique(data.rows.flatMap((r) => currentTasks(r).map((t) => t.assignee || 'Sin responsable')))}
                  value={filters.assignee}
                  onChange={(v) => setFilter('assignee', v)}
                />
                <TextInput
                  type='date'
                  label='Creada desde'
                  value={filters.from}
                  onChange={(e) => setFilter('from', e.currentTarget.value)}
                />
                <TextInput
                  type='date'
                  label='Creada hasta'
                  value={filters.to}
                  onChange={(e) => setFilter('to', e.currentTarget.value)}
                />
              </SimpleGrid>
              {JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS) ? (
                <Group justify='flex-end'>
                  <Button
                    variant='subtle'
                    size='xs'
                    onClick={() => {
                      setFilters(EMPTY_FILTERS);
                      setPage(1);
                    }}
                  >
                    Limpiar filtros
                  </Button>
                </Group>
              ) : null}
            </Stack>
          </Card>

          <div className={styles.statGrid}>
            <StatFilterTile icon={<IconClockHour4 size={20} />} label='En aclaración' value={count('open')} tone='info' active={metric === 'open'} onClick={() => chooseMetric('open')} />
            <StatFilterTile icon={<IconAlertCircle size={20} />} label='Despacho vencido' value={count('overdue')} tone='critical' active={metric === 'overdue'} onClick={() => chooseMetric('overdue')} />
            <StatFilterTile icon={<IconClockHour4 size={20} />} label='Despacho en 7 días' value={count('upcoming')} tone='warning' active={metric === 'upcoming'} onClick={() => chooseMetric('upcoming')} />
            <StatFilterTile icon={<IconAlertTriangle size={20} />} label='Con alertas' value={count('alerts')} tone='warning' active={metric === 'alerts'} onClick={() => chooseMetric('alerts')} />
            {view === 'work' ? (
              <StatFilterTile icon={<IconUserCheck size={20} />} label='Pendientes por mí' value={count('pending')} tone='violet' active={metric === 'pending'} onClick={() => chooseMetric('pending')} />
            ) : null}
            <StatFilterTile icon={<IconCheck size={20} />} label='Cerradas' value={count('closed')} tone='ok' active={metric === 'closed'} onClick={() => chooseMetric('closed')} />
            <StatFilterTile icon={<IconListDetails size={20} />} label='Todas' value={count('all')} tone='idle' active={metric === 'all'} onClick={() => chooseMetric('all')} />
          </div>

          {view === 'management' ? (
            <SimpleGrid cols={{ base: 1, lg: 2 }}>
              <Card withBorder>
                <Title order={4} mb={4}>
                  Seguimiento por área
                </Title>
                <Text size='sm' c='dimmed' mb='sm'>
                  Tiempo promedio de cierre:{' '}
                  {averageClose == null ? 'aún no hay aclaraciones resueltas' : `${displayNumber(averageClose)} días`}
                </Text>
                {areas.length ? (
                  <Table.ScrollContainer minWidth={480}>
                    <Table verticalSpacing='xs'>
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th>Área</Table.Th>
                          <Table.Th>En curso</Table.Th>
                          <Table.Th>Vencidas</Table.Th>
                          <Table.Th>Espera mayor</Table.Th>
                          <Table.Th>Promedio</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {areas.map((a) => (
                          <Table.Tr key={a.area}>
                            <Table.Td>
                              <Anchor
                                component='button'
                                type='button'
                                size='sm'
                                onClick={() => {
                                  setFilter('area', a.area);
                                  chooseMetric('open');
                                }}
                              >
                                {a.area}
                              </Anchor>
                            </Table.Td>
                            <Table.Td>{a.active}</Table.Td>
                            <Table.Td>{a.overdue}</Table.Td>
                            <Table.Td>{a.longestWait == null ? '—' : `${a.longestWait} días`}</Table.Td>
                            <Table.Td>{a.averageDays == null ? '—' : `${displayNumber(a.averageDays)} días`}</Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Table.ScrollContainer>
                ) : (
                  <Text size='sm' c='dimmed'>
                    No hay tareas para los filtros seleccionados.
                  </Text>
                )}
              </Card>
              <Card withBorder>
                <Title order={4} mb='sm'>
                  Pendientes por responsable
                </Title>
                {workload.length ? (
                  <Table verticalSpacing='xs'>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Responsable</Table.Th>
                        <Table.Th>En curso</Table.Th>
                        <Table.Th>Vencidas</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {workload.map((w) => (
                        <Table.Tr key={w.assignee}>
                          <Table.Td>
                            <Anchor
                              component='button'
                              type='button'
                              size='sm'
                              onClick={() => {
                                setFilter('assignee', w.assignee);
                                chooseMetric('open');
                              }}
                            >
                              {w.assignee}
                            </Anchor>
                          </Table.Td>
                          <Table.Td>{w.active}</Table.Td>
                          <Table.Td>{w.overdue}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                ) : (
                  <Text size='sm' c='dimmed'>
                    No hay aclaraciones pendientes para los filtros seleccionados.
                  </Text>
                )}
              </Card>
            </SimpleGrid>
          ) : null}

          <Accordion variant='separated' radius='md'>
            <Accordion.Item value='workflow'>
              <Accordion.Control>Flujo de la aclaración</Accordion.Control>
              <Accordion.Panel>
                <Stack gap={6}>
                  <Text size='sm'>
                    <b>1.</b> Comercial exterior crea la aclaración con la orden de compra y los productos.
                  </Text>
                  {data.workflow.map((s, i) => (
                    <Text key={`${s.task}-${i}`} size='sm'>
                      <b>{i + 2}.</b> {s.task}
                      {s.assignees ? ` — ${s.assignees}` : ''}
                      {s.conditional ? ' (solo si Planeación requiere compra de material)' : ''}
                    </Text>
                  ))}
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          </Accordion>

          {data.truncated ? (
            <Alert color='blue' icon={<IconAlertCircle size={16} />}>
              Se muestran las 500 aclaraciones más recientes.
            </Alert>
          ) : null}
          {exportError ? (
            <Alert color='red' icon={<IconAlertCircle size={16} />}>
              {exportError}
            </Alert>
          ) : null}

          <Card withBorder p={0}>
            <Group justify='space-between' p='md'>
              <SegmentedControl
                size='xs'
                value={layout}
                onChange={(v) => {
                  setLayout(v as 'orders' | 'products');
                  setPage(1);
                }}
                data={[
                  { value: 'orders', label: 'Por orden' },
                  { value: 'products', label: 'Cuadro por producto' },
                ]}
              />
              <Button
                size='xs'
                variant='default'
                leftSection={<IconDownload size={14} />}
                onClick={download}
                loading={exporting}
                disabled={!visible.length}
              >
                Exportar a Excel
              </Button>
            </Group>

            {visible.length === 0 ? (
              <Stack align='center' p='xl' gap={4}>
                <Text fw={600}>{data.rows.length === 0 ? 'Aún no hay aclaraciones' : 'Ninguna aclaración coincide'}</Text>
                <Text size='sm' c='dimmed' ta='center'>
                  {data.rows.length === 0
                    ? data.createUrl
                      ? 'Use «Nueva aclaración» para registrar la primera orden de compra.'
                      : 'Las aclaraciones aparecerán cuando Comercial exterior registre una orden de compra.'
                    : 'Pruebe con otro indicador, filtro o búsqueda.'}
                </Text>
              </Stack>
            ) : layout === 'orders' ? (
              <Table.ScrollContainer minWidth={1050}>
                <Table highlightOnHover verticalSpacing='sm'>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Orden de compra</Table.Th>
                      <Table.Th>Cliente</Table.Th>
                      <Table.Th>País</Table.Th>
                      <Table.Th>Despacho</Table.Th>
                      <Table.Th>Avance</Table.Th>
                      <Table.Th>Responsable actual</Table.Th>
                      <Table.Th>Alertas</Table.Th>
                      <Table.Th>Acciones</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {visible.slice(start, start + PAGE_SIZE).map((r) => (
                      <Table.Tr key={r.id}>
                        <Table.Td>
                          {orderLink(r)}
                          <Text size='xs' c='dimmed'>
                            {requestLabel(r)} · {displayDay(bogotaDay(r.createdAt))}
                          </Text>
                        </Table.Td>
                        <Table.Td>{r.customer || '—'}</Table.Td>
                        <Table.Td>{r.country || '—'}</Table.Td>
                        <Table.Td>{r.shipDate || 'Inmediato'}</Table.Td>
                        <Table.Td>
                          <StateBadge row={r} />
                        </Table.Td>
                        <Table.Td>
                          {r.open ? currentTasks(r).map((t) => t.assignee || 'Sin responsable').join(', ') || '—' : '—'}
                        </Table.Td>
                        <Table.Td>
                          <AlertBadges alerts={alerts.get(r.id) ?? []} />
                        </Table.Td>
                        <Table.Td>{actions(r)}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            ) : (
              <Table.ScrollContainer minWidth={1500}>
                <Table highlightOnHover verticalSpacing='sm' withColumnBorders>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Orden de compra</Table.Th>
                      <Table.Th>Cliente / país</Table.Th>
                      <Table.Th>Artículo</Table.Th>
                      <Table.Th>Cantidad</Table.Th>
                      <Table.Th>Presentación</Table.Th>
                      <Table.Th>Tipo de venta</Table.Th>
                      <Table.Th>Marcación</Table.Th>
                      <Table.Th>Planeación, Artes y Compras</Table.Th>
                      <Table.Th>Dirección Técnica</Table.Th>
                      <Table.Th>Planta</Table.Th>
                      <Table.Th>Despacho</Table.Th>
                      <Table.Th>Avance</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {productLines.slice(start, start + PAGE_SIZE).map(({ r, p, index }) => {
                      const areaText = (names: string[]) => {
                        const vals = p?.areaValues.filter((v) => names.includes(v.area)) ?? [];
                        return vals.length ? (
                          <Stack gap={2} maw={260}>
                            {vals.map((v, i) => (
                              <Text key={i} size='xs'>
                                <b>{v.label}:</b> {v.value}
                              </Text>
                            ))}
                          </Stack>
                        ) : (
                          <Text size='xs' c='dimmed'>
                            Sin diligenciar
                          </Text>
                        );
                      };
                      return (
                        <Table.Tr key={`${r.id}-${index}`}>
                          <Table.Td>
                            {orderLink(r)}
                            <Text size='xs' c='dimmed'>
                              {requestLabel(r)}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size='sm'>{r.customer || '—'}</Text>
                            <Text size='xs' c='dimmed'>
                              {r.country || '—'}
                            </Text>
                          </Table.Td>
                          <Table.Td>{p?.item || '—'}</Table.Td>
                          <Table.Td>{displayNumber(p?.quantity)}</Table.Td>
                          <Table.Td>{p?.presentation || '—'}</Table.Td>
                          <Table.Td>
                            {p?.saleType || '—'}
                            {p?.tender ? (
                              <Text size='xs' c='dimmed'>
                                Licitación {p.tender}
                              </Text>
                            ) : null}
                          </Table.Td>
                          <Table.Td>
                            <Text size='xs'>Etiqueta: {p?.labelMarking || '—'}</Text>
                            <Text size='xs'>Plegadiza: {p?.cartonMarking || '—'}</Text>
                          </Table.Td>
                          <Table.Td>{areaText(['Planeación', 'Artes', 'Compras'])}</Table.Td>
                          <Table.Td>{areaText(['Dirección Técnica'])}</Table.Td>
                          <Table.Td>{areaText(['Planta'])}</Table.Td>
                          <Table.Td>{r.shipDate || 'Inmediato'}</Table.Td>
                          <Table.Td>
                            <StateBadge row={r} />
                          </Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
            {pages > 1 ? (
              <Group justify='center' p='md'>
                <Pagination value={currentPage} onChange={setPage} total={pages} />
              </Group>
            ) : null}
          </Card>
        </Stack>
      ) : null}
    </RequestsPage>
  );
}
