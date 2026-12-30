'use client';

import React, { useState, useEffect, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useSession } from 'next-auth/react';
import {
  Loader,
  Alert,
  Table,
  TextInput,
  Select,
  Pagination,
  Badge,
  Group,
  Button,
  ActionIcon,
  Modal,
  Skeleton,
  Text,
  Tooltip,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  IconSearch,
  IconAlertTriangle,
  IconPlus,
  IconUpload,
  IconEdit,
  IconEye,
  IconTrash,
  IconChartPie,
  IconListDetails,
  IconCircleCheck,
  IconCircleOff,
  IconCalendarDue,
  IconBuilding,
  IconX,
} from '@tabler/icons-react';
import CreateModal from './CreateModal';
import BulkModal from './BulkModal';
import EditModal from './EditModal';
import type { HealthRecordLog } from '../../../../lib/health-records/fields';
import {
  EXPIRING_DAYS,
  countByFilter,
  daysToExpiry,
  expiryState,
  matchesStateFilter,
  recordState,
  type StateFilter,
  type SummaryRecord,
} from '../../../../lib/health-records/summary';
import { RequestsHeader, RequestsPage, StatFilterTile } from '../../../../components/request-general/list/RequestListUi';
import listStyles from '../../../../components/request-general/list/requestList.module.css';
import { ToneChip, panelStyles as ps, type StatusTone } from '../../../../components/ui/panel/Panel';

// chart.js only downloads when the person opens «Ver en gráfica».
const HealthRecordsCharts = dynamic(() => import('./HealthRecordsCharts'), {
  ssr: false,
  loading: () => <Skeleton h={420} radius='md' />,
});

/**
 * Registros Sanitarios (multiempresa).
 *
 * Pantalla unica que consolida los registros sanitarios de TODAS las empresas
 * a las que el usuario tiene acceso. A diferencia del modulo de compras, aqui
 * el navegador NUNCA ve credenciales SAP: solo consume dos endpoints propios
 * (/api/health-records/access y /api/health-records/list) que resuelven todo
 * en el servidor.
 */

interface CompanyAccess {
  idCompany: number;
  companyName: string;
  canRead: boolean;
  canWrite: boolean;
  ready: boolean;
}

interface HealthRecord {
  companyId: number;
  companyName: string;
  DocNum?: number;
  U_Registro_Sanitario?: string;
  U_Referencia?: string;
  U_Descripcion?: string;
  U_Pais?: string;
  U_Titular?: string;
  U_Fecha_Vencimiento?: string;
  U_Estado_Comercializacion?: string;
  logs?: HealthRecordLog[];
  [key: string]: unknown;
}

interface CompanyError {
  companyId: number;
  companyName: string;
  message: string;
}

const ITEMS_PER_PAGE = 15;

/** Same order as the tiles. */
const STATE_TILES: Array<{ key: StateFilter; label: string; icon: React.ReactNode; tone: StatusTone; hint?: string }> = [
  { key: 'all', label: 'Total', icon: <IconListDetails size={20} />, tone: 'info' },
  { key: 'active', label: 'Activos', icon: <IconCircleCheck size={20} />, tone: 'ok' },
  { key: 'inactive', label: 'Inactivos', icon: <IconCircleOff size={20} />, tone: 'idle' },
  { key: 'expiring', label: 'Por vencer', icon: <IconCalendarDue size={20} />, tone: 'warning', hint: `Próximos ${EXPIRING_DAYS} días` },
  { key: 'expired', label: 'Vencidos', icon: <IconAlertTriangle size={20} />, tone: 'critical' },
];

/** SAP row → what the filter, the tiles and the charts read. */
function toSummary(r: HealthRecord): SummaryRecord {
  return { company: r.companyName, status: r.U_Estado_Comercializacion, expiryDate: r.U_Fecha_Vencimiento, country: r.U_Pais };
}

const STATUS_CHIP: Record<ReturnType<typeof recordState>, { tone: StatusTone; label: string }> = {
  active: { tone: 'ok', label: 'Activo' },
  inactive: { tone: 'idle', label: 'Inactivo' },
  unknown: { tone: 'warning', label: 'Sin estado' },
};

