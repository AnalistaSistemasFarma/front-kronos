'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  NumberInput,
  Paper,
  Progress,
  ScrollArea,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCoin,
  IconDeviceFloppy,
  IconEdit,
  IconNetwork,
  IconPlus,
  IconPrinter,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import type { ItAssetListItem } from '../../lib/it-dashboard/db';
import {
  PORT_STATUSES,
  SUPPLY_ITEMS,
  WARRANTY_BADGE,
  addMonths,
  computeDepreciation,
  defaultUsefulLifeMonths,
  defaultWarrantyMonths,
  portOccupation,
  portStatusColor,
  portStatusLabel,
  supplyLabel,
  warrantyStatus,
  type PortInput,
} from '../../lib/it-dashboard/hardwareExtras';
import type { PortRow, SupplyRow } from '../../lib/it-dashboard/hardwareExtrasDb';
import { formatDate, formatMoney, formatNumber, text } from './assetFormat';

const todayBogota = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

function Header({ icon, title, right }: { icon: ReactNode; title: string; right?: ReactNode }) {
  return (
    <Group justify='space-between' wrap='wrap'>
      <Group gap='xs'>
        <ThemeIcon variant='light' size='sm' radius='md'>
          {icon}
        </ThemeIcon>
        <Title order={6}>{title}</Title>
      </Group>
      {right}
    </Group>
  );
}

function KeyValue({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Stack gap={0}>
      <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
        {label}
      </Text>
      <Text size='sm' component='div'>
        {value}
      </Text>
    </Stack>
  );
}

