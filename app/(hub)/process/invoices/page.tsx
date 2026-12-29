'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import {
  ActionIcon,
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
  Paper,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import {
  IconAlertCircle,
  IconBuilding,
  IconCalendarEvent,
  IconCheck,
  IconClockHour4,
  IconDownload,
  IconExternalLink,
  IconFileInvoice,
  IconFilePlus,
  IconFilter,
  IconFlag,
  IconHash,
  IconListDetails,
  IconPaperclip,
  IconRefresh,
  IconSend,
  IconSitemap,
  IconX,
} from '@tabler/icons-react';
import {
  FilterPanel,
  RequestsHeader,
  RequestsPage,
  StatFilterTile,
} from '../../../../components/request-general/list/RequestListUi';
import listStyles from '../../../../components/request-general/list/requestList.module.css';
import CompanyLogo from '../../../../components/ui/CompanyLogo';
import InvoiceDetailModal, { type InvoiceDetailTarget } from './InvoiceDetailModal';
import OrdersForInvoiceModal from './OrdersForInvoiceModal';
import InvoiceWithoutOrderModal from './InvoiceWithoutOrderModal';
import PersonLine from '../../../../components/ui/PersonLine';
import IosSearchField from '../../../../components/ui/IosSearchField';
import { ResizableTh, useColumnWidths } from '../../../../components/ui/ResizableTh';
import { useUiPreference } from '../../../../components/ui/useUiPreference';
import { PREF_COMPANY_COLORS } from '../../../../lib/ui/preferences';
import { companyRowStyle } from '../../../../lib/ui/companyColors';
import { downloadWorkbook } from '../../../../lib/dashboard/excel/excelHelpers';

const FILTER_DEBOUNCE_MS = 400;

interface SupplierInvoice {
  companyId: number;
  companyName: string;
  DocEntry: number;
  DocNum?: number | null;
  DocCurrency?: string | null;
  VatSum?: number | null;
  DocTotal?: number | null;
  DocTotalSys?: number | null;
  CardCode?: string | null;
  CardName?: string | null;
  U_SEND_UserName?: string | null;
  createdByName?: string | null;
  DocDate?: string | null;
  CreationDate?: string | null;
  Comments?: string | null;
  U_SEND_Dep?: string | number | null;
  U_SL_Dep?: string | null;
  departmentKey?: string | null;
  departmentName?: string | null;
  U_SEND_State?: string | null;
  U_SEND_InterComments?: string | null;
  U_link_factura?: string | null; // english-check-ignore: SAP field name
  U_consecutivo_drive?: string | null; // english-check-ignore: SAP field name
  U_Motivo_Can_Solicitud?: string | null; // english-check-ignore: SAP field name
  U_SEND_Transability?: string | null;
  NumAtCard?: string | null;
}

interface CompanyOption {
  idCompany: number;
  companyName: string;
}

type InvoiceState = 'none' | 'B' | 'LA' | 'A' | 'NAD';
type StateFilter = 'all' | InvoiceState;
type StateCounts = Partial<Record<StateFilter, number | null>>;
type TileTone = 'info' | 'warning' | 'ok' | 'critical' | 'idle' | 'violet';

const INVOICE_STATES: Array<{
  key: InvoiceState;
  label: string;
  tileLabel: string;
  color: string;
  tone: TileTone;
  icon: ReactNode;
}> = [
  { key: 'none', label: 'Por adjuntar factura', tileLabel: 'Por adjuntar factura', color: 'gray', tone: 'idle', icon: <IconPaperclip size={20} /> },
  { key: 'B', label: 'Por enviar a aprobar', tileLabel: 'Por enviar a aprobar', color: 'violet', tone: 'violet', icon: <IconSend size={20} /> },
  { key: 'LA', label: 'Pendiente de autorización', tileLabel: 'Pendientes de autorización', color: 'yellow', tone: 'warning', icon: <IconClockHour4 size={20} /> },
  { key: 'A', label: 'Autorizada', tileLabel: 'Autorizadas', color: 'green', tone: 'ok', icon: <IconCheck size={20} /> },
  { key: 'NAD', label: 'No autorizada', tileLabel: 'No autorizadas', color: 'red', tone: 'critical', icon: <IconX size={20} /> },
];

