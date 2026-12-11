'use client';

/**
 * "Catálogo de datos" (2026-12-10): approved SQL views that feed "Mis tableros" without code.
 * An administrator registers a view of an allowlisted read-only connection, describes its fields
 * (dimension or measure, aggregations, sensitivity, format, drill levels), the row rules applied
 * with the identity of whoever opens a dashboard, who may use the source, and tests it with
 * "Ver como usuario". Everything is validated on the server against the real view columns.
 * Access: subprocess /process/data-catalog (checked by /api/data-catalog).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  Modal,
  MultiSelect,
  NumberInput,
  Select,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { IconDatabase, IconEye, IconHistory, IconLock, IconPlus, IconRefresh, IconTrash, IconUsers } from '@tabler/icons-react';

type Agg = 'sum' | 'avg' | 'count' | 'min' | 'max' | 'median';

interface Field {
  columnName: string | null;
  derivation: string | null;
  key: string;
  label: string;
  kind: 'dimension' | 'measure';
  dataType: 'text' | 'number' | 'date' | 'bool';
  allowedAggs: Agg[];
  defaultAgg: Agg | null;
  sensitivity: 'normal' | 'sensitive' | 'blocked';
  filterable: boolean;
  groupable: boolean;
  list: boolean;
  hierarchies: Array<{ key: string; level: number }>;
  format: 'money' | 'number' | 'percent' | 'date' | 'text' | 'count';
  sortOrder: number;
}

interface Rule {
  type: 'all' | 'company' | 'user_column' | 'department' | 'fixed';
  key: string | null;
  columnName: string | null;
  mapping: { companies?: number[]; list?: boolean; values?: Array<string | number> };
}

interface AccessRow {
  companyId: number | null;
  departmentId: number | null;
  subprocessId: number | null;
  userRole: string | null;
  userId: string | null;
  canViewSensitive: boolean;
  note: string | null;
}

interface SourceSummary {
  id: number;
  key: string;
  label: string;
  active: boolean;
  connection: string;
  object: string;
  version: number;
  overrideCode: boolean;
  hasCodeSource: boolean;
  servedBy: 'catalog' | 'code' | 'none';
  errors: string[];
  warnings: string[];
}

interface Connection {
  key: string;
  label: string;
  available: boolean;
  readOnlyLogin: boolean;
}

interface Derivation {
  key: string;
  label: string;
  kind: string;
  inputs: string[];
}

interface Detail {
  config: {
    sourceId: number;
    key: string;
    label: string;
    connection: string;
    object: string;
    dateColumn: string | null;
    maxLookbackMonths: number;
    maxFacts: number;
    maxRows: number;
    summaryLabel: string | null;
    overrideCode: boolean;
    version: number;
    active: boolean;
    fields: Field[];
    rules: Rule[];
  };
  columns: Array<{ name: string; typeName: string }>;
  access: AccessRow[];
  errors: string[];
  warnings: string[];
  hasCodeSource: boolean;
}

interface Options {
  companies: Array<{ id: number; name: string }>;
  departments: Array<{ id: number; name: string }>;
  subprocesses: Array<{ id: number; name: string }>;
}

const AGGS: Agg[] = ['sum', 'avg', 'count', 'min', 'max', 'median'];
const AGG_LABEL: Record<Agg, string> = { sum: 'Suma', avg: 'Promedio', count: 'Conteo', min: 'Mínimo', max: 'Máximo', median: 'Mediana' };
const RULE_LABEL: Record<Rule['type'], string> = {
  all: 'Todas las filas',
  company: 'Empresas de quien ve',
  user_column: 'Usuario de quien ve',
  department: 'Departamentos de quien ve',
  fixed: 'Valor fijo',
};
const SENSITIVITY_LABEL = { normal: 'Normal', sensitive: 'Sensible', blocked: 'Bloqueado' } as const;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error ?? 'No se pudo completar la operación.');
  return d as T;
}

const hierText = (h: Field['hierarchies']) => h.map((x) => `${x.key}:${x.level}`).join(', ');
const parseHier = (v: string) =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [key, level] = s.split(':');
      return { key: (key ?? '').trim(), level: Number(level) };
    })
    .filter((h) => h.key && Number.isInteger(h.level));

export default function DataCatalogPanel() {
  const [list, setList] = useState<{ sources: SourceSummary[]; codeOnly: Array<{ key: string; label: string }>; connections: Connection[]; derivations: Derivation[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setList(await api('/api/data-catalog'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar el catálogo.');
      setList({ sources: [], codeOnly: [], connections: [], derivations: [] });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!list) {
    return (
      <Group justify='center' py='xl'>
        <Loader size='sm' />
      </Group>
    );
  }

  return (
    <Stack gap='md'>
      <Card withBorder radius='md' p='md'>
        <Group justify='space-between' align='flex-start' wrap='wrap' gap='sm'>
          <Stack gap={4} style={{ flex: 1, minWidth: 240 }}>
            <Group gap='xs'>
              <IconDatabase size={18} />
              <Title order={4}>Catálogo de datos</Title>
            </Group>
            <Text size='sm' c='dimmed'>
              Vistas SQL aprobadas que alimentan Mis tableros sin cambios de código. Los campos, las reglas de filas y el acceso se validan contra
              las columnas reales de la vista. Los cambios aplican de inmediato.
            </Text>
          </Stack>
          <Group gap='xs'>
            <Button variant='default' size='sm' leftSection={<IconRefresh size={14} />} onClick={() => void load()}>
              Actualizar
            </Button>
            <Button size='sm' leftSection={<IconPlus size={14} />} onClick={() => setCreating(true)}>
              Nuevo origen
            </Button>
          </Group>
        </Group>
      </Card>

      {error && (
        <Alert color='red' variant='light'>
          {error}
        </Alert>
      )}

      <Card withBorder radius='md' p='md'>
        <Table.ScrollContainer minWidth={720}>
          <Table striped highlightOnHover verticalSpacing='xs'>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Origen</Table.Th>
                <Table.Th>Vista</Table.Th>
                <Table.Th>Estado</Table.Th>
                <Table.Th>Atiende</Table.Th>
                <Table.Th>Versión</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {list.sources.map((s) => (
                <Table.Tr key={s.id}>
                  <Table.Td>
                    <Text size='sm' fw={600}>
                      {s.label}
                    </Text>
                    <Text size='xs' c='dimmed'>
                      {s.key}
                    </Text>
                    {s.errors.length > 0 && (
                      <Text size='xs' c='red'>
                        {s.errors[0]}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Text size='xs'>{s.connection}</Text>
                    <Text size='xs' c='dimmed'>
                      {s.object}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Badge color={s.active ? 'green' : 'gray'} variant='light'>
                      {s.active ? 'Activo' : 'Inactivo'}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Badge color={s.servedBy === 'catalog' ? 'blue' : s.servedBy === 'code' ? 'grape' : 'gray'} variant='light'>
                      {s.servedBy === 'catalog' ? 'Catálogo' : s.servedBy === 'code' ? 'Código' : 'Nadie'}
                    </Badge>
                  </Table.Td>
                  <Table.Td>{s.version}</Table.Td>
                  <Table.Td>
                    <Button size='xs' variant='light' onClick={() => setSelected(s.id)}>
                      Abrir
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
              {list.sources.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={6}>
                    <Text size='sm' c='dimmed'>
                      Todavía no hay orígenes en el catálogo.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        {list.codeOnly.length > 0 && (
          <Text size='xs' c='dimmed' mt='sm'>
            Orígenes definidos en código (sin configuración del catálogo): {list.codeOnly.map((c) => `${c.label} (${c.key})`).join(', ')}.
          </Text>
        )}
      </Card>

      {selected !== null && (
        <SourceEditor
          key={selected}
          sourceId={selected}
          derivations={list.derivations}
          onClose={() => setSelected(null)}
          onChanged={() => void load()}
        />
      )}

      <ValueMapsCard />

      <NewSourceModal
        opened={creating}
        connections={list.connections}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false);
          void load();
          setSelected(id);
        }}
      />
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Value maps (cost factor: GL account prefix or item group -> factor)
// ---------------------------------------------------------------------------

interface ValueMapRowView {
  id: number;
  mapKey: string;
  companyId: number | null;
  kind: 'item_group' | 'account_prefix';
  sourceValue: string;
  targetValue: string;
}

interface ValueMapData {
  map: { key: string; label: string; fallback: string; targets: string[] };
  rows: ValueMapRowView[];
  companies: Array<{ id: number; name: string }>;
}

const KIND_LABEL: Record<ValueMapRowView['kind'], string> = { account_prefix: 'Cuenta contable (prefijo)', item_group: 'Grupo de artículos' };

function ValueMapsCard() {
  const [data, setData] = useState<ValueMapData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const [draft, setDraft] = useState<Omit<ValueMapRowView, 'id' | 'mapKey'> & { id?: number }>({ companyId: null, kind: 'account_prefix', sourceValue: '', targetValue: '' });

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api<ValueMapData>('/api/data-catalog/value-maps?map=cost_factor'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar el mapa.');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const companyName = (id: number | null) => (id === null ? 'Todas' : data?.companies.find((c) => c.id === id)?.name ?? `Empresa ${id}`);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/data-catalog/value-maps', { method: 'POST', body: JSON.stringify({ ...draft, mapKey: 'cost_factor' }) });
      setDraft({ companyId: draft.companyId, kind: draft.kind, sourceValue: '', targetValue: draft.targetValue });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar.');
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: number) => {
    setBusy(true);
    try {
      await api(`/api/data-catalog/value-maps?id=${id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo eliminar.');
    } finally {
      setBusy(false);
    }
  };
  const rows = (data?.rows ?? []).filter((r) => !filter || `${r.sourceValue} ${r.targetValue} ${companyName(r.companyId)}`.toLowerCase().includes(filter.toLowerCase()));

  return (
    <Card withBorder radius='md' p='md'>
      <Stack gap='sm'>
        <div>
          <Title order={5}>Factor de costo</Title>
          <Text size='sm' c='dimmed'>
            Clasifica cada línea de compra en un factor. Primero se busca el prefijo de cuenta contable más largo (la empresa antes que &quot;Todas&quot;); si
            no hay, el grupo de artículos. Sin regla queda en &quot;{data?.map.fallback ?? 'Sin clasificar'}&quot;. Los cambios aplican de inmediato en
            todos los tableros.
          </Text>
        </div>
        {error && (
          <Alert color='red' variant='light'>
            {error}
          </Alert>
        )}
        <Group gap='xs' align='flex-end' wrap='wrap'>
          <Select
            label='Empresa'
            w={200}
            data={[{ value: '', label: 'Todas' }, ...(data?.companies ?? []).map((c) => ({ value: String(c.id), label: c.name }))]}
            value={draft.companyId === null ? '' : String(draft.companyId)}
            onChange={(v) => setDraft({ ...draft, companyId: v ? Number(v) : null })}
            allowDeselect={false}
          />
          <Select
            label='Regla por'
            w={210}
            data={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))}
            value={draft.kind}
            onChange={(v) => setDraft({ ...draft, kind: (v as ValueMapRowView['kind']) ?? 'account_prefix' })}
            allowDeselect={false}
          />
          <TextInput
            label={draft.kind === 'account_prefix' ? 'Prefijo de cuenta' : 'Grupo de artículos (nombre en SAP)'}
            w={240}
            value={draft.sourceValue}
            onChange={(e) => setDraft({ ...draft, sourceValue: e.currentTarget.value })}
            placeholder={draft.kind === 'account_prefix' ? '1405' : 'MATERIA PRIMA NACIONAL'}
          />
          <Select
            label='Factor'
            w={220}
            searchable
            data={[...new Set([...(data?.map.targets ?? []), ...(data?.rows ?? []).map((r) => r.targetValue)])]}
            value={draft.targetValue || null}
            onChange={(v) => setDraft({ ...draft, targetValue: v ?? '' })}
            onSearchChange={(v) => v && !(data?.map.targets ?? []).includes(v) && setDraft((d) => ({ ...d, targetValue: v }))}
          />
          <Button size='sm' onClick={() => void save()} loading={busy} disabled={!draft.sourceValue.trim() || !draft.targetValue.trim()}>
            {draft.id ? 'Guardar cambio' : 'Agregar regla'}
          </Button>
          {draft.id && (
            <Button size='sm' variant='default' onClick={() => setDraft({ companyId: null, kind: 'account_prefix', sourceValue: '', targetValue: '' })}>
              Cancelar
            </Button>
          )}
        </Group>
        <TextInput size='xs' w={260} placeholder='Buscar regla' value={filter} onChange={(e) => setFilter(e.currentTarget.value)} />
        <Table.ScrollContainer minWidth={640}>
          <Table striped verticalSpacing={4}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Empresa</Table.Th>
                <Table.Th>Regla por</Table.Th>
                <Table.Th>Valor en SAP</Table.Th>
                <Table.Th>Factor</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>{companyName(r.companyId)}</Table.Td>
                  <Table.Td>{KIND_LABEL[r.kind]}</Table.Td>
                  <Table.Td>{r.sourceValue}</Table.Td>
                  <Table.Td>{r.targetValue}</Table.Td>
                  <Table.Td>
                    <Group gap={4} justify='flex-end' wrap='nowrap'>
                      <Button size='compact-xs' variant='subtle' onClick={() => setDraft({ id: r.id, companyId: r.companyId, kind: r.kind, sourceValue: r.sourceValue, targetValue: r.targetValue })}>
                        Editar
                      </Button>
                      <ActionIcon size='sm' variant='subtle' color='red' aria-label='Eliminar regla' onClick={() => void remove(r.id)} disabled={busy}>
                        <IconTrash size={14} />
                      </ActionIcon>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
              {rows.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={5}>
                    <Text size='sm' c='dimmed'>
                      Sin reglas.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Stack>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// New source
// ---------------------------------------------------------------------------

function NewSourceModal({ opened, connections, onClose, onCreated }: { opened: boolean; connections: Connection[]; onClose: () => void; onCreated: (id: number) => void }) {
  const [connection, setConnection] = useState<string | null>('kronos');
  const [views, setViews] = useState<string[]>([]);
  const [object, setObject] = useState<string | null>(null);
  const [columns, setColumns] = useState<Array<{ name: string; typeName: string }>>([]);
  const [form, setForm] = useState({ key: '', label: '', ownerArea: '', dateColumn: null as string | null, maxRows: 200, maxLookbackMonths: 24, summaryLabel: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened || !connection) return;
    setViews([]);
    setObject(null);
    api<{ views: string[] }>(`/api/data-catalog/views?connection=${encodeURIComponent(connection)}`)
      .then((d) => setViews(d.views))
      .catch((e) => setError(e instanceof Error ? e.message : 'No se pudieron leer las vistas.'));
  }, [opened, connection]);

  useEffect(() => {
    if (!connection || !object) return;
    setColumns([]);
    api<{ columns: Array<{ name: string; typeName: string }> }>(`/api/data-catalog/columns?connection=${encodeURIComponent(connection)}&object=${encodeURIComponent(object)}`)
      .then((d) => setColumns(d.columns))
      .catch((e) => setError(e instanceof Error ? e.message : 'No se pudieron leer las columnas.'));
  }, [connection, object]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const d = await api<{ id: number }>('/api/data-catalog', {
        method: 'POST',
        body: JSON.stringify({ ...form, summaryLabel: form.summaryLabel || null, connection, object }),
      });
      onCreated(d.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo crear el origen.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title='Nuevo origen de datos' size='lg'>
      <Stack gap='sm'>
        <Text size='sm' c='dimmed'>
          El origen queda inactivo, con campos sugeridos y sin reglas de filas: nadie ve datos hasta que usted revise los campos, defina las reglas y lo
          active.
        </Text>
        {error && (
          <Alert color='red' variant='light'>
            {error}
          </Alert>
        )}
        <Select
          label='Conexión de solo lectura'
          data={connections.filter((c) => c.available).map((c) => ({ value: c.key, label: c.label }))}
          value={connection}
          onChange={setConnection}
          allowDeselect={false}
        />
        <Select label='Vista aprobada' searchable data={views} value={object} onChange={setObject} placeholder='esquema.vista' nothingFoundMessage='Sin vistas' />
        {columns.length > 0 && (
          <Text size='xs' c='dimmed'>
            {columns.length} columnas: {columns.slice(0, 12).map((c) => c.name).join(', ')}
            {columns.length > 12 ? '…' : ''}
          </Text>
        )}
        <Group grow wrap='wrap'>
          <TextInput label='Clave' description='minúsculas, números y _' value={form.key} onChange={(e) => setForm({ ...form, key: e.currentTarget.value })} />
          <TextInput label='Nombre visible' value={form.label} onChange={(e) => setForm({ ...form, label: e.currentTarget.value })} />
        </Group>
        <Group grow wrap='wrap'>
          <TextInput label='Área dueña' value={form.ownerArea} onChange={(e) => setForm({ ...form, ownerArea: e.currentTarget.value })} />
          <Select
            label='Columna de fecha'
            clearable
            data={columns.filter((c) => /date|time/i.test(c.typeName)).map((c) => c.name)}
            value={form.dateColumn}
            onChange={(v) => setForm({ ...form, dateColumn: v })}
          />
        </Group>
        <Group grow wrap='wrap'>
          <NumberInput label='Máximo de filas' min={1} max={500} value={form.maxRows} onChange={(v) => setForm({ ...form, maxRows: Number(v) || 1 })} />
          <NumberInput label='Meses hacia atrás' min={1} max={36} value={form.maxLookbackMonths} onChange={(v) => setForm({ ...form, maxLookbackMonths: Number(v) || 1 })} />
        </Group>
        <TextInput label='Nombre del total (KPI)' placeholder='Ej.: Solicitudes abiertas' value={form.summaryLabel} onChange={(e) => setForm({ ...form, summaryLabel: e.currentTarget.value })} />
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={busy} disabled={!connection || !object || !form.key || !form.label || !form.ownerArea} onClick={() => void create()}>
            Crear origen
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Source editor
// ---------------------------------------------------------------------------

function SourceEditor({ sourceId, derivations, onClose, onChanged }: { sourceId: number; derivations: Derivation[]; onClose: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<string | null>('fields');

  const load = useCallback(async () => {
    try {
      setDetail(await api<Detail>(`/api/data-catalog/sources/${sourceId}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo abrir el origen.');
    }
  }, [sourceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (section: string, data: unknown, message: string) => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await api(`/api/data-catalog/sources/${sourceId}`, { method: 'PATCH', body: JSON.stringify({ section, data }) });
      setSaved(message);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar.');
    } finally {
      setBusy(false);
    }
  };

  if (!detail) {
    return (
      <Card withBorder radius='md' p='md'>
        {error ? <Alert color='red'>{error}</Alert> : <Loader size='sm' />}
      </Card>
    );
  }

  const c = detail.config;
  return (
    <Card withBorder radius='md' p='md'>
      <Stack gap='sm'>
        <Group justify='space-between' wrap='wrap'>
          <Stack gap={0}>
            <Title order={5}>{c.label}</Title>
            <Text size='xs' c='dimmed'>
              {c.key} · {c.connection} · {c.object} · versión {c.version}
            </Text>
          </Stack>
          <Group gap='xs'>
            <Switch
              label='Activo'
              checked={c.active}
              disabled={busy}
              onChange={(e) => void save('settings', { active: e.currentTarget.checked }, e.currentTarget.checked ? 'Origen activado.' : 'Origen desactivado.')}
            />
            {detail.hasCodeSource && (
              <Switch
                label='Reemplaza la versión en código'
                checked={c.overrideCode}
                disabled={busy}
                onChange={(e) => void save('settings', { overrideCode: e.currentTarget.checked }, 'Listo: cambió quién atiende este origen.')}
              />
            )}
            <Button size='xs' variant='default' onClick={onClose}>
              Cerrar
            </Button>
          </Group>
        </Group>
        {detail.errors.length > 0 && (
          <Alert color='red' variant='light' title='El origen no se puede usar'>
            {detail.errors.join(' · ')}
          </Alert>
        )}
        {detail.warnings.length > 0 && (
          <Alert color='yellow' variant='light' title='Campos que no se usan'>
            {detail.warnings.join(' · ')}
          </Alert>
        )}
        {error && (
          <Alert color='red' variant='light'>
            {error}
          </Alert>
        )}
        {saved && (
          <Alert color='green' variant='light'>
            {saved}
          </Alert>
        )}
        <Tabs value={tab} onChange={setTab}>
          <Tabs.List>
            <Tabs.Tab value='fields'>Campos</Tabs.Tab>
            <Tabs.Tab value='rules' leftSection={<IconLock size={14} />}>
              Reglas de filas
            </Tabs.Tab>
            <Tabs.Tab value='access' leftSection={<IconUsers size={14} />}>
              Acceso
            </Tabs.Tab>
            <Tabs.Tab value='settings'>Configuración</Tabs.Tab>
            <Tabs.Tab value='preview' leftSection={<IconEye size={14} />}>
              Ver como usuario
            </Tabs.Tab>
            <Tabs.Tab value='history' leftSection={<IconHistory size={14} />}>
              Historial
            </Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value='fields' pt='sm'>
            <FieldsEditor detail={detail} derivations={derivations} busy={busy} onSave={(fields) => void save('fields', fields, 'Campos guardados.')} />
          </Tabs.Panel>
          <Tabs.Panel value='rules' pt='sm'>
            <RulesEditor detail={detail} busy={busy} onSave={(rules) => void save('rules', rules, 'Reglas de filas guardadas.')} />
          </Tabs.Panel>
          <Tabs.Panel value='access' pt='sm'>
            <AccessEditor detail={detail} busy={busy} onSave={(rows) => void save('access', rows, 'Acceso guardado.')} />
          </Tabs.Panel>
          <Tabs.Panel value='settings' pt='sm'>
            <SettingsEditor detail={detail} busy={busy} onSave={(data) => void save('settings', data, 'Configuración guardada.')} />
          </Tabs.Panel>
          <Tabs.Panel value='preview' pt='sm'>
            {tab === 'preview' && <Preview sourceId={sourceId} detail={detail} />}
          </Tabs.Panel>
          <Tabs.Panel value='history' pt='sm'>
            {tab === 'history' && <History sourceId={sourceId} />}
          </Tabs.Panel>
        </Tabs>
      </Stack>
    </Card>
  );
}

function FieldsEditor({ detail, derivations, busy, onSave }: { detail: Detail; derivations: Derivation[]; busy: boolean; onSave: (f: Field[]) => void }) {
  const [fields, setFields] = useState<Field[]>(detail.config.fields);
  const [hier, setHier] = useState<string[]>(detail.config.fields.map((f) => hierText(f.hierarchies)));
  useEffect(() => {
    setFields(detail.config.fields);
    setHier(detail.config.fields.map((f) => hierText(f.hierarchies)));
  }, [detail]);
  const columnOptions = detail.columns.map((c) => ({ value: c.name, label: `${c.name} (${c.typeName})` }));
  const origin = [...columnOptions, ...derivations.map((d) => ({ value: `calc:${d.key}`, label: `Cálculo: ${d.label}` }))];
  const set = (i: number, patch: Partial<Field>) => setFields((xs) => xs.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const used = new Set(fields.map((f) => f.columnName).filter(Boolean));
  const addable = detail.columns.filter((c) => !used.has(c.name));

  return (
    <Stack gap='sm'>
      <Text size='xs' c='dimmed'>
        {
          'Dimensión: se filtra o se agrupa. Medida: se suma, promedia o cuenta. Sensible: solo quien tenga acceso a datos sensibles. Bloqueado: nunca sale. Profundizar: jerarquía:nivel, por ejemplo process:2.'
        }
      </Text>
      <Table.ScrollContainer minWidth={1300}>
        <Table verticalSpacing={4} horizontalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Origen</Table.Th>
              <Table.Th>Clave</Table.Th>
              <Table.Th>Nombre</Table.Th>
              <Table.Th>Tipo</Table.Th>
              <Table.Th>Dato</Table.Th>
              <Table.Th>Agregaciones</Table.Th>
              <Table.Th>Sensibilidad</Table.Th>
              <Table.Th>Filtra</Table.Th>
              <Table.Th>Agrupa</Table.Th>
              <Table.Th>Lista</Table.Th>
              <Table.Th>Profundizar</Table.Th>
              <Table.Th>Formato</Table.Th>
              <Table.Th>Orden</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {fields.map((f, i) => (
              <Table.Tr key={i}>
                <Table.Td miw={180}>
                  <Select
                    size='xs'
                    data={origin}
                    value={f.derivation ? `calc:${f.derivation}` : f.columnName}
                    onChange={(v) =>
                      v?.startsWith('calc:') ? set(i, { derivation: v.slice(5), columnName: null }) : set(i, { columnName: v, derivation: null })
                    }
                    allowDeselect={false}
                    searchable
                  />
                </Table.Td>
                <Table.Td miw={110}>
                  <TextInput size='xs' value={f.key} onChange={(e) => set(i, { key: e.currentTarget.value })} />
                </Table.Td>
                <Table.Td miw={140}>
                  <TextInput size='xs' value={f.label} onChange={(e) => set(i, { label: e.currentTarget.value })} />
                </Table.Td>
                <Table.Td miw={110}>
                  <Select
                    size='xs'
                    data={[
                      { value: 'dimension', label: 'Dimensión' },
                      { value: 'measure', label: 'Medida' },
                    ]}
                    value={f.kind}
                    onChange={(v) => set(i, { kind: (v as Field['kind']) ?? 'dimension' })}
                    allowDeselect={false}
                  />
                </Table.Td>
                <Table.Td miw={90}>
                  <Select
                    size='xs'
                    data={[
                      { value: 'text', label: 'Texto' },
                      { value: 'number', label: 'Número' },
                      { value: 'date', label: 'Fecha' },
                      { value: 'bool', label: 'Sí/No' },
                    ]}
                    value={f.dataType}
                    onChange={(v) => set(i, { dataType: (v as Field['dataType']) ?? 'text' })}
                    allowDeselect={false}
                  />
                </Table.Td>
                <Table.Td miw={170}>
                  {f.kind === 'measure' ? (
                    <MultiSelect
                      size='xs'
                      data={AGGS.map((a) => ({ value: a, label: AGG_LABEL[a] }))}
                      value={f.allowedAggs}
                      onChange={(v) => set(i, { allowedAggs: v as Agg[], defaultAgg: (v[0] as Agg) ?? null })}
                    />
                  ) : (
                    <Text size='xs' c='dimmed'>
                      —
                    </Text>
                  )}
                </Table.Td>
                <Table.Td miw={110}>
                  <Select
                    size='xs'
                    data={Object.entries(SENSITIVITY_LABEL).map(([value, label]) => ({ value, label }))}
                    value={f.sensitivity}
                    onChange={(v) => set(i, { sensitivity: (v as Field['sensitivity']) ?? 'normal' })}
                    allowDeselect={false}
                  />
                </Table.Td>
                <Table.Td>
                  <Checkbox size='xs' checked={f.filterable} disabled={f.kind === 'measure'} onChange={(e) => set(i, { filterable: e.currentTarget.checked })} aria-label='Filtra' />
                </Table.Td>
                <Table.Td>
                  <Checkbox size='xs' checked={f.groupable} disabled={f.kind === 'measure'} onChange={(e) => set(i, { groupable: e.currentTarget.checked })} aria-label='Agrupa' />
                </Table.Td>
                <Table.Td>
                  <Checkbox size='xs' checked={f.list} onChange={(e) => set(i, { list: e.currentTarget.checked })} aria-label='Lista' />
                </Table.Td>
                <Table.Td miw={110}>
                  <TextInput
                    size='xs'
                    value={hier[i] ?? ''}
                    placeholder='jerarquía:nivel'
                    onChange={(e) => {
                      const v = e.currentTarget.value;
                      setHier((xs) => xs.map((x, j) => (j === i ? v : x)));
                      set(i, { hierarchies: parseHier(v) });
                    }}
                  />
                </Table.Td>
                <Table.Td miw={100}>
                  <Select
                    size='xs'
                    data={[
                      { value: 'text', label: 'Texto' },
                      { value: 'number', label: 'Número' },
                      { value: 'money', label: 'Dinero' },
                      { value: 'percent', label: 'Porcentaje' },
                      { value: 'count', label: 'Conteo' },
                      { value: 'date', label: 'Fecha' },
                    ]}
                    value={f.format}
                    onChange={(v) => set(i, { format: (v as Field['format']) ?? 'text' })}
                    allowDeselect={false}
                  />
                </Table.Td>
                <Table.Td miw={70}>
                  <NumberInput size='xs' value={f.sortOrder} min={0} onChange={(v) => set(i, { sortOrder: Number(v) || 0 })} />
                </Table.Td>
                <Table.Td>
                  <ActionIcon
                    variant='subtle'
                    color='red'
                    aria-label='Quitar campo'
                    onClick={() => {
                      setFields((xs) => xs.filter((_, j) => j !== i));
                      setHier((xs) => xs.filter((_, j) => j !== i));
                    }}
                  >
                    <IconTrash size={14} />
                  </ActionIcon>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      <Group justify='space-between' wrap='wrap'>
        <Select
          size='xs'
          placeholder={addable.length ? 'Agregar columna…' : 'Todas las columnas están en uso'}
          data={addable.map((c) => c.name)}
          value={null}
          disabled={addable.length === 0}
          onChange={(name) => {
            if (!name) return;
            const col = detail.columns.find((c) => c.name === name)!;
            const numeric = /int|decimal|numeric|float|real|money/i.test(col.typeName);
            setFields((xs) => [
              ...xs,
              {
                columnName: name,
                derivation: null,
                key: name.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 32),
                label: name,
                kind: numeric ? 'measure' : 'dimension',
                dataType: numeric ? 'number' : /date|time/i.test(col.typeName) ? 'date' : 'text',
                allowedAggs: numeric ? ['sum', 'avg', 'min', 'max'] : [],
                defaultAgg: numeric ? 'sum' : null,
                sensitivity: 'normal',
                filterable: !numeric,
                groupable: !numeric,
                list: false,
                hierarchies: [],
                format: numeric ? 'number' : 'text',
                sortOrder: (xs.length + 1) * 10,
              },
            ]);
            setHier((xs) => [...xs, '']);
          }}
        />
        <Button size='sm' loading={busy} onClick={() => onSave(fields)}>
          Guardar campos
        </Button>
      </Group>
    </Stack>
  );
}

function RulesEditor({ detail, busy, onSave }: { detail: Detail; busy: boolean; onSave: (r: Rule[]) => void }) {
  const [rules, setRules] = useState<Rule[]>(detail.config.rules);
  const [values, setValues] = useState<string[]>(detail.config.rules.map((r) => (r.mapping.values ?? []).join(', ')));
  useEffect(() => {
    setRules(detail.config.rules);
    setValues(detail.config.rules.map((r) => (r.mapping.values ?? []).join(', ')));
  }, [detail]);
  const set = (i: number, patch: Partial<Rule>) => setRules((xs) => xs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const columns = detail.columns.map((c) => c.name);
  return (
    <Stack gap='sm'>
      <Text size='xs' c='dimmed'>
        {
          'Se aplican con la identidad de quien abre el tablero. Empresa, departamento y valor fijo se combinan con "y"; las reglas de usuario se combinan con "o" (por ejemplo, solicitante o responsable) y el bloque puede elegir una con el parámetro role. Sin reglas nadie ve datos.'
        }
      </Text>
      {rules.map((r, i) => (
        <Group key={i} gap='xs' wrap='wrap' align='flex-end'>
          <Select
            size='xs'
            label='Regla'
            w={200}
            data={Object.entries(RULE_LABEL).map(([value, label]) => ({ value, label }))}
            value={r.type}
            onChange={(v) => set(i, { type: (v as Rule['type']) ?? 'all' })}
            allowDeselect={false}
          />
          {r.type !== 'all' && (
            <Select size='xs' label='Columna' w={200} data={columns} value={r.columnName} onChange={(v) => set(i, { columnName: v })} searchable />
          )}
          {r.type === 'user_column' && (
            <>
              <TextInput size='xs' label='Nombre (role)' w={140} value={r.key ?? ''} onChange={(e) => set(i, { key: e.currentTarget.value || null })} />
              <Checkbox
                size='xs'
                label='Lista separada por ;'
                checked={Boolean(r.mapping.list)}
                onChange={(e) => set(i, { mapping: { ...r.mapping, list: e.currentTarget.checked || undefined } })}
              />
            </>
          )}
          {r.type === 'fixed' && (
            <TextInput
              size='xs'
              label='Valores (separados por coma)'
              w={220}
              value={values[i] ?? ''}
              onChange={(e) => {
                const v = e.currentTarget.value;
                setValues((xs) => xs.map((x, j) => (j === i ? v : x)));
                const parsed = v
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean)
                  .map((s) => (s !== '' && Number.isFinite(Number(s)) ? Number(s) : s));
                set(i, { mapping: { values: parsed } });
              }}
            />
          )}
          <ActionIcon
            variant='subtle'
            color='red'
            aria-label='Quitar regla'
            onClick={() => {
              setRules((xs) => xs.filter((_, j) => j !== i));
              setValues((xs) => xs.filter((_, j) => j !== i));
            }}
          >
            <IconTrash size={14} />
          </ActionIcon>
        </Group>
      ))}
      <Group justify='space-between'>
        <Button
          size='xs'
          variant='light'
          leftSection={<IconPlus size={14} />}
          onClick={() => {
            setRules((xs) => [...xs, { type: 'company', key: null, columnName: null, mapping: {} }]);
            setValues((xs) => [...xs, '']);
          }}
        >
          Agregar regla
        </Button>
        <Button size='sm' loading={busy} onClick={() => onSave(rules)}>
          Guardar reglas
        </Button>
      </Group>
    </Stack>
  );
}

function AccessEditor({ detail, busy, onSave }: { detail: Detail; busy: boolean; onSave: (rows: AccessRow[]) => void }) {
  const [rows, setRows] = useState<AccessRow[]>(detail.access);
  const [options, setOptions] = useState<Options | null>(null);
  const [userQuery, setUserQuery] = useState('');
  const [users, setUsers] = useState<Array<{ id: string; email: string; name: string | null }>>([]);
  useEffect(() => setRows(detail.access), [detail]);
  useEffect(() => {
    api<Options>('/api/data-catalog/options').then(setOptions).catch(() => setOptions({ companies: [], departments: [], subprocesses: [] }));
  }, []);
  useEffect(() => {
    if (userQuery.trim().length < 2) return;
    const t = setTimeout(() => {
      api<{ users: Array<{ id: string; email: string; name: string | null }> }>(`/api/data-catalog/options?q=${encodeURIComponent(userQuery)}`)
        .then((d) => setUsers(d.users))
        .catch(() => setUsers([]));
    }, 300);
    return () => clearTimeout(t);
  }, [userQuery]);
  const set = (i: number, patch: Partial<AccessRow>) => setRows((xs) => xs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const opt = (list: Array<{ id: number; name: string }> | undefined) => (list ?? []).map((o) => ({ value: String(o.id), label: o.name }));
  const userOptions = useMemo(() => {
    const known = rows.filter((r) => r.userId).map((r) => ({ value: r.userId!, label: r.userId! }));
    return [...new Map([...known, ...users.map((u) => ({ value: u.id, label: `${u.name ?? ''} · ${u.email}` }))].map((o) => [o.value, o])).values()];
  }, [rows, users]);
  return (
    <Stack gap='sm'>
      <Text size='xs' c='dimmed'>
        {
          'Una fila aplica cuando coinciden todos sus criterios llenos (un criterio vacío acepta cualquiera). Sin filas nadie usa el origen. "Ve datos sensibles" habilita los campos marcados como sensibles para quien cumpla esa fila.'
        }
      </Text>
      {rows.map((r, i) => (
        <Group key={i} gap='xs' wrap='wrap' align='flex-end'>
          <Select size='xs' label='Empresa' w={170} clearable data={opt(options?.companies)} value={r.companyId ? String(r.companyId) : null} onChange={(v) => set(i, { companyId: v ? Number(v) : null })} />
          <Select size='xs' label='Departamento' w={170} clearable searchable data={opt(options?.departments)} value={r.departmentId ? String(r.departmentId) : null} onChange={(v) => set(i, { departmentId: v ? Number(v) : null })} />
          <Select size='xs' label='Subproceso' w={190} clearable searchable data={opt(options?.subprocesses)} value={r.subprocessId ? String(r.subprocessId) : null} onChange={(v) => set(i, { subprocessId: v ? Number(v) : null })} />
          <TextInput size='xs' label='Rol' w={90} value={r.userRole ?? ''} onChange={(e) => set(i, { userRole: e.currentTarget.value || null })} />
          <Select
            size='xs'
            label='Usuario'
            w={230}
            clearable
            searchable
            data={userOptions}
            value={r.userId}
            onSearchChange={setUserQuery}
            onChange={(v) => set(i, { userId: v })}
            nothingFoundMessage='Escriba nombre o correo'
          />
          <Checkbox size='xs' label='Ve datos sensibles' checked={r.canViewSensitive} onChange={(e) => set(i, { canViewSensitive: e.currentTarget.checked })} />
          <TextInput size='xs' label='Nota' w={160} value={r.note ?? ''} onChange={(e) => set(i, { note: e.currentTarget.value || null })} />
          <ActionIcon variant='subtle' color='red' aria-label='Quitar acceso' onClick={() => setRows((xs) => xs.filter((_, j) => j !== i))}>
            <IconTrash size={14} />
          </ActionIcon>
        </Group>
      ))}
      <Group justify='space-between'>
        <Button
          size='xs'
          variant='light'
          leftSection={<IconPlus size={14} />}
          onClick={() => setRows((xs) => [...xs, { companyId: null, departmentId: null, subprocessId: null, userRole: null, userId: null, canViewSensitive: false, note: null }])}
        >
          Agregar acceso
        </Button>
        <Button size='sm' loading={busy} onClick={() => onSave(rows)}>
          Guardar acceso
        </Button>
      </Group>
    </Stack>
  );
}

function SettingsEditor({ detail, busy, onSave }: { detail: Detail; busy: boolean; onSave: (d: Record<string, unknown>) => void }) {
  const c = detail.config;
  const [form, setForm] = useState({ label: c.label, dateColumn: c.dateColumn, maxRows: c.maxRows, maxLookbackMonths: c.maxLookbackMonths, maxFacts: c.maxFacts, summaryLabel: c.summaryLabel ?? '' });
  useEffect(() => {
    const k = detail.config;
    setForm({ label: k.label, dateColumn: k.dateColumn, maxRows: k.maxRows, maxLookbackMonths: k.maxLookbackMonths, maxFacts: k.maxFacts, summaryLabel: k.summaryLabel ?? '' });
  }, [detail]);
  return (
    <Stack gap='sm' maw={640}>
      <TextInput label='Nombre visible' value={form.label} onChange={(e) => setForm({ ...form, label: e.currentTarget.value })} />
      <Select
        label='Columna de fecha'
        description='Da las dimensiones Mes y Fecha, el filtro de fechas y la ventana de lectura.'
        clearable
        data={detail.columns.map((x) => x.name)}
        value={form.dateColumn}
        onChange={(v) => setForm({ ...form, dateColumn: v })}
      />
      <Group grow wrap='wrap'>
        <NumberInput label='Máximo de filas por bloque' min={1} max={500} value={form.maxRows} onChange={(v) => setForm({ ...form, maxRows: Number(v) || 1 })} />
        <NumberInput label='Meses hacia atrás' min={1} max={36} value={form.maxLookbackMonths} onChange={(v) => setForm({ ...form, maxLookbackMonths: Number(v) || 1 })} />
        <NumberInput label='Filas leídas por consulta' min={1} max={100000} value={form.maxFacts} onChange={(v) => setForm({ ...form, maxFacts: Number(v) || 1 })} />
      </Group>
      <TextInput label='Nombre del total (KPI)' value={form.summaryLabel} onChange={(e) => setForm({ ...form, summaryLabel: e.currentTarget.value })} />
      <Group justify='flex-end'>
        <Button size='sm' loading={busy} onClick={() => onSave({ ...form, summaryLabel: form.summaryLabel || null })}>
          Guardar configuración
        </Button>
      </Group>
    </Stack>
  );
}

function Preview({ sourceId, detail }: { sourceId: number; detail: Detail }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<string | null>('any');
  const [view, setView] = useState<string | null>('list');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    allowed: boolean;
    sensitiveGranted: boolean;
    columns: Array<{ key: string; label: string; numeric?: boolean }>;
    rows: Array<Record<string, string | number | null>>;
    total: number;
    truncated: boolean;
    notice: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const roles = ['any', ...detail.config.rules.filter((r) => r.type === 'user_column' && r.key).map((r) => r.key!)];
  const views = ['list', ...detail.config.fields.filter((f) => f.kind === 'dimension' && f.groupable && f.sensitivity !== 'blocked').map((f) => `by_${f.key}`)];
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api(`/api/data-catalog/sources/${sourceId}/preview`, { method: 'POST', body: JSON.stringify({ email, role, view }) }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo consultar.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap='sm'>
      <Text size='xs' c='dimmed'>
        Corre la configuración guardada como esa persona: sus empresas, sus reglas de acceso y sus permisos de datos sensibles. Muestra máximo 20 filas y
        queda en el historial.
      </Text>
      <Group gap='xs' align='flex-end' wrap='wrap'>
        <TextInput size='sm' label='Correo de la persona' w={280} value={email} onChange={(e) => setEmail(e.currentTarget.value)} />
        <Select size='sm' label='Rol' w={150} data={roles.map((r) => ({ value: r, label: r === 'any' ? 'Cualquiera' : r }))} value={role} onChange={setRole} allowDeselect={false} />
        <Select size='sm' label='Vista' w={180} data={views} value={view} onChange={setView} allowDeselect={false} />
        <Button size='sm' loading={busy} disabled={!email.includes('@')} onClick={() => void run()}>
          Ver como usuario
        </Button>
      </Group>
      {error && (
        <Alert color='red' variant='light'>
          {error}
        </Alert>
      )}
      {result && (
        <Stack gap='xs'>
          <Group gap='xs'>
            <Badge color={result.allowed ? 'green' : 'red'} variant='light'>
              {result.allowed ? 'Puede usar el origen' : 'Sin acceso'}
            </Badge>
            <Badge color={result.sensitiveGranted ? 'orange' : 'gray'} variant='light'>
              {result.sensitiveGranted ? 'Ve datos sensibles' : 'Sin datos sensibles'}
            </Badge>
            {result.allowed && (
              <Text size='xs' c='dimmed'>
                {result.total} filas en la ventana{result.truncated ? ' (recortado)' : ''}
              </Text>
            )}
          </Group>
          {result.notice && (
            <Alert color='yellow' variant='light'>
              {result.notice}
            </Alert>
          )}
          {result.columns.length > 0 && (
            <Table.ScrollContainer minWidth={600}>
              <Table striped verticalSpacing={4}>
                <Table.Thead>
                  <Table.Tr>
                    {result.columns.map((c) => (
                      <Table.Th key={c.key}>{c.label}</Table.Th>
                    ))}
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {result.rows.map((r, i) => (
                    <Table.Tr key={i}>
                      {result.columns.map((c) => (
                        <Table.Td key={c.key}>
                          <Text size='xs'>{r[c.key] === null || r[c.key] === undefined ? '' : String(r[c.key])}</Text>
                        </Table.Td>
                      ))}
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}
        </Stack>
      )}
    </Stack>
  );
}

const ENTITY_LABEL: Record<string, string> = { source: 'Configuración', field: 'Campos', row_rule: 'Reglas de filas', access: 'Acceso', preview: 'Vista previa' };
const ACTION_LABEL: Record<string, string> = { create: 'creó', update: 'cambió', delete: 'borró', run: 'consultó' };

function History({ sourceId }: { sourceId: number }) {
  const [changes, setChanges] = useState<Array<{ id: number; entity: string; action: string; changedByName: string | null; changedBy: string; detail: string | null; createdAt: string }> | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    api<{ changes: NonNullable<typeof changes> }>(`/api/data-catalog/sources/${sourceId}/history`)
      .then((d) => setChanges(d.changes))
      .catch(() => setChanges([]));
  }, [sourceId]);
  if (!changes) return <Loader size='sm' />;
  return (
    <Stack gap={4}>
      {changes.length === 0 && (
        <Text size='sm' c='dimmed'>
          Sin cambios registrados.
        </Text>
      )}
      {changes.map((c) => (
        <Card key={c.id} withBorder radius='sm' p='xs'>
          <Group justify='space-between' wrap='wrap'>
            <Text size='sm'>
              <b>{c.changedByName ?? c.changedBy}</b> {ACTION_LABEL[c.action] ?? c.action} · {ENTITY_LABEL[c.entity] ?? c.entity}
            </Text>
            <Group gap='xs'>
              <Text size='xs' c='dimmed'>
                {new Date(c.createdAt).toLocaleString('es-CO')}
              </Text>
              {c.detail && (
                <Button size='compact-xs' variant='subtle' onClick={() => setOpen(open === c.id ? null : c.id)}>
                  {open === c.id ? 'Ocultar' : 'Detalle'}
                </Button>
              )}
            </Group>
          </Group>
          {open === c.id && c.detail && (
            <Text size='xs' ff='monospace' style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }} mt={4}>
              {(() => {
                try {
                  return JSON.stringify(JSON.parse(c.detail), null, 2);
                } catch {
                  return c.detail;
                }
              })()}
            </Text>
          )}
        </Card>
      ))}
    </Stack>
  );
}
