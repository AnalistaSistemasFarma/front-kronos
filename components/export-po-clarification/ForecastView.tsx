'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Accordion,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCheck,
  IconClockHour4,
  IconDownload,
  IconEdit,
  IconInfoCircle,
  IconPlus,
  IconX,
} from '@tabler/icons-react';
import {
  displayNumber,
  requestLabel,
  type OverviewRow,
} from '../../lib/export-po-clarification/analytics';
import { itemKey } from '../../lib/export-po-clarification/constants';
import {
  TENDER_STATUSES,
  TENDER_STATUS_LABELS,
  buildForecast,
  historicalWinRate,
  isActiveOrder,
  replacingOrders,
  type ForecastData,
  type Molecule,
  type Tender,
  type TenderStatus,
} from '../../lib/export-po-clarification/forecast';
import { exportSheets } from './exportExcel';

type Form = Record<string, string>;
type Editor = 'molecule' | 'item' | 'tender' | null;

const UNITS = [
  { value: 'mg', label: 'mg' },
  { value: 'g', label: 'g' },
  { value: 'kg', label: 'kg' },
  { value: 'ml', label: 'ml' },
  { value: 'l', label: 'l' },
  { value: 'units', label: 'unidades' },
];
const unitLabel = (u: string) => (u === 'units' ? 'unidades' : u);

function TenderBadge({ status }: { status: TenderStatus }) {
  const color = status === 'won' ? 'green' : status === 'lost' || status === 'cancelled' ? 'gray' : 'blue';
  const icon =
    status === 'won' ? (
      <IconCheck size={12} />
    ) : status === 'lost' || status === 'cancelled' ? (
      <IconX size={12} />
    ) : (
      <IconClockHour4 size={12} />
    );
  return (
    <Badge variant='light' color={color} radius='xl' leftSection={icon}>
      {TENDER_STATUS_LABELS[status]}
    </Badge>
  );
}

function numeric(value: string | undefined): number {
  return value == null || value.trim() === '' ? NaN : Number(value);
}

function historyText(payload: string): string {
  try {
    const p = JSON.parse(payload) as Record<string, unknown>;
    if (p.kind === 'molecule') {
      return `${p.name}: inventario ${displayNumber(Number(p.inventory))}, en producción ${displayNumber(Number(p.inProduction))} ${unitLabel(String(p.unit))}`;
    }
    if (p.kind === 'item') return `Artículo ${p.itemCode}: ${displayNumber(Number(p.contentPerUnit))} por unidad`;
    if (p.kind === 'tender') {
      return `Licitación ${p.tenderNumber} · ${p.itemCode} · ${TENDER_STATUS_LABELS[p.status as TenderStatus] ?? p.status} · ${displayNumber(Number(p.quantity))} unidades · ${
        p.probability == null ? 'probabilidad histórica' : `${p.probability} %`
      }${p.notes ? ` · ${p.notes}` : ''}`;
    }
  } catch {
    // Keep the history readable if a stored entry cannot be parsed.
  }
  return 'Cambio registrado';
}

