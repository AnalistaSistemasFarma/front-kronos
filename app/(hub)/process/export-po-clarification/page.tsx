'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Drawer,
  Group,
  Loader,
  ScrollArea,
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
  IconCheck,
  IconClockHour4,
  IconDownload,
  IconExternalLink,
  IconEye,
  IconFileDescription,
  IconListDetails,
  IconSearch,
  IconWorld,
  IconX,
} from '@tabler/icons-react';
import {
  RequestsHeader,
  RequestsPage,
  StatFilterTile,
} from '../../../../components/request-general/list/RequestListUi';
import requestListStyles from '../../../../components/request-general/list/requestList.module.css';
import type {
  ClarificationDetail,
  ClarificationRow,
  TaskState,
} from '../../../../lib/export-po-clarification/data';

import ClarificationWorkspace from '../../../../components/export-po-clarification/ClarificationWorkspace';
import NationalFundPublishing from '../../../../components/export-po-clarification/NationalFundPublishing';
import {
  clarificationAlerts,
  findDuplicates,
  type ClarificationAlert,
  type Overview,
} from '../../../../lib/export-po-clarification/analytics';

type StatusFilter = 'all' | 'open' | 'closed';

interface Attachment {
  id: string;
  name: string;
}

function requestUrl(id: number): string {
  return `/process/request-general/view-request?id=${id}&from=general-requests`;
}

function fileUrl(requestId: number, fileId: string, download: boolean): string {
  const q = new URLSearchParams({
    requestId: String(requestId),
    fileId,
    storagePath: 'SG',
    entityType: 'Request',
  });
  if (download) q.set('download', '1');
  return `/api/requests-general/attachment-file?${q.toString()}`;
}

function formatDay(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
}

const TASK_COLOR: Record<TaskState, string> = {
  done: 'green',
  in_progress: 'blue',
  pending: 'gray',
  cancelled: 'red',
};
const TASK_LABEL: Record<TaskState, string> = {
  done: 'Hecha',
  in_progress: 'En curso',
  pending: 'Pendiente',
  cancelled: 'Cancelada',
};
const TASK_ICON: Record<TaskState, React.ReactNode> = {
  done: <IconCheck size={12} />,
  in_progress: <IconClockHour4 size={12} />,
  pending: <IconClockHour4 size={12} />,
  cancelled: <IconX size={12} />,
};

function Progress({ row }: { row: ClarificationRow }) {
  if (!row.open) {
    return (
      <Badge variant='light' color='gray' radius='xl'>
        {row.status || 'Cerrada'}
      </Badge>
    );
  }
  return (
    <Stack gap={2}>
      <Badge variant='light' color='blue' radius='xl' leftSection={<IconClockHour4 size={12} />}>
        {row.currentArea ? `En ${row.currentArea}` : row.status || 'Abierta'}
      </Badge>
      <Text size='xs' c='dimmed'>
        {row.tasksDone} de {row.tasksTotal} tareas hechas
      </Text>
    </Stack>
  );
}

function Documents({ requestId }: { requestId: number }) {
  const [files, setFiles] = useState<Attachment[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setFiles(null);
    setError(null);
    fetch(`/api/requests-general/list-attachments?requestId=${requestId}&storagePath=SG&entityType=Request`)
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { files?: Attachment[]; error?: string };
        if (!res.ok) throw new Error(data.error || 'No se pudieron cargar los documentos');
        if (active) setFiles(Array.isArray(data.files) ? data.files : []);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [requestId]);

  if (error) return <Alert color='red' icon={<IconAlertCircle size={16} />}>{error}</Alert>;
  if (!files) return <Loader size='sm' />;
  if (files.length === 0) {
    return (
      <Text size='sm' c='dimmed'>
        Esta aclaración no tiene documentos adjuntos. La orden de compra y los certificados se adjuntan en la solicitud.
      </Text>
    );
  }
  return (
    <Stack gap='xs'>
      {files.map((f) => (
        <Group key={f.id} justify='space-between' wrap='nowrap'>
          <Group gap='xs' wrap='nowrap' style={{ minWidth: 0 }}>
            <IconFileDescription size={18} />
            <Text size='sm' truncate>
              {f.name}
            </Text>
          </Group>
          <Group gap={6} wrap='nowrap'>
            <Button
              size='xs'
              variant='light'
              leftSection={<IconEye size={14} />}
              component='a'
              href={fileUrl(requestId, f.id, false)}
              target='_blank'
              rel='noopener noreferrer'
            >
              Ver
            </Button>
            <Button
              size='xs'
              variant='default'
              leftSection={<IconDownload size={14} />}
              component='a'
              href={fileUrl(requestId, f.id, true)}
            >
              Descargar
            </Button>
          </Group>
        </Group>
      ))}
      <NationalFundPublishing requestId={requestId} files={files} />
    </Stack>
  );
}