const STATE_SELECT_OPTIONS = INVOICE_STATES.map((s) => ({ value: s.key, label: s.label }));

function invoiceStateKey(invoice: SupplierInvoice): string {
  const raw = String(invoice.U_SEND_State ?? '').trim();
  return raw === '' || raw.toLowerCase() === 'null' ? 'none' : raw;
}

function invoiceStateLabel(invoice: SupplierInvoice): string {
  const key = invoiceStateKey(invoice);
  return INVOICE_STATES.find((s) => s.key === key)?.label ?? key;
}

function invoiceStateColor(invoice: SupplierInvoice): string {
  const key = invoiceStateKey(invoice);
  return INVOICE_STATES.find((s) => s.key === key)?.color ?? 'gray';
}

interface InvoiceFilters {
  order: string;
  document: string;
  state: StateFilter;
  department: string;
  dateFrom: string;
  dateTo: string;
}

const EMPTY_FILTERS: InvoiceFilters = {
  order: '',
  document: '',
  state: 'all',
  department: '',
  dateFrom: '',
  dateTo: '',
};

function activeFilterCount(f: InvoiceFilters): number {
  return [f.order, f.document, f.state !== 'all' ? f.state : '', f.department, f.dateFrom, f.dateTo].filter(Boolean)
    .length;
}

function apiFilters(f: InvoiceFilters, search: string) {
  return {
    order: f.order.trim() || undefined,
    document: f.document || undefined,
    state: f.state === 'all' ? undefined : f.state,
    department: f.department.trim() || undefined,
    dateFrom: f.dateFrom || undefined,
    dateTo: f.dateTo || undefined,
    search: search || undefined,
  };
}

function formatDate(raw: unknown): string {
  if (raw == null || raw === '') return '-';
  const value = String(raw);
  return value.length >= 10 && value[4] === '-' ? value.slice(0, 10) : value;
}

function formatAmount(raw: unknown): string {
  if (raw == null || raw === '') return '-';
  const n = Number(raw);
  return Number.isNaN(n) ? String(raw) : n.toLocaleString('es-CO', { maximumFractionDigits: 2 });
}

interface DepartmentOption {
  group: string;
  items: { value: string; label: string }[];
}

function departmentLabel(invoice: SupplierInvoice): string {
  return invoice.departmentName || 'Sin departamento';
}