export default function ForecastView({
  rows,
  truncated,
  onOpen,
}: {
  rows: OverviewRow[];
  truncated: boolean;
  onOpen: (id: number) => void;
}) {
  const [data, setData] = useState<ForecastData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState('');
  const [country, setCountry] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor>(null);
  const [form, setForm] = useState<Form>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/export-po-clarification/forecast');
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'No se pudo cargar el pronóstico');
      setData(body as ForecastData);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const forecast = useMemo(
    () => (data ? buildForecast(rows, data, { month: month || null, country }) : null),
    [data, rows, month, country]
  );

  const knownItems = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of rows) for (const p of r.products) if (p.itemCode && !map.has(p.itemCode)) map.set(p.itemCode, p.item);
    for (const t of data?.tenders ?? []) if (!map.has(t.itemCode)) map.set(t.itemCode, t.itemCode);
    return [...map.entries()].map(([value, label]) => ({ value, label }));
  }, [rows, data]);

  if (error) {
    return (
      <Alert color='red' icon={<IconAlertCircle size={16} />}>
        <Stack gap='xs' align='flex-start'>
          {error}
          <Button size='xs' variant='default' onClick={() => void load()}>
            Reintentar
          </Button>
        </Stack>
      </Alert>
    );
  }
  if (!data || !forecast) return <Loader />;

  const historical = historicalWinRate(data.tenders);
  const countries = [...new Set([...rows.map((r) => r.country), ...data.tenders.map((t) => t.country)].filter(Boolean))].sort(
    (a, b) => a.localeCompare(b, 'es')
  );

  const openEditor = (kind: Exclude<Editor, null>, values: Form = {}) => {
    setForm(values);
    setSaveError(null);
    setEditor(kind);
  };
  const editMolecule = (m: Molecule) =>
    openEditor('molecule', {
      id: String(m.id),
      name: m.name,
      unit: m.unit,
      inventory: String(m.inventory),
      inProduction: String(m.inProduction),
    });
  const editTender = (t: Tender) =>
    openEditor('tender', {
      id: String(t.id),
      version: String(t.version),
      tenderNumber: t.tenderNumber,
      customer: t.customer,
      country: t.country,
      itemCode: t.itemCode,
      quantity: String(t.quantity),
      month: t.month,
      status: t.status,
      probability: t.probability == null ? '' : String(t.probability),
      linkedRequestId: t.linkedRequestId == null ? '' : String(t.linkedRequestId),
      notes: t.notes,
    });

  const set = (key: string, value: string) => setForm((f) => ({ ...f, [key]: value }));

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      let payload: Record<string, unknown>;
      if (editor === 'molecule') {
        payload = {
          kind: 'molecule',
          ...(form.id ? { id: Number(form.id) } : {}),
          name: form.name ?? '',
          unit: form.unit ?? 'g',
          inventory: numeric(form.inventory),
          inProduction: numeric(form.inProduction),
        };
      } else if (editor === 'item') {
        payload = {
          kind: 'item',
          itemCode: form.itemCode ?? '',
          moleculeId: numeric(form.moleculeId),
          contentPerUnit: numeric(form.contentPerUnit),
        };
      } else {
        payload = {
          kind: 'tender',
          ...(form.id ? { id: Number(form.id), version: Number(form.version) } : {}),
          tenderNumber: form.tenderNumber ?? '',
          customer: form.customer ?? '',
          country: form.country ?? '',
          itemCode: form.itemCode ?? '',
          quantity: numeric(form.quantity),
          month: form.month ?? '',
          status: form.status ?? 'published',
          probability: form.probability?.trim() ? numeric(form.probability) : null,
          linkedRequestId: form.linkedRequestId ? Number(form.linkedRequestId) : null,
          notes: form.notes ?? '',
        };
      }
      if (editor === 'tender' && !form.probability?.trim() && historical == null && !['won', 'lost', 'cancelled'].includes(form.status ?? '')) {
        throw new Error('Indique la probabilidad de ganar la licitación, porque aún no hay licitaciones ganadas o perdidas.');
      }
      const res = await fetch('/api/export-po-clarification/forecast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'No se pudo guardar');
      setData(body as ForecastData);
      setEditor(null);
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const download = async () => {
    try {
      await exportSheets('pronostico-exterior.xlsx', [
        {
          name: 'Resumen',
          headers: ['Molécula o artículo', 'Unidad', 'Confirmado', 'Estimado', 'Pronóstico esperado', 'Escenario alto', 'Inventario', 'En producción', 'Faltante'],
          rows: forecast.totals.map((t) => [
            t.name,
            unitLabel(t.unit),
            t.confirmed,
            t.estimated,
            t.expected,
            t.high,
            t.inventory,
            t.inProduction,
            t.shortage,
          ]),
        },
        {
          name: 'Por mes',
          headers: ['Mes', 'Molécula o artículo', 'Unidad', 'Confirmado', 'Estimado', 'Pronóstico esperado', 'Escenario alto'],
          rows: forecast.months.map((m) => [m.month, m.name, unitLabel(m.unit), m.confirmed, m.estimated, m.expected, m.high]),
        },
        {
          name: 'Licitaciones',
          headers: ['Licitación', 'Cliente', 'País', 'Artículo', 'Cantidad', 'Mes', 'Estado', 'Probabilidad (%)', 'Aclaraciones vinculadas'],
          rows: data.tenders.map((t) => [
            t.tenderNumber,
            t.customer,
            t.country,
            t.itemCode,
            t.quantity,
            t.month,
            TENDER_STATUS_LABELS[t.status],
            t.probability ?? historical,
            replacingOrders(t, rows).map(requestLabel).join(', '),
          ]),
        },
      ]);
    } catch {
      setError('No se pudo exportar el pronóstico');
    }
  };

  const input = (key: string, label: string, options: { type?: string; required?: boolean; description?: string; list?: string } = {}) => (
    <TextInput
      label={label}
      type={options.type ?? 'text'}
      required={options.required}
      description={options.description}
      value={form[key] ?? ''}
      onChange={(e) => set(key, e.currentTarget.value)}
      min={options.type === 'number' ? 0 : undefined}
      step={options.type === 'number' ? 'any' : undefined}
      list={options.list}
    />
  );

  const selectedMolecule = data.molecules.find((m) => String(m.id) === form.moleculeId);

  return (
    <Stack gap='md'>
      {!data.installed ? (
        <Alert color='yellow' icon={<IconAlertCircle size={16} />}>
          El registro de moléculas y licitaciones aún no está instalado en la base de pruebas. Se muestran solo las órdenes de compra.
        </Alert>
      ) : null}
      {truncated ? (
        <Alert color='blue' icon={<IconInfoCircle size={16} />}>
          El pronóstico usa las 500 aclaraciones más recientes.
        </Alert>
      ) : null}

      <Card withBorder>
        <Group justify='space-between' align='flex-end'>
          <Group align='flex-end'>
            <TextInput type='month' label='Mes' value={month} onChange={(e) => setMonth(e.currentTarget.value)} />
            <Select label='País' placeholder='Todos' clearable searchable data={countries} value={country} onChange={setCountry} />
            {month || country ? (
              <Button
                variant='subtle'
                onClick={() => {
                  setMonth('');
                  setCountry(null);
                }}
              >
                Limpiar filtros
              </Button>
            ) : null}
          </Group>
          <Group>
            <Button variant='default' leftSection={<IconDownload size={16} />} onClick={() => void download()} disabled={!forecast.months.length && !data.tenders.length}>
              Exportar a Excel
            </Button>
            {data.canEdit ? (
              <Button
                leftSection={<IconPlus size={16} />}
                onClick={() => openEditor('tender', { status: 'published', month, probability: '' })}
              >
                Nueva licitación
              </Button>
            ) : null}
          </Group>
        </Group>
        <Text size='sm' c='dimmed' mt='sm'>
          El pronóstico esperado suma las cantidades confirmadas y la cantidad de cada licitación pendiente multiplicada por su probabilidad. El escenario bajo
          incluye solo lo confirmado y el alto suma todas las licitaciones pendientes. Las órdenes canceladas y los borradores se excluyen.
        </Text>
        {country ? (
          <Text size='sm' c='dimmed' mt={4}>
            El inventario registrado corresponde a toda la molécula, para todos los países.
          </Text>
        ) : null}
      </Card>

      {forecast.warnings.length ? (
        <Alert color='yellow' icon={<IconAlertCircle size={16} />} title='Datos por revisar'>
          {forecast.warnings.map((w) => (
            <Text key={w} size='sm'>
              {w}
            </Text>
          ))}
        </Alert>
      ) : null}

      <Card withBorder>
        <Title order={4} mb='xs'>
          Resumen por molécula
        </Title>
        {forecast.totals.length ? (
          <Table.ScrollContainer minWidth={1000}>
            <Table striped verticalSpacing='xs'>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Molécula o artículo</Table.Th>
                  <Table.Th>Unidad</Table.Th>
                  <Table.Th>Confirmado</Table.Th>
                  <Table.Th>Estimado</Table.Th>
                  <Table.Th>Esperado</Table.Th>
                  <Table.Th>Alto</Table.Th>
                  <Table.Th>Inventario</Table.Th>
                  <Table.Th>En producción</Table.Th>
                  <Table.Th>Faltante</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {forecast.totals.map((t) => (
                  <Table.Tr key={t.groupKey}>
                    <Table.Td>
                      <Text size='sm' fw={600}>
                        {t.name}
                      </Text>
                      {!t.mapped ? (
                        <Text size='xs' c='dimmed'>
                          Sin molécula asociada
                        </Text>
                      ) : null}
                    </Table.Td>
                    <Table.Td>{unitLabel(t.unit)}</Table.Td>
                    <Table.Td>{displayNumber(t.confirmed)}</Table.Td>
                    <Table.Td>{displayNumber(t.estimated)}</Table.Td>
                    <Table.Td fw={700}>{displayNumber(t.expected)}</Table.Td>
                    <Table.Td>{displayNumber(t.high)}</Table.Td>
                    <Table.Td>{displayNumber(t.inventory)}</Table.Td>
                    <Table.Td>{displayNumber(t.inProduction)}</Table.Td>
                    <Table.Td>{displayNumber(t.shortage)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        ) : (
          <Text size='sm' c='dimmed'>
            No hay demanda para los filtros seleccionados. Registre una aclaración o una licitación.
          </Text>
        )}
        {forecast.totals.length ? (
          <Text size='xs' c='dimmed' mt='sm'>
            El faltante resta el inventario y la producción en curso una sola vez sobre el periodo seleccionado. Las órdenes resueltas
            se conservan como demanda de su mes.
          </Text>
        ) : null}
      </Card>

      <Card withBorder>
        <Title order={4} mb='xs'>
          Pronóstico por mes
        </Title>
        {forecast.months.length ? (
          <Table.ScrollContainer minWidth={800}>
            <Table highlightOnHover verticalSpacing='xs'>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Mes</Table.Th>
                  <Table.Th>Molécula o artículo</Table.Th>
                  <Table.Th>Unidad</Table.Th>
                  <Table.Th>Confirmado</Table.Th>
                  <Table.Th>Estimado</Table.Th>
                  <Table.Th>Esperado</Table.Th>
                  <Table.Th>Alto</Table.Th>
                  <Table.Th>Origen</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {forecast.months.map((m) => (
                  <Fragment key={m.key}>
                    <Table.Tr>
                      <Table.Td>{m.month || 'Sin fecha'}</Table.Td>
                      <Table.Td>{m.name}</Table.Td>
                      <Table.Td>{unitLabel(m.unit)}</Table.Td>
                      <Table.Td>{displayNumber(m.confirmed)}</Table.Td>
                      <Table.Td>{displayNumber(m.estimated)}</Table.Td>
                      <Table.Td fw={700}>{displayNumber(m.expected)}</Table.Td>
                      <Table.Td>{displayNumber(m.high)}</Table.Td>
                      <Table.Td>
                        <Button size='compact-xs' variant='subtle' onClick={() => setExpanded(expanded === m.key ? null : m.key)}>
                          {expanded === m.key ? 'Ocultar' : `Ver (${m.entries.length})`}
                        </Button>
                      </Table.Td>
                    </Table.Tr>
                    {expanded === m.key
                      ? m.entries.map((e) => (
                          <Table.Tr key={e.key}>
                            <Table.Td />
                            <Table.Td colSpan={2}>
                              {e.requestId != null ? (
                                <Anchor component='button' type='button' size='sm' onClick={() => onOpen(e.requestId!)}>
                                  {e.source}
                                </Anchor>
                              ) : (
                                <Text size='sm'>{e.source}</Text>
                              )}
                              <Text size='xs' c='dimmed'>
                                {e.country}
                              </Text>
                            </Table.Td>
                            <Table.Td>{displayNumber(e.confirmed)}</Table.Td>
                            <Table.Td>{displayNumber(e.estimated)}</Table.Td>
                            <Table.Td>{displayNumber(e.confirmed + e.estimated)}</Table.Td>
                            <Table.Td>{displayNumber(e.confirmed + e.pending)}</Table.Td>
                            <Table.Td />
                          </Table.Tr>
                        ))
                      : null}
                  </Fragment>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        ) : (
          <Text size='sm' c='dimmed'>
            No hay datos mensuales.
          </Text>
        )}
      </Card>

      <Card withBorder>
        <Title order={4} mb='xs'>
          Licitaciones
        </Title>
        <Text size='sm' c='dimmed' mb='sm'>
          Cuando una aclaración registra el mismo número de licitación y artículo, o se vincula manualmente, se cuenta la orden de compra
          y la licitación deja de sumarse.
        </Text>
        {data.tenders.length ? (
          <Table.ScrollContainer minWidth={1000}>
            <Table striped verticalSpacing='xs'>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Licitación</Table.Th>
                  <Table.Th>Cliente / país</Table.Th>
                  <Table.Th>Artículo</Table.Th>
                  <Table.Th>Cantidad</Table.Th>
                  <Table.Th>Mes</Table.Th>
                  <Table.Th>Estado</Table.Th>
                  <Table.Th>Probabilidad</Table.Th>
                  <Table.Th>Orden vinculada</Table.Th>
                  {data.canEdit ? <Table.Th /> : null}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.tenders
                  .filter((t) => (!month || t.month === month) && (!country || t.country === country))
                  .map((t) => {
                    const linked = replacingOrders(t, rows);
                    return (
                      <Table.Tr key={t.id}>
                        <Table.Td>{t.tenderNumber}</Table.Td>
                        <Table.Td>
                          {t.customer}
                          <Text size='xs' c='dimmed'>
                            {t.country}
                          </Text>
                        </Table.Td>
                        <Table.Td>{t.itemCode}</Table.Td>
                        <Table.Td>{displayNumber(t.quantity)}</Table.Td>
                        <Table.Td>{t.month}</Table.Td>
                        <Table.Td>
                          <TenderBadge status={t.status} />
                        </Table.Td>
                        <Table.Td>
                          {t.status === 'won'
                            ? '100 %'
                            : t.status === 'lost' || t.status === 'cancelled'
                              ? '0 %'
                              : t.probability != null
                                ? `${displayNumber(t.probability)} %`
                                : historical != null
                                  ? `${displayNumber(historical)} % (histórico)`
                                  : 'Sin definir'}
                        </Table.Td>
                        <Table.Td>
                          {linked.length
                            ? linked.map((r) => (
                                <div key={r.id}>
                                  <Anchor component='button' type='button' size='sm' onClick={() => onOpen(r.id)}>
                                    {requestLabel(r)}
                                  </Anchor>
                                </div>
                              ))
                            : '—'}
                        </Table.Td>
                        {data.canEdit ? (
                          <Table.Td>
                            <Button size='compact-xs' variant='default' leftSection={<IconEdit size={12} />} onClick={() => editTender(t)}>
                              Editar
                            </Button>
                          </Table.Td>
                        ) : null}
                      </Table.Tr>
                    );
                  })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        ) : (
          <Text size='sm' c='dimmed'>
            Aún no hay licitaciones registradas.
          </Text>
        )}
      </Card>

      <Card withBorder>
        <Group justify='space-between' mb='xs'>
          <Title order={4}>Moléculas y artículos</Title>
          {data.canEdit ? (
            <Group gap='xs'>
              <Button
                size='xs'
                variant='default'
                leftSection={<IconPlus size={14} />}
                onClick={() => openEditor('molecule', { unit: 'g', inventory: '0', inProduction: '0' })}
              >
                Nueva molécula
              </Button>
              <Button
                size='xs'
                variant='default'
                leftSection={<IconPlus size={14} />}
                disabled={!data.molecules.length}
                onClick={() => openEditor('item')}
              >
                Asociar artículo
              </Button>
            </Group>
          ) : null}
        </Group>
        {data.molecules.length ? (
          <Table.ScrollContainer minWidth={750}>
            <Table verticalSpacing='xs'>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Molécula</Table.Th>
                  <Table.Th>Unidad</Table.Th>
                  <Table.Th>Inventario</Table.Th>
                  <Table.Th>En producción</Table.Th>
                  <Table.Th>Artículos</Table.Th>
                  {data.canEdit ? <Table.Th /> : null}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.molecules.map((m) => (
                  <Table.Tr key={m.id}>
                    <Table.Td fw={600}>{m.name}</Table.Td>
                    <Table.Td>{unitLabel(m.unit)}</Table.Td>
                    <Table.Td>{displayNumber(m.inventory)}</Table.Td>
                    <Table.Td>{displayNumber(m.inProduction)}</Table.Td>
                    <Table.Td>
                      <Stack gap={2} align='flex-start'>
                        {data.items
                          .filter((i) => i.moleculeId === m.id)
                          .map((i) =>
                            data.canEdit ? (
                              <Anchor
                                key={i.itemCode}
                                component='button'
                                type='button'
                                size='sm'
                                onClick={() =>
                                  openEditor('item', {
                                    itemCode: i.itemCode,
                                    moleculeId: String(m.id),
                                    contentPerUnit: String(i.contentPerUnit),
                                    existing: '1',
                                  })
                                }
                              >
                                {i.itemCode}: {displayNumber(i.contentPerUnit)} {unitLabel(m.unit)} por unidad
                              </Anchor>
                            ) : (
                              <Text key={i.itemCode} size='sm'>
                                {i.itemCode}: {displayNumber(i.contentPerUnit)} {unitLabel(m.unit)} por unidad
                              </Text>
                            )
                          )}
                      </Stack>
                    </Table.Td>
                    {data.canEdit ? (
                      <Table.Td>
                        <Button size='compact-xs' variant='default' leftSection={<IconEdit size={12} />} onClick={() => editMolecule(m)}>
                          Editar
                        </Button>
                      </Table.Td>
                    ) : null}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        ) : (
          <Text size='sm' c='dimmed'>
            Registre las moléculas y asocie los artículos para agrupar productos diferentes en una misma unidad.
          </Text>
        )}
      </Card>

      {data.history.length ? (
        <Accordion variant='separated' radius='md'>
          <Accordion.Item value='history'>
            <Accordion.Control>Últimos cambios del pronóstico</Accordion.Control>
            <Accordion.Panel>
              <Stack gap={6}>
                {data.history.map((h) => (
                  <Text key={h.id} size='sm'>
                    <b>{new Date(h.changedAt).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}</b> · {h.changedBy} ·{' '}
                    {historyText(h.payload)}
                  </Text>
                ))}
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      ) : null}

      <Modal
        opened={editor !== null}
        onClose={() => {
          if (!saving) setEditor(null);
        }}
        title={
          editor === 'molecule'
            ? form.id
              ? 'Editar molécula'
              : 'Nueva molécula'
            : editor === 'item'
              ? 'Asociar artículo a una molécula'
              : form.id
                ? 'Editar licitación'
                : 'Nueva licitación'
        }
        size='lg'
      >
        <Stack gap='sm'>
          <datalist id='clarification-known-items'>
            {knownItems.map((i) => (
              <option key={i.value} value={i.value}>
                {i.label}
              </option>
            ))}
          </datalist>
          {editor === 'molecule' ? (
            <>
              {input('name', 'Molécula', { required: true })}
              <Select
                label='Unidad del pronóstico'
                data={UNITS}
                value={form.unit ?? 'g'}
                onChange={(v) => set('unit', v ?? 'g')}
                allowDeselect={false}
                required
              />
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                {input('inventory', 'Inventario disponible', { type: 'number', required: true })}
                {input('inProduction', 'Producción en curso', { type: 'number', required: true })}
              </SimpleGrid>
            </>
          ) : null}
          {editor === 'item' ? (
            <>
              <TextInput
                label='Código del artículo (SAP)'
                required
                list='clarification-known-items'
                value={form.itemCode ?? ''}
                readOnly={form.existing === '1'}
                onChange={(e) => set('itemCode', e.currentTarget.value)}
              />
              <Select
                label='Molécula'
                required
                searchable
                data={data.molecules.map((m) => ({ value: String(m.id), label: m.name }))}
                value={form.moleculeId ?? null}
                onChange={(v) => set('moleculeId', v ?? '')}
              />
              {input('contentPerUnit', `Contenido por unidad primaria${selectedMolecule ? ` (${unitLabel(selectedMolecule.unit)})` : ''}`, {
                type: 'number',
                required: true,
                description: 'Ejemplo: si cada unidad contiene 500 mg y la molécula se mide en gramos, escriba 0,5.',
              })}
              {form.existing !== '1' && form.itemCode && data.items.some((i) => i.itemCode === itemKey(form.itemCode)) ? (
                <Alert color='yellow' icon={<IconAlertCircle size={16} />}>
                  Este artículo ya está asociado. Al guardar se actualizará su asociación.
                </Alert>
              ) : null}
            </>
          ) : null}
          {editor === 'tender' ? (
            <>
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                {input('tenderNumber', 'No. de licitación', { required: true })}
                {input('customer', 'Cliente', { required: true })}
                {input('country', 'País', { required: true })}
                {input('itemCode', 'Código del artículo (SAP)', { required: true, list: 'clarification-known-items' })}
                {input('quantity', 'Cantidad (unidades primarias)', { type: 'number', required: true })}
                {input('month', 'Mes esperado de despacho', { type: 'month', required: true })}
                <Select
                  label='Estado'
                  required
                  allowDeselect={false}
                  data={TENDER_STATUSES.map((s) => ({ value: s, label: TENDER_STATUS_LABELS[s] }))}
                  value={form.status ?? 'published'}
                  onChange={(v) => set('status', v ?? 'published')}
                />
                {input('probability', 'Probabilidad de ganar (%)', {
                  type: 'number',
                  description:
                    historical != null
                      ? `Si queda vacía, se usa el histórico: ${displayNumber(historical)} %.`
                      : 'Obligatoria para licitaciones pendientes mientras no haya historial.',
                })}
              </SimpleGrid>
              <Select
                label='Aclaración vinculada'
                description='Opcional. Vincúlela cuando llegue la orden de compra para no contar dos veces la misma cantidad.'
                clearable
                searchable
                placeholder='Sin vínculo manual'
                data={rows.filter(isActiveOrder).map((r) => ({
                  value: String(r.id),
                  label: `${requestLabel(r)} · OC ${r.po || 'sin número'} · ${r.customer}`,
                }))}
                value={form.linkedRequestId || null}
                onChange={(v) => set('linkedRequestId', v ?? '')}
              />
              <Textarea
                label='Observaciones o motivo del cambio'
                maxLength={1000}
                value={form.notes ?? ''}
                onChange={(e) => set('notes', e.currentTarget.value)}
              />
            </>
          ) : null}
          {saveError ? (
            <Alert color='red' icon={<IconAlertCircle size={16} />}>
              {saveError}
            </Alert>
          ) : null}
          <Group justify='flex-end'>
            <Button variant='default' disabled={saving} onClick={() => setEditor(null)}>
              Cancelar
            </Button>
            <Button onClick={() => void save()} loading={saving}>
              Guardar
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