/** Single grid: one row per order item, columns grouped by area. */
function Grid({ detail }: { detail: ClarificationDetail }) {
  const { productColumns, sections, grid } = detail;
  if (grid.length === 0) {
    return (
      <Text size='sm' c='dimmed'>
        La solicitud aún no tiene productos registrados.
      </Text>
    );
  }
  const keyOf = (s: { area: string; title: string }) => `${s.area} · ${s.title}`;
  return (
    <ScrollArea type='auto' offsetScrollbars>
      <Table withTableBorder withColumnBorders striped highlightOnHover style={{ minWidth: 900 }}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th colSpan={productColumns.length}>Comercial exterior · Productos de la orden</Table.Th>
            {sections.map((s) => (
              <Table.Th key={keyOf(s)} colSpan={Math.max(1, s.columns.length)}>
                {keyOf(s)}
              </Table.Th>
            ))}
          </Table.Tr>
          <Table.Tr>
            {productColumns.map((c) => (
              <Table.Th key={c.key} style={{ whiteSpace: 'nowrap' }}>
                {c.label}
              </Table.Th>
            ))}
            {sections.map((s) =>
              s.columns.length ? (
                s.columns.map((c) => (
                  <Table.Th key={`${keyOf(s)}:${c.key}`} style={{ whiteSpace: 'nowrap' }}>
                    {c.label}
                  </Table.Th>
                ))
              ) : (
                <Table.Th key={`${keyOf(s)}:empty`} />
              )
            )}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {grid.map((row, i) => (
            <Table.Tr key={i}>
              {productColumns.map((c) => (
                <Table.Td key={c.key}>{row.product[c.key] || '—'}</Table.Td>
              ))}
              {sections.map((s) => {
                const rows = row.sections[keyOf(s)] ?? [];
                if (!s.columns.length) return <Table.Td key={`${keyOf(s)}:empty`} />;
                return (
                  <Fragment key={keyOf(s)}>
                    {s.columns.map((c) => (
                      <Table.Td key={c.key}>
                        {rows.length === 0 ? (
                          <Text size='xs' c='dimmed'>
                            Sin diligenciar
                          </Text>
                        ) : (
                          rows.map((r, j) => <div key={j}>{r[c.key] || '—'}</div>)
                        )}
                      </Table.Td>
                    ))}
                  </Fragment>
                );
              })}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </ScrollArea>
  );
}

function Detail({ id, alerts = [], showPdf = false }: { id: number; alerts?: ClarificationAlert[]; showPdf?: boolean }) {
  const [detail, setDetail] = useState<ClarificationDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setDetail(null);
    setError(null);
    fetch(`/api/export-po-clarification/${id}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error((data as { error?: string }).error || 'No se pudo cargar la aclaración');
        if (active) setDetail(data as ClarificationDetail);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id]);

  if (error) return <Alert color='red' icon={<IconAlertCircle size={16} />}>{error}</Alert>;
  if (!detail) return <Loader />;
  const { row } = detail;

  return (
    <Stack gap='md'>
      <Group justify='space-between' align='flex-start'>
        <div>
          <Title order={3}>OC {row.po || 'sin número'}</Title>
          <Text size='sm' c='dimmed'>
            {row.customer || 'Cliente sin registrar'} · {row.country || 'País sin registrar'}
            {row.incoterm ? ` · ${row.incoterm}` : ''}
          </Text>
        </div>
        <Group gap='xs'>
          {showPdf ? (
            <Button
              component='a'
              variant='default'
              href={`/api/export-po-clarification/${row.id}/pdf`}
              leftSection={<IconDownload size={16} />}
            >
              Descargar PDF
            </Button>
          ) : null}
          <Button
            component='a'
            href={requestUrl(row.id)}
            target='_blank'
            rel='noopener noreferrer'
            leftSection={<IconExternalLink size={16} />}
          >
            Abrir solicitud {row.consecutive ?? `#${row.id}`}
          </Button>
        </Group>
      </Group>

      {alerts.length > 0 ? (
        <Alert
          color={alerts.some((a) => a.severity === 'error') ? 'red' : 'yellow'}
          icon={<IconAlertCircle size={16} />}
          title='Alertas'
        >
          <Stack gap={2}>
            {alerts.map((a, i) => (
              <Text key={i} size='sm'>
                {a.message}
              </Text>
            ))}
          </Stack>
        </Alert>
      ) : null}

      <Group gap='lg'>
        <Text size='sm'>
          <b>Fecha de la OC:</b> {row.poDate || '—'}
        </Text>
        <Text size='sm'>
          <b>Despacho:</b> {row.shipDate || 'Inmediato'}
        </Text>
        <Text size='sm'>
          <b>Entrega en:</b> {row.deliveryPlace || '—'}
        </Text>
        <Progress row={row} />
      </Group>

      <Tabs defaultValue='grid' variant='pills' radius='xl'>
        <Tabs.List>
          <Tabs.Tab value='grid'>Cuadro de aclaración</Tabs.Tab>
          <Tabs.Tab value='tasks'>Tareas por área</Tabs.Tab>
          <Tabs.Tab value='documents'>Documentos</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value='grid' pt='md'>
          <Stack gap='md'>
            <Text size='sm' c='dimmed'>
              Cada fila es un producto de la orden; a la derecha está lo que respondió cada área. Para
              completar o corregir datos, abra la solicitud y trabaje en su tarea.
            </Text>
            <Grid detail={detail} />
            {detail.unmatched.length > 0 ? (
              <Alert color='orange' icon={<IconAlertCircle size={16} />} title='Datos sin artículo de la orden'>
                {detail.unmatched.map((s) => (
                  <Text key={s.section} size='sm'>
                    {s.section}: {s.rows.length} fila(s) con un artículo que no está en la orden.
                  </Text>
                ))}
              </Alert>
            ) : null}
            {detail.fields.length > 0 ? (
              <Card withBorder>
                <Title order={5} mb='xs'>
                  Observaciones y fechas
                </Title>
                <Stack gap={6}>
                  {detail.fields.map((f, i) => (
                    <Text key={i} size='sm'>
                      <b>
                        {f.area} · {f.label}:
                      </b>{' '}
                      {f.value}
                    </Text>
                  ))}
                </Stack>
              </Card>
            ) : null}
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value='tasks' pt='md'>
          <Table striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Área</Table.Th>
                <Table.Th>Tarea</Table.Th>
                <Table.Th>Responsable</Table.Th>
                <Table.Th>Estado</Table.Th>
                <Table.Th>Terminada</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {detail.tasks.map((t) => (
                <Table.Tr key={t.id}>
                  <Table.Td>{t.area}</Table.Td>
                  <Table.Td>{t.task}</Table.Td>
                  <Table.Td>{t.assignee ?? '—'}</Table.Td>
                  <Table.Td>
                    <Badge variant='light' radius='xl' color={TASK_COLOR[t.state]} leftSection={TASK_ICON[t.state]}>
                      {TASK_LABEL[t.state]}
                    </Badge>
                  </Table.Td>
                  <Table.Td>{formatDay(t.resolvedAt)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Tabs.Panel>

        <Tabs.Panel value='documents' pt='md'>
          <Documents requestId={row.id} />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

function LegacyClarificationPage() {
  const [rows, setRows] = useState<ClarificationRow[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>('open');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/export-po-clarification');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'No se pudo cargar la información');
      setRows((data as { rows: ClarificationRow[] }).rows ?? []);
      setTruncated(Boolean((data as { truncated?: boolean }).truncated));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(
    () => ({
      all: rows.length,
      open: rows.filter((r) => r.open).length,
      closed: rows.filter((r) => !r.open).length,
    }),
    [rows]
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === 'open' && !r.open) return false;
      if (filter === 'closed' && r.open) return false;
      if (!q) return true;
      return [r.po, r.customer, r.country, r.consecutive ?? '', String(r.id), r.currentArea ?? '']
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [rows, filter, search]);

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={[{ title: 'Procesos', href: '/process' }, { title: 'Aclaración exterior' }]}
        title='Aclaración exterior'
        subtitle='Órdenes de compra de exportación: lo que respondió cada área en un solo cuadro, con sus documentos'
      />

      <div className={requestListStyles.statGrid} style={{ marginTop: 16 }}>
        <StatFilterTile
          icon={<IconClockHour4 size={20} />}
          label='En aclaración'
          value={counts.open}
          tone='info'
          active={filter === 'open'}
          onClick={() => setFilter('open')}
        />
        <StatFilterTile
          icon={<IconCheck size={20} />}
          label='Cerradas'
          value={counts.closed}
          tone='ok'
          active={filter === 'closed'}
          onClick={() => setFilter('closed')}
        />
        <StatFilterTile
          icon={<IconListDetails size={20} />}
          label='Todas'
          value={counts.all}
          tone='idle'
          active={filter === 'all'}
          onClick={() => setFilter('all')}
        />
      </div>

      <TextInput
        mt='md'
        leftSection={<IconSearch size={16} />}
        placeholder='Buscar por orden de compra, cliente, país o área'
        value={search}
        onChange={(e) => setSearch(e.currentTarget.value)}
        aria-label='Buscar aclaraciones'
      />

      {truncated ? (
        <Alert mt='md' color='blue' icon={<IconAlertCircle size={16} />}>
          Se muestran las 500 aclaraciones más recientes.
        </Alert>
      ) : null}

      <Card withBorder mt='md' p={0}>
        {error ? (
          <Alert color='red' icon={<IconAlertCircle size={16} />} m='md'>
            {error}
          </Alert>
        ) : loading ? (
          <Group justify='center' p='xl'>
            <Loader />
          </Group>
        ) : visible.length === 0 ? (
          <Stack align='center' p='xl' gap={4}>
            <IconWorld size={32} />
            <Text fw={600}>{rows.length === 0 ? 'Aún no hay aclaraciones' : 'Ninguna aclaración coincide'}</Text>
            <Text size='sm' c='dimmed'>
              {rows.length === 0
                ? 'Se crean desde Solicitudes con el flujo «Aclaración de la orden de compra - Exportaciones».'
                : 'Pruebe con otro filtro o búsqueda.'}
            </Text>
          </Stack>
        ) : (
          <ScrollArea type='auto'>
            <Table highlightOnHover verticalSpacing='sm' style={{ minWidth: 820 }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Solicitud</Table.Th>
                  <Table.Th>Orden de compra</Table.Th>
                  <Table.Th>Cliente</Table.Th>
                  <Table.Th>País</Table.Th>
                  <Table.Th>Despacho</Table.Th>
                  <Table.Th>Avance</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {visible.map((r) => (
                  <Table.Tr
                    key={r.id}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setOpenId(r.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') setOpenId(r.id);
                    }}
                    tabIndex={0}
                    aria-label={`Ver aclaración de la OC ${r.po || r.id}`}
                  >
                    <Table.Td>
                      <Tooltip label='Abrir la solicitud en otra pestaña' withArrow openDelay={300}>
                        <Anchor
                          href={requestUrl(r.id)}
                          target='_blank'
                          rel='noopener noreferrer'
                          onClick={(e) => e.stopPropagation()}
                        >
                          {r.consecutive ?? `#${r.id}`}
                        </Anchor>
                      </Tooltip>
                      <Text size='xs' c='dimmed'>
                        {formatDay(r.createdAt)}
                      </Text>
                    </Table.Td>
                    <Table.Td fw={600}>{r.po || '—'}</Table.Td>
                    <Table.Td>{r.customer || '—'}</Table.Td>
                    <Table.Td>{r.country || '—'}</Table.Td>
                    <Table.Td>{r.shipDate || 'Inmediato'}</Table.Td>
                    <Table.Td>
                      <Progress row={r} />
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Card>

      <Drawer
        opened={openId !== null}
        onClose={() => setOpenId(null)}
        position='right'
        size='90%'
        title='Aclaración de la orden de compra'
      >
        {openId !== null ? <Detail id={openId} /> : null}
      </Drawer>
    </RequestsPage>
  );
}

export default function ExportPoClarificationPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch('/api/export-po-clarification/overview');
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((body as { error?: string }).error || 'No se pudo cargar la información');
      setData(body as Overview);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const duplicates = useMemo(() => findDuplicates(data?.rows ?? []), [data]);

  if (data && !data.enabled) return <LegacyClarificationPage />;
  if (!data) {
    return (
      <RequestsPage>
        {error ? (
          <Alert color='red' icon={<IconAlertCircle size={16} />}>
            <Stack gap='xs' align='flex-start'>
              {error}
              <Button size='xs' variant='default' onClick={() => void load()}>
                Reintentar
              </Button>
            </Stack>
          </Alert>
        ) : (
          <Group justify='center' p='xl'>
            <Loader />
          </Group>
        )}
      </RequestsPage>
    );
  }

  const selected = openId == null ? null : data.rows.find((r) => r.id === openId);
  return (
    <>
      {error ? (
        <Alert color='red' icon={<IconAlertCircle size={16} />}>
          {error}
        </Alert>
      ) : null}
      <ClarificationWorkspace data={data} onRefresh={() => void load()} onOpen={setOpenId} refreshing={refreshing} />
      <Drawer
        opened={openId !== null}
        onClose={() => setOpenId(null)}
        position='right'
        size='90%'
        title='Aclaración de la orden de compra'
      >
        {openId !== null ? (
          <Detail
            id={openId}
            showPdf
            alerts={selected ? clarificationAlerts(selected, duplicates) : []}
          />
        ) : null}
      </Drawer>
    </>
  );
}
