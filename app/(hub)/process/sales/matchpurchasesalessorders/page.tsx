'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Collapse,
  Grid,
  Group,
  Loader,
  LoadingOverlay,
  MultiSelect,
  Pagination,
  Paper,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconBuilding,
  IconBuildingStore,
  IconCalendarEvent,
  IconCheck,
  IconDownload,
  IconFileCheck,
  IconFilter,
  IconFlag,
  IconHash,
  IconInfoCircle,
  IconListDetails,
  IconProgress,
  IconSearch,
  IconX,
} from '@tabler/icons-react';
import {
  FilterPanel,
  RequestsHeader,
  RequestsPage,
} from '../../../../../components/request-general/list/RequestListUi';
import CompanyLogo from '../../../../../components/ui/CompanyLogo';
import { ResizableTh, useColumnWidths } from '../../../../../components/ui/ResizableTh';
import { addDataSheet, downloadWorkbook } from '../../../../../lib/dashboard/excel/excelHelpers';
import MatchOrderDetailModal from './MatchOrderDetailModal';
import { formatDate, formatMoney } from './format';
import {
  EMPTY_MATCH_FILTERS,
  EXTERNAL_COMPANIES,
  type MatchFilters,
  type MatchOrderRow,
  type MatchCompanyOption,
  type MatchOrdersPage,
} from './types';

const PAGE_SIZE = 50;

const STATUS_OPTIONS = [
  { value: 'Abierto', label: 'Abierto' },
  { value: 'Cerrado', label: 'Cerrado' },
  { value: 'Cancelado', label: 'Cancelado' },
];

const HAS_SALES_ORDER_OPTIONS = [
  { value: 'si', label: 'Con O.V creada' },
  { value: 'no', label: 'Sin O.V creada' },
];

function hasRequiredFilters(f: MatchFilters): boolean {
  return Boolean(f.supplier) && f.clients.length > 0;
}

function queryParams(f: MatchFilters, skip: number): URLSearchParams {
  const params = new URLSearchParams();
  f.clients.forEach((c) => params.append('client', c));
  params.append('supplier', f.supplier);
  if (f.salesOrderId) params.append('sales_order_id', f.salesOrderId);
  if (f.purchaseOrderId) params.append('purchase_order_id', f.purchaseOrderId);
  if (f.salesStatus) params.append('sales_status', f.salesStatus);
  if (f.purchaseStatus) params.append('purchase_status', f.purchaseStatus);
  if (f.hasSalesOrder) params.append('has_sales_order', f.hasSalesOrder);
  if (f.date_from) params.append('date_from', f.date_from);
  if (f.date_to) params.append('date_to', f.date_to);
  // Cursor de paginación (posición en SAP desde donde se leen las OC).
  params.append('skip', String(skip));
  return params;
}

async function fetchMatchOrders(f: MatchFilters, skip: number): Promise<MatchOrdersPage> {
  const response = await fetch(`/api/matchsalespurchases/orders?${queryParams(f, skip).toString()}`);
  const data = (await response.json().catch(() => ({}))) as Partial<MatchOrdersPage> & { error?: string };
  if (!response.ok) throw new Error(data.error || 'No se pudieron cargar las órdenes.');
  return {
    rows: Array.isArray(data.rows) ? data.rows : [],
    total: typeof data.total === 'number' ? data.total : null,
    hasMore: Boolean(data.hasMore),
    nextSkip: typeof data.nextSkip === 'number' ? data.nextSkip : null,
    scanned: typeof data.scanned === 'number' ? data.scanned : 0,
    warnings: Array.isArray(data.warnings) ? data.warnings : [],
  };
}

function PurchaseOrderRef({ row, compact = false }: { row: MatchOrderRow; compact?: boolean }) {
  if (!row.purchase_order_id) {
    return (
      <Tooltip label='Cliente externo: su orden de compra está en su propio sistema' withArrow>
        <Text size='sm' c='dimmed' fs='italic'>
          OC externa
        </Text>
      </Tooltip>
    );
  }
  return (
    <Text size='sm' fw={700} c='var(--mantine-color-blue-light-color)'>
      {compact ? `OC #${row.purchase_order_id}` : row.purchase_order_id}
    </Text>
  );
}