function InvoiceListFilters({
  filters,
  onChange,
  onClear,
  counts,
  departments,
}: {
  filters: InvoiceFilters;
  onChange: (next: InvoiceFilters) => void;
  onClear: () => void;
  counts: StateCounts;
  departments: DepartmentOption[];
}) {
  const [expanded, setExpanded] = useState(false);
  const set = <K extends keyof InvoiceFilters>(key: K, value: InvoiceFilters[K]) =>
    onChange({ ...filters, [key]: value });
  const pickState = (state: StateFilter) =>
    set('state', filters.state === state && state !== 'all' ? 'all' : state);
  const active = activeFilterCount(filters);

  const tiles: Array<{ key: StateFilter; label: string; icon: ReactNode; tone: TileTone }> = [
    { key: 'all', label: 'Total', icon: <IconListDetails size={20} />, tone: 'info' },
    ...INVOICE_STATES.map((s) => ({ key: s.key, label: s.tileLabel, icon: s.icon, tone: s.tone })),
  ];

  return (
    <>
      <div className={listStyles.statGrid}>
        {tiles.map((tile) => {
          const count = counts[tile.key];
          return (
            <StatFilterTile
              key={tile.key}
              icon={tile.icon}
              label={tile.label}
              value={count == null ? '—' : count.toLocaleString('es-CO')}
              tone={tile.tone}
              active={filters.state === tile.key}
              onClick={() => pickState(tile.key)}
              ariaLabel={tile.key === 'all' ? 'Mostrar todas' : `Mostrar ${tile.label.toLowerCase()}`}
            />
          );
        })}
      </div>

      <FilterPanel expanded={expanded} onToggle={() => setExpanded((v) => !v)} icon={<IconFilter size={18} />}>
        {active > 0 && !expanded ? (
          <Text size='sm' c='dimmed' mt={6}>
            {active} filtro{active === 1 ? '' : 's'} activo{active === 1 ? '' : 's'}
          </Text>
        ) : null}
        <Collapse in={expanded}>
          <Box mt='md'>
            <Grid>
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <TextInput
                  label='Orden'
                  placeholder='Ej. 29429'
                  value={filters.order}
                  onChange={(e) => set('order', e.currentTarget.value)}
                  leftSection={<IconHash size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <TextInput
                  label='Documento'
                  placeholder='Ej. 68066'
                  inputMode='numeric'
                  value={filters.document}
                  onChange={(e) => set('document', e.currentTarget.value.replace(/\D/g, ''))}
                  leftSection={<IconFileInvoice size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <Select
                  label='Estado'
                  placeholder='Todos los estados'
                  clearable
                  data={STATE_SELECT_OPTIONS}
                  value={filters.state === 'all' ? null : filters.state}
                  onChange={(value) => set('state', (value as StateFilter | null) ?? 'all')}
                  leftSection={<IconFlag size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <Select
                  label='Departamento'
                  placeholder={departments.length ? 'Todos los departamentos' : 'Sin departamentos'}
                  clearable
                  searchable
                  disabled={departments.length === 0}
                  data={departments}
                  value={filters.department || null}
                  onChange={(value) => set('department', value || '')}
                  leftSection={<IconSitemap size={16} />}
                  nothingFoundMessage='Sin coincidencias'
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <TextInput
                  label='Fecha desde'
                  type='date'
                  value={filters.dateFrom}
                  onChange={(e) => set('dateFrom', e.currentTarget.value)}
                  leftSection={<IconCalendarEvent size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <TextInput
                  label='Fecha hasta'
                  type='date'
                  value={filters.dateTo}
                  onChange={(e) => set('dateTo', e.currentTarget.value)}
                  leftSection={<IconCalendarEvent size={16} />}
                />
              </Grid.Col>
            </Grid>

            <Group justify='space-between' mt='md' wrap='wrap' gap='sm'>
              <Group gap={6}>
                <Text size='sm' c='dimmed'>
                  Se aplican al instante sobre todas las facturas de la empresa.
                </Text>
                {active > 0 ? (
                  <Badge variant='light' radius='xl'>
                    {active} activo{active === 1 ? '' : 's'}
                  </Badge>
                ) : null}
              </Group>
              <Button variant='outline' onClick={onClear} leftSection={<IconX size={16} />}>
                Limpiar filtros
              </Button>
            </Group>
          </Box>
        </Collapse>
      </FilterPanel>
    </>
  );
}

function InvoiceLink({ url }: { url?: string | null }) {
  if (!url) return null;
  return (
    <Tooltip label='Ver factura' withArrow>
      <ActionIcon
        component='a'
        href={url}
        target='_blank'
        rel='noopener noreferrer'
        variant='subtle'
        aria-label='Ver factura'
        onClick={(e) => e.stopPropagation()}
      >
        <IconExternalLink size={16} />
      </ActionIcon>
    </Tooltip>
  );
}

interface ListResponse {
  companyId: number | null;
  companies: CompanyOption[];
  rows: SupplierInvoice[];
  hasMore: boolean;
  counts?: StateCounts;
  departments?: DepartmentOption[];
  truncated?: boolean;
  error?: string;
}

/** Failed list call; keeps the body so the board still gets the company list. */
class ListError extends Error {
  constructor(
    message: string,
    readonly data: Partial<ListResponse>
  ) {
    super(message);
  }
}

function InvoicesBoard() {
  const { data: session, status } = useSession();
  const router = useRouter();

  const [invoices, setInvoices] = useState<SupplierInvoice[]>([]);
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [companyId, setCompanyId] = useState<number | null>(null);
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(null);
  const [counts, setCounts] = useState<StateCounts>({});
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);

  const [filters, setFilters] = useState<InvoiceFilters>(EMPTY_FILTERS);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedFilters] = useDebouncedValue(filters, FILTER_DEBOUNCE_MS);
  const [search] = useDebouncedValue(searchInput.trim(), FILTER_DEBOUNCE_MS);
  const [exporting, setExporting] = useState(false);
  const [detailTarget, setDetailTarget] = useState<InvoiceDetailTarget | null>(null);
  const openDetail = (inv: SupplierInvoice) => setDetailTarget({ companyId: inv.companyId, docEntry: inv.DocEntry });
  const [ordersOpened, setOrdersOpened] = useState(false);
  const [withoutOrderOpened, setWithoutOrderOpened] = useState(false);
  const creatingRef = useRef<'orders' | 'withoutOrder' | null>(null);
  useEffect(() => {
    creatingRef.current = ordersOpened ? 'orders' : withoutOrderOpened ? 'withoutOrder' : null;
  }, [ordersOpened, withoutOrderOpened]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.shiftKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'f') {
        event.preventDefault();
        if (creatingRef.current !== 'withoutOrder') setOrdersOpened(true);
      } else if (key === 'm') {
        event.preventDefault();
        if (creatingRef.current !== 'orders') setWithoutOrderOpened(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const [companyColors] = useUiPreference<boolean>(PREF_COMPANY_COLORS, false);
  const colWidths = useColumnWidths('invoices', {
    document: 130,
    supplier: 270,
    state: 180,
    date: 110,
    requester: 240,
    total: 150,
    link: 50,
  });

  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/login');
  }, [status, router]);

  const callList = async (body: Record<string, unknown>): Promise<ListResponse> => {
    const res = await fetch('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as ListResponse;
    if (!res.ok) throw new ListError(data.error || `HTTP ${res.status}`, data);
    return data;
  };

  const loadFirstPage = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const data = await callList({
        companyId: selectedCompanyId ?? undefined,
        filters: apiFilters(debouncedFilters, search),
        page: 0,
        withCounts: true,
      });
      if (seq !== requestSeqRef.current) return;
      setInvoices(Array.isArray(data.rows) ? data.rows : []);
      setCompanies(Array.isArray(data.companies) ? data.companies : []);
      setCompanyId(data.companyId ?? null);
      setCounts(data.counts ?? {});
      setDepartments(Array.isArray(data.departments) ? data.departments : []);
      setHasMore(Boolean(data.hasMore));
      setPage(0);
      setError(null);
    } catch (err) {
      console.error('Error fetching supplier invoices:', err);
      if (seq === requestSeqRef.current) {
        setInvoices([]);
        setHasMore(false);
        setCounts({});
        const data = err instanceof ListError ? err.data : undefined;
        if (data && Array.isArray(data.companies) && data.companies.length > 0) {
          setCompanies(data.companies);
          if (data.companyId != null) setCompanyId(data.companyId);
        }
        const failedName = data?.companies?.find((c) => c.idCompany === data.companyId)?.companyName;
        setError(
          failedName
            ? `No se pudieron cargar las facturas de ${failedName}. Elige otra empresa o inténtalo de nuevo.`
            : 'No se pudieron cargar las facturas. Inténtalo de nuevo.'
        );
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
        setLoadedOnce(true);
      }
    }
  }, [selectedCompanyId, debouncedFilters, search]);

  useEffect(() => {
    if (status !== 'authenticated') return;
    void loadFirstPage();
  }, [status, loadFirstPage]);

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    try {
      const next = page + 1;
      const data = await callList({
        companyId: companyId ?? undefined,
        filters: apiFilters(debouncedFilters, search),
        page: next,
      });
      if (seq !== requestSeqRef.current) return;
      const rows = Array.isArray(data.rows) ? data.rows : [];
      setInvoices((prev) => [...prev, ...rows]);
      setHasMore(Boolean(data.hasMore));
      setPage(next);
    } catch (err) {
      console.error('Error fetching more supplier invoices:', err);
      setError('No se pudieron cargar más facturas. Inténtalo de nuevo.');
    } finally {
      setLoadingMore(false);
    }
  };

  const companyOptions = useMemo(
    () => companies.map((c) => ({ value: String(c.idCompany), label: c.companyName })),
    [companies]
  );
  const companyName = companies.find((c) => c.idCompany === companyId)?.companyName ?? '';

  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setSearchInput('');
  };

  const exportToExcel = async () => {
    if (exporting || companyId == null) return;
    setExporting(true);
    try {
      const data = await callList({
        companyId,
        filters: apiFilters(debouncedFilters, search),
        export: true,
      });
      const rows = Array.isArray(data.rows) ? data.rows : [];
      const { default: ExcelJS } = await import('exceljs');
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Reporte de Facturas');
      sheet.columns = [
        { header: 'Empresa', key: 'company', width: 22 },
        { header: 'Documento', key: 'document', width: 12 },
        { header: 'Factura', key: 'invoice', width: 18 },
        { header: 'Fecha de creación', key: 'created', width: 16 },
        { header: 'Código de proveedor', key: 'cardCode', width: 18 },
        { header: 'Proveedor', key: 'cardName', width: 36 },
        { header: 'Estado', key: 'state', width: 26 },
        { header: 'Departamento', key: 'department', width: 28 },
        { header: 'Moneda del documento', key: 'currency', width: 12 },
        { header: 'IVA', key: 'vat', width: 16 },
        { header: 'Total COP', key: 'total', width: 18 },
        { header: 'Total USD', key: 'totalSys', width: 18 },
        { header: 'Comentarios', key: 'comments', width: 40 },
        { header: 'Comentarios internos', key: 'internalComments', width: 40 },
        { header: 'Comentarios de aprobación', key: 'approvalComments', width: 40 },
        { header: 'Motivo de cancelación', key: 'cancelReason', width: 30 },
        { header: 'Link factura', key: 'link', width: 40 },
        { header: 'Consecutivo', key: 'consecutive', width: 30 },
        { header: 'Asignada a', key: 'assignee', width: 26 },
        { header: 'Creada por', key: 'creator', width: 26 },
      ];
      for (const inv of rows) {
        sheet.addRow({
          company: inv.companyName,
          document: inv.DocEntry,
          invoice: inv.NumAtCard ?? '',
          created: formatDate(inv.CreationDate ?? inv.DocDate),
          cardCode: inv.CardCode ?? '',
          cardName: inv.CardName ?? '',
          state: invoiceStateLabel(inv),
          department: departmentLabel(inv),
          currency: inv.DocCurrency ?? '',
          vat: Number(inv.VatSum) || 0,
          total: Number(inv.DocTotal) || 0,
          totalSys: Number(inv.DocTotalSys) || 0,
          comments: inv.Comments ?? '',
          internalComments: inv.U_SEND_InterComments ?? '',
          approvalComments: inv.U_SEND_Transability ?? '',
          cancelReason: inv.U_Motivo_Can_Solicitud ?? '',
          link: inv.U_link_factura ?? '', // english-check-ignore: SAP field name
          consecutive: inv.U_consecutivo_drive ?? '', // english-check-ignore: SAP field name
          assignee: inv.U_SEND_UserName ?? '',
          creator: inv.createdByName ?? '',
        });
      }
      sheet.getRow(1).font = { bold: true };
      for (const key of ['vat', 'total', 'totalSys']) sheet.getColumn(key).numFmt = '#,##0.00';
      await downloadWorkbook(workbook, 'Reporte de Facturas.xlsx');
      if (data.truncated) {
        setError('El Excel incluye solo las primeras 2000 facturas. Usa los filtros para acotar el reporte.');
      }
    } catch (err) {
      console.error('Error exporting supplier invoices:', err);
      setError('No se pudo generar el Excel. Inténtalo de nuevo.');
    } finally {
      setExporting(false);
    }
  };

  if (status === 'loading' || (loading && !loadedOnce)) {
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

  const emptyMessage = search
    ? `Ninguna factura coincide con “${search}”`
    : activeFilterCount(debouncedFilters) > 0
      ? 'Ninguna factura coincide con los filtros'
      : 'Todo en orden por aquí.';

  const shownTotal = filters.state === 'all' ? counts.all : counts[filters.state];

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={[{ title: 'Procesos', href: '/process' }, { title: 'Proceso financiero' }, { title: 'Facturas' }]}
        title='Facturas de Proveedores'
        subtitle='Tablero para ver las asignaciones de facturas de proveedor'
        actions={
          <Group gap='xs' wrap='wrap'>
            {companyOptions.length > 1 ? (
              <Select
                aria-label='Empresa'
                data={companyOptions}
                value={companyId != null ? String(companyId) : null}
                onChange={(value) => {
                  if (!value) return;
                  setCompanyId(Number(value));
                  setSelectedCompanyId(Number(value));
                  setFilters((prev) => (prev.department.startsWith('sapsend:') ? { ...prev, department: '' } : prev));
                }}
                allowDeselect={false}
                searchable
                radius='xl'
                w={220}
                leftSection={<IconBuilding size={16} />}
                nothingFoundMessage='Sin coincidencias'
              />
            ) : null}
            <Tooltip label='Asignar una factura a una orden de compra (Ctrl + F)' withArrow>
              <Button
                variant='light'
                radius='xl'
                leftSection={<IconFilePlus size={16} />}
                disabled={companyId == null}
                onClick={() => setOrdersOpened(true)}
              >
                Factura
              </Button>
            </Tooltip>
            <Tooltip label='Crear una factura sin orden de compra (Ctrl + M)' withArrow>
              <Button
                variant='light'
                radius='xl'
                leftSection={<IconFileInvoice size={16} />}
                disabled={companyId == null}
                onClick={() => setWithoutOrderOpened(true)}
              >
                Factura sin orden
              </Button>
            </Tooltip>
            <Tooltip label='Exporta hasta 2000 facturas de la empresa con los filtros actuales' withArrow>
              <Button
                variant='default'
                radius='xl'
                leftSection={<IconDownload size={16} />}
                loading={exporting}
                disabled={invoices.length === 0}
                onClick={() => void exportToExcel()}
              >
                Descargar Excel
              </Button>
            </Tooltip>
          </Group>
        }
      />

      <InvoiceListFilters
        filters={filters}
        onChange={setFilters}
        onClear={clearFilters}
        counts={counts}
        departments={departments}
      />

      <InvoiceDetailModal target={detailTarget} onClose={() => setDetailTarget(null)} onChanged={() => void loadFirstPage()} />
      <OrdersForInvoiceModal
        opened={ordersOpened && companyId != null}
        companyId={companyId}
        onClose={() => setOrdersOpened(false)}
        onCreated={() => {
          setOrdersOpened(false);
          void loadFirstPage();
        }}
      />
      <InvoiceWithoutOrderModal
        opened={withoutOrderOpened && companyId != null}
        companyId={companyId}
        onClose={() => setWithoutOrderOpened(false)}
        onCreated={() => {
          setWithoutOrderOpened(false);
          void loadFirstPage();
        }}
      />

      {error && (
        <Alert
          icon={<IconAlertCircle size={20} />}
          title='Error'
          color='red'
          radius='lg'
          mt='md'
          withCloseButton
          onClose={() => setError(null)}
        >
          {error}
        </Alert>
      )}

      {!loading && companies.length === 0 && !error && (
        <Alert icon={<IconAlertCircle size={20} />} title='Sin acceso' color='blue' radius='lg' mt='md'>
          No tienes empresas habilitadas para Facturas de Proveedores. Pide el acceso al administrador.
        </Alert>
      )}

      <Card shadow='sm' radius='md' withBorder className='overflow-hidden' mt='md'>
        <LoadingOverlay visible={loading} />

        <Group justify='space-between' align='center' mb='xs' wrap='wrap'>
          <Group gap='sm'>
            <Title order={3} className='flex items-center gap-2'>
              <IconFileInvoice size={20} />
              Lista de facturas
            </Title>
            {companyName ? <CompanyLogo name={companyName} height={24} /> : null}
          </Group>
          <Tooltip label='Actualizar' withArrow>
            <ActionIcon variant='subtle' aria-label='Actualizar' onClick={() => void loadFirstPage()} loading={loading}>
              <IconRefresh size={18} />
            </ActionIcon>
          </Tooltip>
        </Group>

        <Box mb='md'>
          <IosSearchField
            value={searchInput}
            onChange={setSearchInput}
            placeholder='Buscar proveedor, código de proveedor o número de factura'
            ariaLabel='Buscar facturas'
            meta={
              shownTotal != null
                ? `Mostrando ${invoices.length.toLocaleString('es-CO')} de ${shownTotal.toLocaleString('es-CO')}`
                : `Mostrando ${invoices.length.toLocaleString('es-CO')}`
            }
          />
        </Box>

        <Stack gap='xs' hiddenFrom='md'>
          {invoices.length === 0 ? (
            <Text size='sm' c='dimmed' ta='center' py='xl'>
              {emptyMessage}
            </Text>
          ) : (
            invoices.map((inv) => (
              <Paper
                key={`${inv.companyId}-${inv.DocEntry}`}
                withBorder
                radius='md'
                p='sm'
                role='button'
                tabIndex={0}
                onClick={() => openDetail(inv)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') openDetail(inv);
                }}
                style={{ cursor: 'pointer', ...companyRowStyle(inv.companyName, companyColors) }}
              >
                <Group justify='space-between' wrap='wrap' gap='xs' mb={4}>
                  <Text size='sm' fw={700}>
                    #{inv.DocEntry}
                    {inv.NumAtCard ? ` · ${inv.NumAtCard}` : ''}
                  </Text>
                  <Badge color={invoiceStateColor(inv)} variant='light'>
                    {invoiceStateLabel(inv)}
                  </Badge>
                </Group>
                <Text size='sm' fw={600} lineClamp={2} style={{ overflowWrap: 'anywhere' }}>
                  {inv.CardName}
                </Text>
                <Text size='xs' c='dimmed' mt={6} style={{ overflowWrap: 'anywhere' }}>
                  {formatDate(inv.CreationDate ?? inv.DocDate)}
                </Text>
                <Group justify='space-between' mt={6} wrap='nowrap' align='flex-start'>
                  <div style={{ minWidth: 0 }}>
                    <PersonLine name={inv.U_SEND_UserName} role='assignee' />
                    <Text size='xs' c='dimmed' truncate pl={104}>
                      {departmentLabel(inv)}
                    </Text>
                  </div>
                  <Group gap={4} wrap='nowrap'>
                    <Text size='sm' fw={600}>
                      {formatAmount(inv.DocTotal)}
                    </Text>
                    <InvoiceLink url={inv.U_link_factura /* english-check-ignore: SAP field name */} />
                  </Group>
                </Group>
              </Paper>
            ))
          )}
        </Stack>

        <Box visibleFrom='md' className='overflow-x-auto'>
          <Table striped={!companyColors} highlightOnHover style={{ tableLayout: 'fixed', minWidth: colWidths.total }}>
            <Table.Thead>
              <Table.Tr>
                <ResizableTh col='document' width={colWidths.widths.document} onResize={colWidths.setWidth}>Documento / Factura</ResizableTh>
                <ResizableTh col='supplier' width={colWidths.widths.supplier} onResize={colWidths.setWidth}>Proveedor</ResizableTh>
                <ResizableTh col='state' width={colWidths.widths.state} onResize={colWidths.setWidth}>Estado</ResizableTh>
                <ResizableTh col='date' width={colWidths.widths.date} onResize={colWidths.setWidth}>Fecha</ResizableTh>
                <ResizableTh col='requester' width={colWidths.widths.requester} onResize={colWidths.setWidth}>Asignada a / Departamento</ResizableTh>
                <ResizableTh col='total' width={colWidths.widths.total} onResize={colWidths.setWidth}>Total</ResizableTh>
                <ResizableTh col='link' width={colWidths.widths.link} onResize={colWidths.setWidth}> </ResizableTh>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {invoices.length === 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={7} className='text-center py-12 text-gray-500'>
                    <div className='flex flex-col items-center gap-3'>
                      <IconFileInvoice size={48} className='text-gray-300' />
                      <Text size='lg' fw={500}>
                        {emptyMessage}
                      </Text>
                    </div>
                  </Table.Td>
                </Table.Tr>
              ) : (
                invoices.map((inv) => (
                  <Table.Tr
                    key={`${inv.companyId}-${inv.DocEntry}`}
                    className='cursor-pointer transition-colors'
                    style={companyRowStyle(inv.companyName, companyColors)}
                    onClick={() => openDetail(inv)}
                  >
                    <Table.Td>
                      <Text size='sm' fw={700}>
                        #{inv.DocEntry}
                      </Text>
                      <Text size='xs' c='dimmed' truncate>
                        {inv.NumAtCard || 'Sin factura'}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size='sm' fw={500} lineClamp={2}>
                        {inv.CardName}
                      </Text>
                      <Text size='xs' c='dimmed' truncate>
                        {[inv.CardCode, inv.U_consecutivo_drive].filter(Boolean).join(' · ') /* english-check-ignore: SAP field name */}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge color={invoiceStateColor(inv)} variant='light' style={{ maxWidth: '100%' }}>
                        {invoiceStateLabel(inv)}
                      </Badge>
                    </Table.Td>
                    <Table.Td style={{ whiteSpace: 'nowrap' }}>
                      <Text size='sm'>{formatDate(inv.CreationDate ?? inv.DocDate)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <PersonLine name={inv.U_SEND_UserName} />
                      <Text size='xs' c='dimmed' truncate pl={28} title={departmentLabel(inv)}>
                        {departmentLabel(inv)}
                      </Text>
                    </Table.Td>
                    <Table.Td style={{ whiteSpace: 'nowrap' }}>
                      <Text size='sm' fw={600}>
                        {formatAmount(inv.DocTotal)}
                      </Text>
                      {inv.DocCurrency ? (
                        <Text size='xs' c='dimmed'>
                          Moneda doc.: {inv.DocCurrency}
                        </Text>
                      ) : null}
                    </Table.Td>
                    <Table.Td>
                      <InvoiceLink url={inv.U_link_factura /* english-check-ignore: SAP field name */} />
                    </Table.Td>
                  </Table.Tr>
                ))
              )}
            </Table.Tbody>
          </Table>
        </Box>

        {hasMore && (
          <Group justify='center' mt='md'>
            <Button variant='light' radius='xl' loading={loadingMore} onClick={() => void loadMore()}>
              Cargar más
            </Button>
          </Group>
        )}
      </Card>
    </RequestsPage>
  );
}

export default function InvoicesPage() {
  return (
    <Suspense fallback={<div>Cargando...</div>}>
      <InvoicesBoard />
    </Suspense>
  );
}