/** Small fetch helper for /api/it-dashboard/assets/[id]/hardware. */
function useHardwareApi<T>(assetId: number, section: string, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/api/it-dashboard/assets/${assetId}/hardware?section=${section}`;

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    fetch(base, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error ?? 'No se pudo cargar la información.');
        if (!cancelled) setData(j[key] as T);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
      });
    return () => {
      cancelled = true;
    };
  }, [base, key]);

  const call = useCallback(
    async (method: 'POST' | 'PUT' | 'DELETE', body?: unknown, item?: number, extraQuery?: string) => {
      setBusy(true);
      setError(null);
      try {
        const url = `${item ? `${base}&item=${item}` : base}${extraQuery ? `&${extraQuery}` : ''}`;
        const r = await fetch(url, {
          method,
          headers: body ? { 'Content-Type': 'application/json' } : undefined,
          body: body ? JSON.stringify(body) : undefined,
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error ?? 'No se pudo guardar.');
        setData(j[key] as T);
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [base, key]
  );

  return { data, error, busy, call, setError };
}

/* ------------------------------------------------------------------ */
/* Depreciation and warranty (every asset)                             */
/* ------------------------------------------------------------------ */

type Extra = { usefulLifeMonths: number | null; warrantyMonths: number | null; updatedBy: string | null };

export function FinancePanel({ asset }: { asset: ItAssetListItem }) {
  const { data, error, busy, call } = useHardwareApi<Extra>(asset.id, 'extra', 'extra');
  const [editing, setEditing] = useState(false);
  const [life, setLife] = useState<number | string>('');
  const [warranty, setWarranty] = useState<number | string>('');

  const today = todayBogota();
  const purchase = asset.purchaseDate ? new Date(asset.purchaseDate).toISOString().slice(0, 10) : '';
  const defaultLife = defaultUsefulLifeMonths(asset.type);
  const ruleWarranty = defaultWarrantyMonths(asset.model, asset.name);
  const lifeMonths = data?.usefulLifeMonths ?? defaultLife;
  const warrantyMonths = data?.warrantyMonths ?? ruleWarranty;
  const cost = asset.cost == null ? null : Number(asset.cost);
  const dep = computeDepreciation(cost, purchase, lifeMonths, today);
  const warrantyEnd = purchase && warrantyMonths != null ? addMonths(purchase, warrantyMonths) : null;
  const wState = warrantyStatus(warrantyEnd, today);
  const wColor = WARRANTY_BADGE[wState].color;
  const wLabel = WARRANTY_BADGE[wState].label;

  const save = async () => {
    const ok = await call('PUT', {
      usefulLifeMonths: life === '' ? null : life,
      warrantyMonths: warranty === '' ? null : warranty,
    });
    if (ok) setEditing(false);
  };

  return (
    <Paper withBorder radius='md' p='md'>
      <Stack gap='sm'>
        <Header
          icon={<IconCoin size={14} />}
          title='Depreciación y garantía'
          right={
            !editing && data ? (
              <Button
                size='xs'
                variant='light'
                leftSection={<IconEdit size={14} />}
                onClick={() => {
                  setLife(data.usefulLifeMonths ?? '');
                  setWarranty(data.warrantyMonths ?? '');
                  setEditing(true);
                }}
              >
                Parametrizar
              </Button>
            ) : null
          }
        />
        {error ? (
          <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light'>
            {error}
          </Alert>
        ) : null}
        {!data ? (
          error ? null : <Skeleton height={60} />
        ) : editing ? (
          <Stack gap='xs'>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
              <NumberInput
                size='xs'
                label='Vida útil (meses)'
                description={`Vacío = ${defaultLife} meses (valor por tipo)`}
                min={1}
                max={360}
                allowDecimal={false}
                value={life}
                onChange={setLife}
              />
              <NumberInput
                size='xs'
                label='Garantía (meses)'
                description={ruleWarranty != null ? `Vacío = ${ruleWarranty} meses (regla por referencia)` : 'Vacío = sin garantía registrada'}
                min={0}
                max={240}
                allowDecimal={false}
                value={warranty}
                onChange={setWarranty}
              />
            </SimpleGrid>
            <Group justify='flex-end' gap='xs'>
              <Button size='xs' variant='default' leftSection={<IconX size={14} />} onClick={() => setEditing(false)} disabled={busy}>
                Cancelar
              </Button>
              <Button size='xs' leftSection={<IconDeviceFloppy size={14} />} onClick={() => void save()} loading={busy}>
                Guardar
              </Button>
            </Group>
          </Stack>
        ) : (
          <Stack gap='sm'>
            {dep ? (
              <>
                <SimpleGrid cols={{ base: 2, sm: 4 }} spacing='sm'>
                  <KeyValue label='Costo' value={formatMoney(dep.cost)} />
                  <KeyValue label='Vida útil' value={`${dep.lifeMonths} meses`} />
                  <KeyValue label='Depreciación mensual' value={formatMoney(dep.monthly)} />
                  <KeyValue label='Valor actual' value={<Text fw={700}>{formatMoney(dep.bookValue)}</Text>} />
                </SimpleGrid>
                <Stack gap={2}>
                  <Progress value={dep.percent} color={dep.percent >= 100 ? 'red' : 'blue'} size='md' radius='xl' />
                  <Text size='xs' c='dimmed'>
                    {`${dep.elapsedMonths} de ${dep.lifeMonths} meses · depreciado ${formatMoney(dep.accumulated)} (${dep.percent.toLocaleString('es-CO')} %) · se deprecia por completo el ${formatDate(dep.endDate)}`}
                  </Text>
                </Stack>
              </>
            ) : (
              <Text size='sm' c='dimmed'>
                Para calcular la depreciación el activo necesita costo y fecha de compra en el módulo Activos.
              </Text>
            )}
            <Group gap='xs'>
              <Text size='sm'>Garantía:</Text>
              <Badge variant='light' color={wColor}>
                {wLabel}
              </Badge>
              <Text size='sm' c='dimmed'>
                {warrantyMonths != null
                  ? `${warrantyMonths} meses${warrantyEnd ? ` · hasta el ${formatDate(warrantyEnd)}` : ' · falta la fecha de compra'}`
                  : 'Registre los meses con «Parametrizar»'}
              </Text>
            </Group>
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}

/* ------------------------------------------------------------------ */
/* Toner and cartridge purchases (printers)                            */
/* ------------------------------------------------------------------ */

export function SuppliesPanel({ assetId }: { assetId: number }) {
  const { data, error, busy, call } = useHardwareApi<SupplyRow[]>(assetId, 'supplies', 'supplies');
  const empty = { purchaseDate: todayBogota(), item: 'toner', reference: '', quantity: 1 as number | string, cost: '' as number | string, provider: '', notes: '' };
  const [form, setForm] = useState(empty);
  const [open, setOpen] = useState(false);
  const total = (data ?? []).reduce((s, r) => s + (r.cost ?? 0), 0);

  const save = async () => {
    const ok = await call('POST', { ...form, cost: form.cost === '' ? null : form.cost });
    if (ok) {
      setForm(empty);
      setOpen(false);
    }
  };

  return (
    <Paper withBorder radius='md' p='md'>
      <Stack gap='sm'>
        <Header
          icon={<IconPrinter size={14} />}
          title='Compras de tóner y cartuchos'
          right={
            !open ? (
              <Button size='xs' leftSection={<IconPlus size={14} />} onClick={() => setOpen(true)}>
                Registrar compra
              </Button>
            ) : null
          }
        />
        {error ? (
          <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light'>
            {error}
          </Alert>
        ) : null}
        {open ? (
          <Paper withBorder radius='md' p='sm' bg='var(--mantine-color-default-hover)'>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing='sm'>
              <TextInput size='xs' type='date' label='Fecha de compra' required value={form.purchaseDate} onChange={(e) => setForm({ ...form, purchaseDate: e.currentTarget.value })} />
              <Select
                size='xs'
                label='Insumo'
                data={SUPPLY_ITEMS.map((s) => ({ value: s.value, label: s.label }))}
                value={form.item}
                onChange={(v) => setForm({ ...form, item: v ?? 'toner' })}
                allowDeselect={false}
                comboboxProps={{ zIndex: 600, withinPortal: true }}
              />
              <TextInput size='xs' label='Referencia' placeholder='HP 26A, Canon 045…' value={form.reference} onChange={(e) => setForm({ ...form, reference: e.currentTarget.value })} />
              <NumberInput size='xs' label='Cantidad' min={1} allowDecimal={false} value={form.quantity} onChange={(v) => setForm({ ...form, quantity: v })} />
              <NumberInput size='xs' label='Costo total' min={0} prefix='$ ' thousandSeparator='.' decimalSeparator=',' value={form.cost} onChange={(v) => setForm({ ...form, cost: v })} />
              <TextInput size='xs' label='Proveedor' value={form.provider} onChange={(e) => setForm({ ...form, provider: e.currentTarget.value })} />
            </SimpleGrid>
            <Group justify='flex-end' gap='xs' mt='sm'>
              <Button size='xs' variant='default' onClick={() => setOpen(false)} disabled={busy}>
                Cancelar
              </Button>
              <Button size='xs' leftSection={<IconDeviceFloppy size={14} />} onClick={() => void save()} loading={busy}>
                Registrar
              </Button>
            </Group>
          </Paper>
        ) : null}
        {!data ? (
          error ? null : <Skeleton height={50} />
        ) : data.length === 0 ? (
          <Text size='sm' c='dimmed'>
            Aún no hay compras registradas para esta impresora.
          </Text>
        ) : (
          <>
            <Text size='xs' c='dimmed'>{`${data.length} compra(s) · total ${formatMoney(total)} · última el ${formatDate(data[0].purchaseDate)}`}</Text>
            <ScrollArea.Autosize mah={240} type='auto'>
              <Table striped withTableBorder fz='sm' miw={620}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Fecha</Table.Th>
                    <Table.Th>Insumo</Table.Th>
                    <Table.Th>Referencia</Table.Th>
                    <Table.Th ta='right'>Cant.</Table.Th>
                    <Table.Th ta='right'>Costo</Table.Th>
                    <Table.Th>Proveedor</Table.Th>
                    <Table.Th>Registró</Table.Th>
                    <Table.Th aria-label='Acciones' />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.map((r) => (
                    <Table.Tr key={r.id}>
                      <Table.Td>{formatDate(r.purchaseDate)}</Table.Td>
                      <Table.Td>{supplyLabel(r.item)}</Table.Td>
                      <Table.Td>{text(r.reference)}</Table.Td>
                      <Table.Td ta='right'>{formatNumber(r.quantity)}</Table.Td>
                      <Table.Td ta='right'>{r.cost == null ? '—' : formatMoney(r.cost)}</Table.Td>
                      <Table.Td>{text(r.provider)}</Table.Td>
                      <Table.Td>{text(r.createdBy)}</Table.Td>
                      <Table.Td>
                        <ActionIcon
                          size='sm'
                          variant='subtle'
                          color='red'
                          aria-label='Eliminar compra'
                          onClick={() => {
                            if (window.confirm('¿Eliminar esta compra del historial?')) void call('DELETE', undefined, r.id);
                          }}
                        >
                          <IconTrash size={14} />
                        </ActionIcon>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea.Autosize>
          </>
        )}
      </Stack>
    </Paper>
  );
}

/* ------------------------------------------------------------------ */
/* Ports and occupation (switch, DVR)                                  */
/* ------------------------------------------------------------------ */

const EMPTY_PORT: PortInput = { portNumber: '', connectedTo: '', vlan: '', status: 'ocupado', notes: '' };

export function PortsPanel({ assetId }: { assetId: number }) {
  const { data, error, busy, call } = useHardwareApi<PortRow[]>(assetId, 'ports', 'ports');
  const [editing, setEditing] = useState<'new' | number | null>(null);
  const [form, setForm] = useState<PortInput>(EMPTY_PORT);
  const [generate, setGenerate] = useState<number | string>(24);
  const occ = portOccupation(data ?? []);

  const save = async () => {
    const ok = editing === 'new' ? await call('POST', form) : await call('PUT', form, editing as number);
    if (ok) setEditing(null);
  };

  return (
    <Paper withBorder radius='md' p='md'>
      <Stack gap='sm'>
        <Header
          icon={<IconNetwork size={14} />}
          title='Puertos y ocupación'
          right={
            editing == null ? (
              <Group gap='xs'>
                {data && data.length ? (
                  <Button
                    size='xs'
                    variant='light'
                    color='red'
                    leftSection={<IconTrash size={14} />}
                    loading={busy}
                    onClick={() => {
                      if (window.confirm(`¿Eliminar los ${data.length} puertos de este equipo? Esta acción no se puede deshacer.`)) {
                        void call('DELETE', undefined, undefined, 'all=1');
                      }
                    }}
                  >
                    Eliminar todos
                  </Button>
                ) : null}
                <Button
                  size='xs'
                  leftSection={<IconPlus size={14} />}
                  onClick={() => {
                    setForm(EMPTY_PORT);
                    setEditing('new');
                  }}
                >
                  Agregar puerto
                </Button>
              </Group>
            ) : null
          }
        />
        {error ? (
          <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light'>
            {error}
          </Alert>
        ) : null}

        {data && data.length ? (
          <Stack gap={2}>
            <Group gap='xs'>
              <Text size='sm' fw={600}>{`Ocupación ${occ.percent.toLocaleString('es-CO')} %`}</Text>
              <Text size='xs' c='dimmed'>{`${occ.used} ocupados · ${occ.free} libres · ${occ.damaged} dañados · ${occ.total} en total`}</Text>
            </Group>
            <Progress value={occ.percent} color={occ.percent >= 90 ? 'red' : occ.percent >= 70 ? 'orange' : 'teal'} size='md' radius='xl' />
          </Stack>
        ) : null}

        {editing != null ? (
          <Paper withBorder radius='md' p='sm' bg='var(--mantine-color-default-hover)'>
            <SimpleGrid cols={{ base: 1, sm: 4 }} spacing='sm'>
              <TextInput size='xs' label='Puerto' required placeholder='1, Gi0/1, CH-03…' value={form.portNumber} onChange={(e) => setForm({ ...form, portNumber: e.currentTarget.value })} />
              <TextInput size='xs' label='Conectado a' placeholder='Equipo, cámara, toma…' value={form.connectedTo} onChange={(e) => setForm({ ...form, connectedTo: e.currentTarget.value })} />
              <TextInput size='xs' label='VLAN' value={form.vlan} onChange={(e) => setForm({ ...form, vlan: e.currentTarget.value })} />
              <Select
                size='xs'
                label='Estado'
                data={PORT_STATUSES.map((s) => ({ value: s.value, label: s.label }))}
                value={form.status}
                onChange={(v) => setForm({ ...form, status: v ?? 'libre' })}
                allowDeselect={false}
                comboboxProps={{ zIndex: 600, withinPortal: true }}
              />
            </SimpleGrid>
            <TextInput size='xs' mt='xs' label='Observación' value={form.notes} onChange={(e) => setForm({ ...form, notes: e.currentTarget.value })} />
            <Group justify='flex-end' gap='xs' mt='sm'>
              <Button size='xs' variant='default' onClick={() => setEditing(null)} disabled={busy}>
                Cancelar
              </Button>
              <Button size='xs' leftSection={<IconDeviceFloppy size={14} />} onClick={() => void save()} loading={busy}>
                Guardar
              </Button>
            </Group>
          </Paper>
        ) : null}

        {!data ? (
          error ? null : <Skeleton height={50} />
        ) : data.length === 0 ? (
          <Group gap='xs' align='flex-end'>
            <Text size='sm' c='dimmed'>
              Aún no hay puertos. Puede crearlos de una vez:
            </Text>
            <NumberInput size='xs' w={90} min={1} max={96} allowDecimal={false} value={generate} onChange={setGenerate} aria-label='Número de puertos' />
            <Button size='xs' variant='light' loading={busy} onClick={() => void call('POST', { generate: Number(generate) })}>
              Crear puertos
            </Button>
          </Group>
        ) : (
          <ScrollArea.Autosize mah={300} type='auto'>
            <Table striped withTableBorder fz='sm' miw={560}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Puerto</Table.Th>
                  <Table.Th>Estado</Table.Th>
                  <Table.Th>Conectado a</Table.Th>
                  <Table.Th>VLAN</Table.Th>
                  <Table.Th>Observación</Table.Th>
                  <Table.Th aria-label='Acciones' />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.map((p) => (
                  <Table.Tr key={p.id}>
                    <Table.Td fw={600}>{p.portNumber}</Table.Td>
                    <Table.Td>
                      <Badge size='sm' variant='light' color={portStatusColor(p.status)}>
                        {portStatusLabel(p.status)}
                      </Badge>
                    </Table.Td>
                    <Table.Td>{text(p.connectedTo)}</Table.Td>
                    <Table.Td>{text(p.vlan)}</Table.Td>
                    <Table.Td>{text(p.notes)}</Table.Td>
                    <Table.Td>
                      <Group gap={2} wrap='nowrap'>
                        <Tooltip label='Editar' withArrow>
                          <ActionIcon
                            size='sm'
                            variant='subtle'
                            aria-label={`Editar puerto ${p.portNumber}`}
                            onClick={() => {
                              setForm({ portNumber: p.portNumber, connectedTo: p.connectedTo, vlan: p.vlan, status: p.status, notes: p.notes });
                              setEditing(p.id);
                            }}
                          >
                            <IconEdit size={14} />
                          </ActionIcon>
                        </Tooltip>
                        <ActionIcon
                          size='sm'
                          variant='subtle'
                          color='red'
                          aria-label={`Eliminar puerto ${p.portNumber}`}
                          onClick={() => {
                            if (window.confirm(`¿Eliminar el puerto ${p.portNumber}?`)) void call('DELETE', undefined, p.id);
                          }}
                        >
                          <IconTrash size={14} />
                        </ActionIcon>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea.Autosize>
        )}
      </Stack>
    </Paper>
  );
}