function SalesOrderRef({ row, compact = false }: { row: MatchOrderRow; compact?: boolean }) {
  if (!row.sales_order_id) {
    return (
      <Text size='sm' c={row.sales_lookup_failed ? 'orange' : 'dimmed'} fs='italic'>
        {row.sales_lookup_failed ? 'OV no disponible' : 'Sin OV'}
      </Text>
    );
  }
  return (
    <Group gap={6} wrap='nowrap'>
      <Text size='sm' fw={700} c='var(--mantine-color-violet-light-color)'>
        {compact ? `OV #${row.sales_order_id}` : row.sales_order_id}
      </Text>
      {row.sales_orders_count > 1 ? (
        <Tooltip label={`Esta OC tiene ${row.sales_orders_count} órdenes de venta`} withArrow>
          <Badge size='xs' variant='light' color='violet' radius='xl'>
            +{row.sales_orders_count - 1}
          </Badge>
        </Tooltip>
      ) : null}
    </Group>
  );
}

function PairLabel({ children, color }: { children: string; color: string }) {
  return (
    <Badge variant='light' color={color} radius='sm' size='xs' w={74} style={{ flexShrink: 0 }}>
      {children}
    </Badge>
  );
}

function PairCell({
  top,
  bottom,
  topLabel,
  bottomLabel,
}: {
  top: React.ReactNode;
  bottom: React.ReactNode;
  topLabel: string;
  bottomLabel: string;
}) {
  return (
    <Stack gap={8}>
      <Group gap={8} wrap='nowrap' align='center'>
        <PairLabel color='blue'>{topLabel}</PairLabel>
        <Box style={{ minWidth: 0 }}>{top}</Box>
      </Group>
      <Group gap={8} wrap='nowrap' align='center'>
        <PairLabel color='violet'>{bottomLabel}</PairLabel>
        <Box style={{ minWidth: 0 }}>{bottom}</Box>
      </Group>
    </Stack>
  );
}

function CompanyLine({ name }: { name: string }) {
  return (
    <Group gap={8} wrap='nowrap'>
      <CompanyLogo name={name} height={20} />
      <Text size='sm' fw={500} style={{ overflowWrap: 'anywhere' }}>
        {name}
      </Text>
    </Group>
  );
}

function OrderStatusBadge({ status }: { status: string | null }) {
  if (!status) {
    return (
      <Text size='sm' c='dimmed'>
        —
      </Text>
    );
  }
  const open = status === 'Abierto';
  const cancelled = status === 'Cancelado';
  return (
    <Badge
      variant='light'
      radius='xl'
      color={open ? 'yellow' : cancelled ? 'red' : 'green'}
      leftSection={open ? <IconProgress size={12} /> : cancelled ? <IconX size={12} /> : <IconCheck size={12} />}
    >
      {status}
    </Badge>
  );
}