function formatDate(iso?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return '—';
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/** Expiry date with a short note: «vence en 12 días» / «vencido hace 3 días». */
function ExpiryCell({ date }: { date?: string }) {
  const days = daysToExpiry(date);
  const state = expiryState(days);
  const note =
    days == null
      ? null
      : days < 0
        ? `Vencido hace ${Math.abs(days)} día${Math.abs(days) === 1 ? '' : 's'}`
        : days === 0
          ? 'Vence hoy'
          : state === 'expiring'
            ? `Vence en ${days} día${days === 1 ? '' : 's'}`
            : null;
  const color = state === 'expired' ? 'red' : state === 'expiring' ? 'orange' : undefined;
  return (
    <div style={{ whiteSpace: 'nowrap' }}>
      <Text size='sm'>{formatDate(date)}</Text>
      {note ? (
        <Text size='xs' c={color} fw={500}>
          {note}
        </Text>
      ) : null}
    </div>
  );
}

export default function HealthRecordsPage() {
  const { data: session } = useSession();

  const [companies, setCompanies] = useState<CompanyAccess[]>([]);
  const [records, setRecords] = useState<HealthRecord[]>([]);
  const [companyErrors, setCompanyErrors] = useState<CompanyError[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCompany, setSelectedCompany] = useState<string>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [selected, setSelected] = useState<HealthRecord | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [chartsOpen, setChartsOpen] = useState(false);
  const isPhone = useMediaQuery('(max-width: 48em)');

  useEffect(() => {
    if (session) loadData();
  }, [session]);

  const refresh = (notifyWarning?: string) => {
    setNotice(notifyWarning ?? null);
    loadData();
  };

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);

      const accessRes = await fetch('/api/health-records/access');
      if (!accessRes.ok) throw new Error('No se pudo verificar el acceso al modulo');
      const accessData = await accessRes.json();
      const userCompanies: CompanyAccess[] = accessData.companies ?? [];
      setCompanies(userCompanies);
      setIsAdmin(Boolean(accessData.isAdmin));

      if (userCompanies.length === 0) {
        setError('No tiene acceso a registros sanitarios en ninguna empresa.');
        return;
      }

      const listRes = await fetch('/api/health-records/list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!listRes.ok) throw new Error('No se pudieron cargar los registros sanitarios');
      const listData = await listRes.json();

      setRecords(listData.items ?? []);
      setCompanyErrors(listData.errors ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (r: HealthRecord) => {
    if (r.DocNum == null) return;
    const label = r.U_Registro_Sanitario || r.U_Referencia || `#${r.DocNum}`;
    if (!window.confirm(`¿Eliminar el registro sanitario "${label}" de ${r.companyName}? Esta accion no se puede deshacer.`)) {
      return;
    }
    const key = `${r.companyId}-${r.DocNum}`;
    try {
      setDeletingKey(key);
      const res = await fetch('/api/health-records/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: r.companyId, docNum: r.DocNum }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo eliminar el registro');
      await loadData();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Error al eliminar');
    } finally {
      setDeletingKey(null);
    }
  };

  // Company + search: what the tiles count and the charts draw. The status tile filters on top.
  const scoped = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return records.filter((r) => {
      if (selectedCompany !== 'all' && String(r.companyId) !== selectedCompany) return false;
      if (!term) return true;
      return [
        r.U_Registro_Sanitario,
        r.U_Referencia,
        r.U_Descripcion,
        r.U_Titular,
        r.U_Pais,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(term));
    });
  }, [records, searchTerm, selectedCompany]);

  const scopedSummary = useMemo(() => scoped.map(toSummary), [scoped]);
  const counts = useMemo(() => countByFilter(scopedSummary), [scopedSummary]);
  const filtered = useMemo(
    () => (stateFilter === 'all' ? scoped : scoped.filter((r) => matchesStateFilter(toSummary(r), stateFilter))),
    [scoped, stateFilter]
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE));
  const pageItems = filtered.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedCompany, stateFilter]);

  const header = (actions?: React.ReactNode) => (
    <RequestsHeader
      crumbs={[{ title: 'Procesos', href: '/process' }, { title: 'Registros sanitarios' }]}
      title='Registros Sanitarios'
      subtitle='Registros de todas las empresas a las que tiene acceso'
      actions={actions}
    />
  );

  if (loading) {
    return (
      <RequestsPage wide>
        {header()}
        <div className={listStyles.statGrid}>
          {STATE_TILES.map((t) => (
            <Skeleton key={t.key} h={76} radius='lg' />
          ))}
        </div>
        <Group justify='center' mt='xl'>
          <Loader />
        </Group>
      </RequestsPage>
    );
  }

  if (error) {
    return (
      <RequestsPage wide>
        {header()}
        <Alert color='red' title='Registros Sanitarios' mt='md' icon={<IconAlertTriangle size={16} />}>
          {error}
        </Alert>
      </RequestsPage>
    );
  }

  const companyOptions = [
    { value: 'all', label: 'Todas las empresas' },
    ...companies.map((c) => ({ value: String(c.idCompany), label: c.companyName })),
  ];

  const writable = companies
    .filter((c) => c.canWrite)
    .map((c) => ({ idCompany: c.idCompany, companyName: c.companyName }));

  const canWriteFor = (companyId: number) =>
    companies.find((c) => c.idCompany === companyId)?.canWrite ?? false;

  const pickState = (key: StateFilter) => setStateFilter((prev) => (prev === key && key !== 'all' ? 'all' : key));
  const activeTile = STATE_TILES.find((t) => t.key === stateFilter);

  return (
    <RequestsPage wide>
      {header(
        <Group gap='xs' wrap='wrap'>
          <Button
            variant='light'
            radius='xl'
            leftSection={<IconChartPie size={16} />}
            onClick={() => setChartsOpen(true)}
            disabled={records.length === 0}
          >
            Ver en gráfica
          </Button>
          {writable.length > 0 && (
            <>
              <Button radius='xl' leftSection={<IconPlus size={16} />} onClick={() => setCreateOpen(true)}>
                Crear
              </Button>
              <Button variant='default' radius='xl' leftSection={<IconUpload size={16} />} onClick={() => setBulkOpen(true)}>
                Cargue masivo
              </Button>
            </>
          )}
        </Group>
      )}

      <CreateModal opened={createOpen} onClose={() => setCreateOpen(false)} companies={writable} onCreated={refresh} />
      <BulkModal opened={bulkOpen} onClose={() => setBulkOpen(false)} companies={writable} onLoaded={loadData} />
      <EditModal
        record={selected}
        canWrite={selected ? canWriteFor(selected.companyId) : false}
        onClose={() => setSelected(null)}
        onUpdated={refresh}
      />

      <Modal
        opened={chartsOpen}
        onClose={() => setChartsOpen(false)}
        title={
          <div>
            <Text fw={700} size='lg'>
              Registros sanitarios en gráfica
            </Text>
            <Text size='xs' c='dimmed'>
              {selectedCompany === 'all'
                ? 'Todas las empresas'
                : companies.find((c) => String(c.idCompany) === selectedCompany)?.companyName}
              {searchTerm.trim() ? ` · búsqueda «${searchTerm.trim()}»` : ''}
            </Text>
          </div>
        }
        size='80rem'
        fullScreen={isPhone}
        radius='lg'
        transitionProps={{ transition: 'pop', duration: 180 }}
      >
        {chartsOpen ? <HealthRecordsCharts records={scopedSummary} /> : null}
      </Modal>

      {notice && (
        <Alert
          color='yellow'
          icon={<IconAlertTriangle size={16} />}
          title='Guardado, pero sin notificación'
          withCloseButton
          onClose={() => setNotice(null)}
          mb='md'
        >
          {notice}
        </Alert>
      )}

      {companyErrors.length > 0 && (
        <Alert color='yellow' icon={<IconAlertTriangle size={16} />} mb='md'>
          No se pudo consultar: {companyErrors.map((e) => `${e.companyName} (${e.message})`).join(', ')}
        </Alert>
      )}

      <div className={listStyles.statGrid}>
        {STATE_TILES.map((tile) => (
          <StatFilterTile
            key={tile.key}
            icon={tile.icon}
            label={tile.label}
            value={counts[tile.key].toLocaleString('es-CO')}
            tone={tile.tone}
            hint={tile.hint}
            active={stateFilter === tile.key}
            onClick={() => pickState(tile.key)}
            ariaLabel={tile.key === 'all' ? 'Mostrar todos' : `Mostrar ${tile.label.toLowerCase()}`}
          />
        ))}
      </div>

      <div className={ps.card} style={{ marginTop: 24 }}>
        <Group gap='sm' wrap='wrap'>
          <TextInput
            placeholder='Buscar por registro, referencia, descripción, titular o país'
            aria-label='Buscar registros sanitarios'
            leftSection={<IconSearch size={16} />}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.currentTarget.value)}
            radius='xl'
            style={{ flex: '1 1 260px' }}
          />
          <Select
            aria-label='Empresa'
            data={companyOptions}
            value={selectedCompany}
            onChange={(v) => setSelectedCompany(v ?? 'all')}
            allowDeselect={false}
            radius='xl'
            leftSection={<IconBuilding size={16} />}
            style={{ flex: '0 1 240px', minWidth: 180 }}
          />
          {stateFilter !== 'all' && activeTile ? (
            <Tooltip label='Quitar el filtro de estado' withArrow>
              <Button
                variant='light'
                color='gray'
                radius='xl'
                size='sm'
                rightSection={<IconX size={14} />}
                onClick={() => setStateFilter('all')}
              >
                Solo {activeTile.label.toLowerCase()}
              </Button>
            </Tooltip>
          ) : null}
        </Group>

        <Table.ScrollContainer minWidth={1280} mt='md'>
          <Table highlightOnHover striped verticalSpacing='sm' horizontalSpacing='md' stickyHeader>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Empresa</Table.Th>
                <Table.Th>Registro sanitario</Table.Th>
                <Table.Th>Referencia</Table.Th>
                <Table.Th style={{ minWidth: 320 }}>Descripción</Table.Th>
                <Table.Th>País</Table.Th>
                <Table.Th style={{ minWidth: 220 }}>Titular</Table.Th>
                <Table.Th>Vencimiento</Table.Th>
                <Table.Th>Estado</Table.Th>
                <Table.Th style={{ width: 80 }} aria-label='Acciones' />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {pageItems.length === 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={9}>
                    <Text ta='center' c='dimmed' py='xl'>
                      {records.length === 0
                        ? 'Todavía no hay registros sanitarios.'
                        : 'Ningún registro coincide con los filtros elegidos.'}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ) : (
                pageItems.map((r) => {
                  const status = STATUS_CHIP[recordState(r.U_Estado_Comercializacion)];
                  return (
                    <Table.Tr key={`${r.companyId}-${r.DocNum ?? r.U_Registro_Sanitario}`}>
                      <Table.Td>
                        <Badge variant='light' radius='sm'>
                          {r.companyName}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <Text size='sm' fw={600} style={{ whiteSpace: 'nowrap' }}>
                          {r.U_Registro_Sanitario || '—'}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size='sm' ff='monospace'>
                          {r.U_Referencia || '—'}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size='sm'>
                          {r.U_Descripcion || '—'}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size='sm'>{r.U_Pais || '—'}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size='sm'>
                          {r.U_Titular || '—'}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <ExpiryCell date={r.U_Fecha_Vencimiento} />
                      </Table.Td>
                      <Table.Td>
                        <ToneChip tone={status.tone} label={status.label} />
                      </Table.Td>
                      <Table.Td>
                        <Group gap={4} wrap='nowrap' justify='flex-end'>
                          <Tooltip label={canWriteFor(r.companyId) ? 'Editar' : 'Ver detalle'} withArrow>
                            <ActionIcon
                              variant='subtle'
                              radius='xl'
                              onClick={() => setSelected(r)}
                              aria-label={canWriteFor(r.companyId) ? 'Editar' : 'Ver detalle'}
                            >
                              {canWriteFor(r.companyId) ? <IconEdit size={17} /> : <IconEye size={17} />}
                            </ActionIcon>
                          </Tooltip>
                          {isAdmin && canWriteFor(r.companyId) && (
                            <Tooltip label='Eliminar' withArrow>
                              <ActionIcon
                                variant='subtle'
                                color='red'
                                radius='xl'
                                loading={deletingKey === `${r.companyId}-${r.DocNum}`}
                                onClick={() => handleDelete(r)}
                                aria-label='Eliminar'
                              >
                                <IconTrash size={17} />
                              </ActionIcon>
                            </Tooltip>
                          )}
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  );
                })
              )}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>

        <Group justify='space-between' mt='md' gap='sm'>
          <Text size='sm' c='dimmed'>
            {filtered.length.toLocaleString('es-CO')} registro{filtered.length === 1 ? '' : 's'}
            {stateFilter !== 'all' ? ` de ${counts.all.toLocaleString('es-CO')}` : ''} · {companies.length} empresa
            {companies.length === 1 ? '' : 's'} con acceso
          </Text>
          {totalPages > 1 && (
            <Pagination total={totalPages} value={currentPage} onChange={setCurrentPage} radius='xl' size='sm' />
          )}
        </Group>
      </div>
    </RequestsPage>
  );
}