function MatchSalesPurchaseOrdersPage() {
  const { data: session, status } = useSession();
  const router = useRouter();

  // Borrador del panel: no consulta hasta pulsar «Aplicar filtros».
  const [draft, setDraft] = useState<MatchFilters>(EMPTY_MATCH_FILTERS);
  // Filtros con los que se cargó la lista (se reutilizan al cambiar de página).
  const [applied, setApplied] = useState<MatchFilters | null>(null);
  const [rows, setRows] = useState<MatchOrderRow[]>([]);
  const [total, setTotal] = useState<number | null>(0);
  const [hasMore, setHasMore] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [companyOptions, setCompanyOptions] = useState<{ value: string; label: string }[]>([]);
  const [companiesError, setCompaniesError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRequired, setShowRequired] = useState(false);
  const [filtersExpanded, setFiltersExpanded] = useState(true);
  const [selected, setSelected] = useState<MatchOrderRow | null>(null);
  const requestSeqRef = useRef(0);
  // Empresa Cliente (única): empresas del endpoint + externas fijas (sin SAP).
  const clientCompanyOptions = [
    { group: 'Empresas con SAP', items: companyOptions },
    { group: 'Empresas externas', items: EXTERNAL_COMPANIES.map((c) => ({ value: String(c.id), label: c.name })) },
  ];
  // Cursor (posición en SAP) donde empieza cada página: [0, 50, …]. Con filtros de OV no es
  // (página - 1) * 50, porque se saltan las OC que no cumplen; lo dice el servidor (nextSkip).
  const pageStartsRef = useRef<number[]>([0]);
  // Filas mostradas antes de cada página (para el rango «51–100»), por si una página quedó corta.
  const rowOffsetsRef = useRef<number[]>([0]);
  // OC revisadas en SAP para la página actual (con filtros de OV puede pasar de 50).
  const [scanned, setScanned] = useState(0);

  const colWidths = useColumnWidths('cruce-ordenes-venta-compra', {
    empresas: 280,
    ordenes: 190,
    estados: 190,
    fechas: 190,
    comentarios: 320,
    total: 160,
  });

  useEffect(() => {
    if (status === 'loading') return;
    if (!session) router.push('/login');
  }, [session, status, router]);

  // Empresas con SAP configurado: opciones de Empresa Cliente (única) y Empresa Proveedor (múltiple).
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch('/api/matchsalespurchases/companies');
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as { companies?: MatchCompanyOption[] };
        if (cancelled) return;
        setCompanyOptions((data.companies ?? []).map((c) => ({ value: String(c.id), label: c.name })));
        setCompaniesError(null);
      } catch (err) {
        console.error('Error fetching match companies:', err);
        if (!cancelled) setCompaniesError('No se pudieron cargar las empresas.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session]);

  const set = <K extends keyof MatchFilters>(key: K, value: MatchFilters[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const loadPage = async (filters: MatchFilters, page: number) => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const skip = pageStartsRef.current[page - 1] ?? (page - 1) * PAGE_SIZE;
      const data = await fetchMatchOrders(filters, skip);
      if (seq !== requestSeqRef.current) return;
      // Inicio de la página siguiente; las posteriores se descartan (se recalculan al avanzar).
      pageStartsRef.current = pageStartsRef.current.slice(0, page);
      if (data.nextSkip !== null) pageStartsRef.current[page] = data.nextSkip;
      rowOffsetsRef.current = rowOffsetsRef.current.slice(0, page);
      rowOffsetsRef.current[page] = (rowOffsetsRef.current[page - 1] ?? (page - 1) * PAGE_SIZE) + data.rows.length;
      setScanned(data.scanned);
      setRows(data.rows);
      setTotal(data.total);
      setHasMore(data.hasMore);
      setWarnings(data.warnings);
      setCurrentPage(page);
      setError(null);
    } catch (err) {
      console.error('Error fetching match orders:', err);
      if (seq === requestSeqRef.current) {
        setRows([]);
        setWarnings([]);
        setError(err instanceof Error ? err.message : 'No se pudieron cargar las órdenes. Inténtalo de nuevo.');
      }
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  };

  const applyFilters = () => {
    if (!hasRequiredFilters(draft)) {
      setShowRequired(true);
      return;
    }
    setShowRequired(false);
    const filters = { ...draft, clients: [...draft.clients] };
    setApplied(filters);
    pageStartsRef.current = [0];
    rowOffsetsRef.current = [0];
    void loadPage(filters, 1);
  };

  const clearFilters = () => {
    requestSeqRef.current++;
    setDraft(EMPTY_MATCH_FILTERS);
    setApplied(null);
    pageStartsRef.current = [0];
    rowOffsetsRef.current = [0];
    setScanned(0);
    setRows([]);
    setTotal(0);
    setHasMore(false);
    setWarnings([]);
    setCurrentPage(1);
    setError(null);
    setShowRequired(false);
    setLoading(false);
  };

  const rowOffset = rowOffsetsRef.current[currentPage - 1] ?? (currentPage - 1) * PAGE_SIZE;
  // Sin total de SAP, la paginación se extiende una página mientras haya más.
  const totalPages =
    total !== null ? Math.max(1, Math.ceil(total / PAGE_SIZE)) : currentPage + (hasMore ? 1 : 0);
  const activeFilters =
    (draft.clients.length > 0 ? 1 : 0) +
    Object.entries(draft).filter(([k, v]) => k !== 'clients' && Boolean(v)).length;
  const pendingChanges = applied !== null && JSON.stringify(applied) !== JSON.stringify(draft);

  async function exportToExcel() {
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    addDataSheet(
      workbook,
      'Cruce OV-OC',
      [
        { header: 'Empresa Proveedor', key: 'client_company', width: 26 },
        { header: 'Empresa Cliente', key: 'supplier_company', width: 26 },
        { header: 'ID Orden de Venta', key: 'sales_order_id', width: 18 },
        { header: 'ID Orden de Compra', key: 'purchase_order_id', width: 18 },
        { header: 'Estado Orden de Venta', key: 'sales_order_status', width: 20 },
        { header: 'Estado Orden de Compra', key: 'purchase_order_status', width: 20 },
        { header: 'Fecha Creación Orden de Venta', key: 'sales_order_created_at', width: 22 },
        { header: 'Fecha Creación Orden de Compra', key: 'purchase_order_created_at', width: 22 },
        { header: 'Comentarios Orden de Compra', key: 'purchase_comments', width: 40 },
        { header: 'Comentarios Orden de Venta', key: 'sales_comments', width: 40 },
        { header: 'Total', key: 'total', width: 18 },
      ],
      rows.map((r) => ({
        client_company: r.client_company,
        supplier_company: r.supplier_company,
        sales_order_id: r.sales_orders.map((so) => so.DocNum).join(', ') || (r.sales_lookup_failed ? 'OV no disponible' : 'Sin OV'),
        purchase_order_id: r.purchase_order_id ?? 'OC externa',
        sales_order_status: r.sales_order_status ?? '',
        purchase_order_status: r.purchase_order_status ?? '',
        purchase_comments: r.purchase_comments ?? '',
        sales_comments: r.sales_comments ?? '',
        total: r.total ?? '',
        sales_order_created_at: formatDate(r.sales_order_created_at),
        purchase_order_created_at: formatDate(r.purchase_order_created_at),
      }))
    );
    const stamp = new Date().toISOString().slice(0, 10);
    await downloadWorkbook(workbook, `cruce-ordenes-venta-compra-${stamp}.xlsx`);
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

  const emptyTitle = applied ? 'No se encontraron órdenes' : 'Aún no hay consulta';
  const emptyMessage = applied
    ? 'Ninguna orden coincide con los filtros aplicados'
    : 'Selecciona la Empresa Cliente y al menos una Empresa Proveedor, y pulsa «Aplicar filtros»';
  const openDetail = (row: MatchOrderRow) => setSelected(row);

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={[
          { title: 'Procesos', href: '/process' },
          { title: 'Ventas', href: '/process/sales' },
          { title: 'Cruce Órdenes de Venta y Compra' },
        ]}
        title='Cruce Órdenes de Venta y Compra'
        subtitle='Relación entre las órdenes de venta de los clientes y las órdenes de compra a proveedores'
        actions={
          <Tooltip label='Exporta las órdenes de la página que estás viendo' withArrow>
            <Button
              variant='default'
              radius='xl'
              leftSection={<IconDownload size={16} />}
              disabled={rows.length === 0}
              onClick={() => void exportToExcel()}
            >
              Descargar Excel
            </Button>
          </Tooltip>
        }
      />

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
            <Alert
              variant='light'
              color='blue'
              radius='md'
              icon={<IconInfoCircle size={18} />}
              mb='md'
            >
              Para consultar debes seleccionar la <b>Empresa Cliente</b> y al menos una{' '}
              <b>Empresa Proveedor</b>. En Empresa Proveedor puedes elegir <b>varias empresas</b>. Si el cliente es
              externo (ASISFARMA, FRESENIUS) se listan las órdenes de venta que le hicieron los proveedores.
            </Alert>
            <Grid>
              <Grid.Col span={{ base: 12, sm: 6, md: 6 }}>
                <Select
                  label='Empresa Cliente'
                  description='Selección única'
                  placeholder='Selecciona una empresa'
                  withAsterisk
                  clearable
                  searchable
                  data={clientCompanyOptions}
                  value={draft.supplier || null}
                  onChange={(v) => set('supplier', v || '')}
                  leftSection={<IconBuildingStore size={16} />}
                  nothingFoundMessage='Sin coincidencias'
                  error={showRequired && !draft.supplier ? 'Selecciona la empresa cliente' : undefined}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 6 }}>
                <MultiSelect
                  label='Empresa Proveedor'
                  description='Selección múltiple: puedes elegir varias'
                  placeholder={draft.clients.length ? undefined : 'Selecciona una o más empresas'}
                  withAsterisk
                  clearable
                  searchable
                  hidePickedOptions
                  data={companyOptions}
                  value={draft.clients}
                  onChange={(v) => set('clients', v)}
                  leftSection={<IconBuilding size={16} />}
                  nothingFoundMessage='Sin coincidencias'
                  error={showRequired && draft.clients.length === 0 ? 'Selecciona al menos una empresa proveedor' : undefined}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                <TextInput
                  label='ID Orden de Venta'
                  description='Busca la OC que la originó'
                  placeholder='Ej. 57'
                  inputMode='numeric'
                  value={draft.salesOrderId}
                  onChange={(e) => set('salesOrderId', e.currentTarget.value.replace(/\D/g, ''))}
                  leftSection={<IconHash size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                <TextInput
                  label='ID Orden de Compra'
                  description='DocNum en el SAP del proveedor'
                  placeholder='Ej. 11766'
                  inputMode='numeric'
                  value={draft.purchaseOrderId}
                  onChange={(e) => set('purchaseOrderId', e.currentTarget.value.replace(/\D/g, ''))}
                  leftSection={<IconHash size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                <Select
                  label='Estado Orden de Venta'
                  description='Revisa más OC hasta completar 50 resultados'
                  placeholder='Todos los estados'
                  clearable
                  data={STATUS_OPTIONS}
                  value={draft.salesStatus || null}
                  onChange={(v) => set('salesStatus', v || '')}
                  leftSection={<IconFlag size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                <Select
                  label='Estado Orden de Compra'
                  description='Estado de la OC en SAP'
                  placeholder='Todos los estados'
                  clearable
                  data={STATUS_OPTIONS}
                  value={draft.purchaseStatus || null}
                  onChange={(v) => set('purchaseStatus', v || '')}
                  leftSection={<IconFlag size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                <TextInput
                  label='Fecha desde'
                  description='Fecha de la orden de compra'
                  type='date'
                  value={draft.date_from}
                  onChange={(e) => set('date_from', e.currentTarget.value)}
                  leftSection={<IconCalendarEvent size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                <TextInput
                  label='Fecha hasta'
                  description='Fecha de la orden de compra'
                  type='date'
                  value={draft.date_to}
                  onChange={(e) => set('date_to', e.currentTarget.value)}
                  leftSection={<IconCalendarEvent size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                <Select
                  label='O.V creada'
                  description='Revisa más OC hasta completar 50 resultados'
                  placeholder='Todas'
                  clearable
                  data={HAS_SALES_ORDER_OPTIONS}
                  value={draft.hasSalesOrder || null}
                  onChange={(v) => set('hasSalesOrder', v || '')}
                  leftSection={<IconFileCheck size={16} />}
                />
              </Grid.Col>
            </Grid>

            <Group justify='space-between' mt='md' wrap='wrap' gap='sm'>
              <Group gap={6}>
                <Text size='sm' c='dimmed'>
                  Los filtros se aplican al pulsar «Aplicar filtros».
                </Text>
                {pendingChanges ? (
                  <Badge variant='light' color='orange' radius='xl'>
                    Cambios sin aplicar
                  </Badge>
                ) : null}
              </Group>
              <Group gap='sm'>
                <Button variant='outline' onClick={clearFilters} leftSection={<IconX size={16} />}>
                  Limpiar filtros
                </Button>
                <Button onClick={applyFilters} loading={loading} leftSection={<IconSearch size={16} />}>
                  Aplicar filtros
                </Button>
              </Group>
            </Group>
          </Box>
        </Collapse>
      </FilterPanel>

      {companiesError && (
        <Alert icon={<IconAlertCircle size={20} />} title='Empresas' color='red' radius='lg' mt='md'>
          {companiesError}
        </Alert>
      )}

      {error && (
        <Alert icon={<IconAlertCircle size={20} />} title='Error' color='red' radius='lg' mt='md'>
          {error}
        </Alert>
      )}

      {warnings.length > 0 && (
        <Alert icon={<IconAlertCircle size={20} />} title='Avisos de la consulta' color='yellow' radius='lg' mt='md'>
          <Stack gap={4}>
            {warnings.map((w) => (
              <Text key={w} size='sm'>
                {w}
              </Text>
            ))}
          </Stack>
        </Alert>
      )}

      <Card shadow='sm' radius='md' withBorder className='overflow-hidden' mt='lg' pos='relative'>
        <LoadingOverlay visible={loading} />

        <Group justify='space-between' align='center' mb='md' wrap='wrap'>
          <Title order={3} className='flex items-center gap-2'>
            <IconListDetails size={20} />
            Listado de Órdenes
          </Title>
          {applied ? (
            <Text size='sm' c='dimmed'>
              {rows.length === 0
                ? hasMore
                  ? `Sin coincidencias en las ${scanned} OC revisadas: pasa a la página siguiente para seguir buscando`
                  : '0 resultados'
                : `${rowOffset + 1}–${rowOffset + rows.length}${total !== null ? ` de ${total}` : hasMore ? ' (hay más)' : ''} órdenes de compra${scanned > rows.length ? ` · ${scanned} OC revisadas en SAP` : ''}`}
            </Text>
          ) : null}
        </Group>

        <Stack gap='xs' hiddenFrom='md'>
          {rows.length === 0 ? (
            <Text size='sm' c='dimmed' ta='center' py='xl'>
              {emptyMessage}
            </Text>
          ) : (
            rows.map((r) => (
              <Paper
                key={r.id}
                withBorder
                radius='md'
                p='sm'
                role='button'
                tabIndex={0}
                onClick={() => openDetail(r)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') openDetail(r);
                }}
                style={{ cursor: 'pointer' }}
              >
                <Group justify='space-between' wrap='wrap' gap='xs' mb={6}>
                  <Group gap={6} wrap='nowrap'>
                    <PurchaseOrderRef row={r} compact />
                    <Text size='sm' fw={700}>
                      ·
                    </Text>
                    <SalesOrderRef row={r} compact />
                  </Group>
                  <Text size='sm' fw={700}>
                    {formatMoney(r.total, r.currency)}
                  </Text>
                </Group>
                <Stack gap={4} mb={6}>
                  <CompanyLine name={r.client_company} />
                  <CompanyLine name={r.supplier_company} />
                </Stack>
                <Grid gutter={6}>
                  <Grid.Col span={6}>
                    <Text size='xs' c='dimmed'>Compra · {formatDate(r.purchase_order_created_at)}</Text>
                    <OrderStatusBadge status={r.purchase_order_status} />
                  </Grid.Col>
                  <Grid.Col span={6}>
                    <Text size='xs' c='dimmed'>Venta · {formatDate(r.sales_order_created_at)}</Text>
                    <OrderStatusBadge status={r.sales_order_status} />
                  </Grid.Col>
                </Grid>
                {r.sales_comments ? (
                  <Text size='xs' c='dimmed' mt={6} lineClamp={3}>
                    {r.sales_comments}
                  </Text>
                ) : null}
              </Paper>
            ))
          )}
        </Stack>

        <Box visibleFrom='md' className='overflow-x-auto'>
          <Table striped highlightOnHover style={{ tableLayout: 'fixed', minWidth: colWidths.total }}>
            <Table.Thead>
              <Table.Tr>
                <ResizableTh col='empresas' width={colWidths.widths.empresas} onResize={colWidths.setWidth}>Empresas</ResizableTh>
                <ResizableTh col='ordenes' width={colWidths.widths.ordenes} onResize={colWidths.setWidth}>Órdenes</ResizableTh>
                <ResizableTh col='estados' width={colWidths.widths.estados} onResize={colWidths.setWidth}>Estados</ResizableTh>
                <ResizableTh col='fechas' width={colWidths.widths.fechas} onResize={colWidths.setWidth}>Fechas de creación</ResizableTh>
                <ResizableTh col='comentarios' width={colWidths.widths.comentarios} onResize={colWidths.setWidth}>Comentarios</ResizableTh>
                <ResizableTh col='total' width={colWidths.widths.total} onResize={colWidths.setWidth} style={{ textAlign: 'right' }}>Total</ResizableTh>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.length === 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={6} className='text-center py-12 text-gray-500'>
                    <div className='flex flex-col items-center gap-3'>
                      {applied ? (
                        <IconListDetails size={48} className='text-gray-300' />
                      ) : (
                        <IconFilter size={48} className='text-gray-300' />
                      )}
                      <Text size='lg' fw={500}>
                        {emptyTitle}
                      </Text>
                      <Text size='sm' c='gray.5'>
                        {emptyMessage}
                      </Text>
                    </div>
                  </Table.Td>
                </Table.Tr>
              ) : (
                rows.map((r) => (
                  <Table.Tr key={r.id} className='cursor-pointer transition-colors' onClick={() => openDetail(r)}>
                    <Table.Td style={{ verticalAlign: 'top' }}>
                      <PairCell
                        topLabel='Proveedor'
                        bottomLabel='Cliente'
                        top={<CompanyLine name={r.client_company} />}
                        bottom={<CompanyLine name={r.supplier_company} />}
                      />
                    </Table.Td>
                    <Table.Td style={{ verticalAlign: 'top' }}>
                      <PairCell
                        topLabel='Compra'
                        bottomLabel='Venta'
                        top={<PurchaseOrderRef row={r} />}
                        bottom={<SalesOrderRef row={r} />}
                      />
                    </Table.Td>
                    <Table.Td style={{ verticalAlign: 'top' }}>
                      <PairCell
                        topLabel='Compra'
                        bottomLabel='Venta'
                        top={<OrderStatusBadge status={r.purchase_order_status} />}
                        bottom={<OrderStatusBadge status={r.sales_order_status} />}
                      />
                    </Table.Td>
                    <Table.Td style={{ verticalAlign: 'top' }}>
                      <PairCell
                        topLabel='Compra'
                        bottomLabel='Venta'
                        top={<Text size='sm'>{formatDate(r.purchase_order_created_at)}</Text>}
                        bottom={<Text size='sm'>{formatDate(r.sales_order_created_at)}</Text>}
                      />
                    </Table.Td>
                    <Table.Td style={{ verticalAlign: 'top' }}>
                      {r.sales_comments ? (
                        <Tooltip label={r.sales_comments} multiline w={320} withArrow openDelay={400}>
                          <Text size='sm' lineClamp={3} style={{ overflowWrap: 'anywhere' }}>
                            {r.sales_comments}
                          </Text>
                        </Tooltip>
                      ) : (
                        <Text size='sm' c='dimmed'>
                          Sin comentarios
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td style={{ verticalAlign: 'top', textAlign: 'right' }}>
                      <Text size='sm' fw={700} style={{ whiteSpace: 'nowrap' }}>
                        {formatMoney(r.total, r.currency)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))
              )}
            </Table.Tbody>
          </Table>
        </Box>

        {applied && totalPages > 1 && (
          <Group justify='center' mt='md'>
            <Pagination
              total={totalPages}
              value={currentPage}
              onChange={(page) => void loadPage(applied, page)}
              disabled={loading}
            />
          </Group>
        )}
      </Card>

      <MatchOrderDetailModal opened={selected !== null} onClose={() => setSelected(null)} order={selected} />
    </RequestsPage>
  );
}

export default function MatchPurchaseSalesOrdersPage() {
  return (
    <Suspense fallback={<div>Cargando...</div>}>
      <MatchSalesPurchaseOrdersPage />
    </Suspense>
  );
}
