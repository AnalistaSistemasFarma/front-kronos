'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  Modal,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  Textarea,
  TextInput,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconArrowLeft,
  IconCheck,
  IconDeviceFloppy,
  IconDownload,
  IconEdit,
  IconListCheck,
  IconPlus,
  IconSearch,
  IconTool,
  IconTrash,
} from '@tabler/icons-react';
import { SOFTWARE_CATEGORIES, categoryLabel, type SoftwareItem } from '../../lib/it-dashboard/software';
import {
  BASELINE_LIMITS,
  BASELINE_SECTIONS,
  MAX_BASELINE_IMPORT,
  baselineKey,
  type BaselineItem,
  type BaselineSection,
} from '../../lib/it-dashboard/softwareBaseline';

const API = '/api/it-dashboard/software/baseline';
/** Above the Software window; its dropdowns go above this one. */
const MODAL_Z = 400;
const COMBOBOX = { zIndex: 600, withinPortal: true } as const;
const SECTION_STYLE = {
  baseline: { color: 'blue', icon: IconListCheck, empty: 'Aún no hay software en la línea base.' },
  specialized: { color: 'violet', icon: IconTool, empty: 'Aún no hay software especializado.' },
} as const;
const sectionLabel = (v: BaselineSection) => BASELINE_SECTIONS.find((s) => s.value === v)?.label ?? '';

type Company = { id: number; name: string };
type View = { mode: 'list' } | { mode: 'form'; section: BaselineSection; item: BaselineItem | null } | { mode: 'import'; section: BaselineSection };

async function send(url: string, method: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method,
    cache: 'no-store',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`${json.error ?? 'No se pudo completar la acción.'}${json.detail ? ` Detalle: ${json.detail}` : ''}`);
  return json;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');

function ErrorAlert({ text }: { text: string }) {
  return (
    <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light'>
      {text}
    </Alert>
  );
}

function BaselineForm({
  section,
  item,
  companies,
  defaultCompanyId,
  onCancel,
  onSaved,
}: {
  section: BaselineSection;
  item: BaselineItem | null;
  companies: Company[];
  defaultCompanyId: number | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const companyValue = item ? item.companyId : defaultCompanyId;
  const [form, setForm] = useState({
    section: item?.section ?? section,
    companyId: companyValue == null ? '' : String(companyValue),
    name: item?.name ?? '',
    provider: item?.provider ?? '',
    version: item?.version ?? '',
    category: item?.category ?? '',
    notes: item?.notes ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await send(API, item ? 'PUT' : 'POST', item ? { id: item.id, ...form } : form);
      onSaved();
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  };

  return (
    <Stack gap='sm'>
      {error ? <ErrorAlert text={error} /> : null}
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
        <Select
          label='Sección'
          data={[...BASELINE_SECTIONS]}
          value={form.section}
          onChange={(v) => setForm({ ...form, section: (v ?? section) as BaselineSection })}
          allowDeselect={false}
          comboboxProps={COMBOBOX}
        />
        <Select
          label='Empresa'
          data={[{ value: 'all', label: 'Todas las empresas' }, ...companies.map((c) => ({ value: String(c.id), label: c.name }))]}
          value={form.companyId || 'all'}
          onChange={(v) => setForm({ ...form, companyId: !v || v === 'all' ? '' : v })}
          allowDeselect={false}
          searchable
          comboboxProps={COMBOBOX}
        />
        <TextInput
          label='Software'
          required
          placeholder='Microsoft 365, antivirus, lector de PDF…'
          value={form.name}
          maxLength={BASELINE_LIMITS.name}
          onChange={(e) => setForm({ ...form, name: e.currentTarget.value })}
          style={{ gridColumn: '1 / -1' }}
        />
        <Select
          label='Categoría'
          placeholder='Elija'
          data={SOFTWARE_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
          value={form.category || null}
          onChange={(v) => setForm({ ...form, category: (v ?? '') as typeof form.category })}
          clearable
          comboboxProps={COMBOBOX}
        />
        <TextInput
          label='Versión'
          value={form.version}
          maxLength={BASELINE_LIMITS.version}
          onChange={(e) => setForm({ ...form, version: e.currentTarget.value })}
        />
        <TextInput
          label='Proveedor'
          value={form.provider}
          maxLength={BASELINE_LIMITS.provider}
          onChange={(e) => setForm({ ...form, provider: e.currentTarget.value })}
          style={{ gridColumn: '1 / -1' }}
        />
      </SimpleGrid>
      <Textarea
        label='Observaciones'
        placeholder='Área o cargo que lo usa, configuración, equipos…'
        autosize
        minRows={2}
        maxRows={5}
        value={form.notes}
        maxLength={BASELINE_LIMITS.notes}
        onChange={(e) => setForm({ ...form, notes: e.currentTarget.value })}
      />
      <Group justify='flex-end' gap='xs'>
        <Button variant='default' leftSection={<IconArrowLeft size={16} />} onClick={onCancel} disabled={saving}>
          Volver
        </Button>
        <Button leftSection={<IconDeviceFloppy size={16} />} onClick={() => void save()} loading={saving} disabled={!form.name.trim()}>
          {item ? 'Guardar cambios' : 'Registrar'}
        </Button>
      </Group>
    </Stack>
  );
}

/** Picks software already registered for a company and copies it to the section. */
function ImportPanel({
  section,
  existing,
  companies,
  defaultCompanyId,
  onCancel,
  onImported,
}: {
  section: BaselineSection;
  existing: BaselineItem[];
  companies: Company[];
  defaultCompanyId: number | null;
  onCancel: () => void;
  onImported: (text: string) => void;
}) {
  const [companyId, setCompanyId] = useState(defaultCompanyId == null ? '' : String(defaultCompanyId));
  const [items, setItems] = useState<SoftwareItem[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setItems(null);
    setPicked([]);
    setError(null);
    if (!companyId) return;
    let cancelled = false;
    send(`/api/it-dashboard/software?company=${companyId}`, 'GET')
      .then((j) => {
        if (!cancelled) setItems(((j.items ?? []) as SoftwareItem[]).filter((i) => i.kind === 'software'));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(messageOf(err));
      });
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  const present = new Set(existing.map(baselineKey));
  const isPresent = (i: SoftwareItem) => present.has(baselineKey({ section, companyId: i.companyId, name: i.description }));
  const q = query.trim().toLowerCase();
  const visible = (items ?? []).filter((i) => !q || `${i.description} ${i.provider}`.toLowerCase().includes(q));
  const available = visible.filter((i) => !isPresent(i)).map((i) => i.id);
  const allPicked = available.length > 0 && available.every((id) => picked.includes(id));

  const run = async () => {
    setSaving(true);
    setError(null);
    try {
      const r = await send(API, 'POST', { action: 'import', section, softwareIds: picked });
      const skipped = Number(r.skipped ?? 0);
      onImported(`Importados: ${r.imported ?? 0}.${skipped ? ` Omitidos por estar repetidos: ${skipped}.` : ''}`);
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  };

  return (
    <Stack gap='sm'>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
        <Select
          label='Empresa de origen'
          placeholder='Elija la empresa'
          data={companies.map((c) => ({ value: String(c.id), label: c.name }))}
          value={companyId || null}
          onChange={(v) => setCompanyId(v ?? '')}
          allowDeselect={false}
          searchable
          comboboxProps={COMBOBOX}
        />
        <TextInput label='Buscar' leftSection={<IconSearch size={16} />} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
      </SimpleGrid>
      {error ? <ErrorAlert text={error} /> : null}
      {!companyId ? (
        <Text size='sm' c='dimmed'>
          Elija una empresa para ver su software registrado.
        </Text>
      ) : !items ? (
        error ? null : <Skeleton height={160} />
      ) : !visible.length ? (
        <Text size='sm' c='dimmed'>
          {items.length ? 'Ningún software coincide con la búsqueda.' : 'Esta empresa no tiene software registrado.'}
        </Text>
      ) : (
        <>
          <Checkbox
            label='Seleccionar todos los que se muestran'
            checked={allPicked}
            disabled={!available.length}
            onChange={() => setPicked(allPicked ? picked.filter((id) => !available.includes(id)) : [...new Set([...picked, ...available])])}
          />
          <ScrollArea.Autosize mah='45vh' type='auto' offsetScrollbars>
            <Stack gap={6}>
              {visible.map((i) => {
                const already = isPresent(i);
                return (
                  <Paper key={i.id} withBorder radius='sm' px='sm' py={6}>
                    <Checkbox
                      label={i.description}
                      description={[already ? 'Ya está en esta sección' : '', categoryLabel(i.category), i.provider, i.version ? `Versión ${i.version}` : '']
                        .filter(Boolean)
                        .join(' · ')}
                      checked={picked.includes(i.id)}
                      disabled={already}
                      onChange={() => setPicked((cur) => (cur.includes(i.id) ? cur.filter((id) => id !== i.id) : [...cur, i.id]))}
                    />
                  </Paper>
                );
              })}
            </Stack>
          </ScrollArea.Autosize>
        </>
      )}
      <Group justify='flex-end' gap='xs'>
        <Button variant='default' leftSection={<IconArrowLeft size={16} />} onClick={onCancel} disabled={saving}>
          Volver
        </Button>
        <Button
          leftSection={<IconDownload size={16} />}
          onClick={() => void run()}
          loading={saving}
          disabled={!picked.length || picked.length > MAX_BASELINE_IMPORT}
        >
          {picked.length > MAX_BASELINE_IMPORT ? `Máximo ${MAX_BASELINE_IMPORT} por importación` : `Importar (${picked.length})`}
        </Button>
      </Group>
    </Stack>
  );
}

/** «Línea Base» window of Software: reference software and «Software Especializado» (2026-12-23). */
export default function SoftwareBaselineModal({
  opened,
  onClose,
  companyId,
  companyName,
  companies,
}: {
  opened: boolean;
  onClose: () => void;
  companyId: number | null;
  companyName: string;
  companies: Company[];
}) {
  const [items, setItems] = useState<BaselineItem[] | null>(null);
  const [view, setView] = useState<View>({ mode: 'list' });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const j = await send(`${API}${companyId == null ? '' : `?company=${companyId}`}`, 'GET');
      setItems((j.items ?? []) as BaselineItem[]);
    } catch (err) {
      setError(messageOf(err));
    }
  }, [companyId]);

  useEffect(() => {
    if (!opened) return;
    setView({ mode: 'list' });
    setNotice(null);
    setItems(null);
    void load();
  }, [opened, load]);

  const backToList = (text: string) => {
    setNotice(text);
    setView({ mode: 'list' });
    void load();
  };

  const remove = async (item: BaselineItem) => {
    if (!window.confirm(`¿Eliminar «${item.name}» de ${sectionLabel(item.section)}? El software registrado en la empresa no se borra.`)) return;
    setDeletingId(item.id);
    setError(null);
    try {
      await send(`${API}?id=${item.id}`, 'DELETE');
      backToList('Registro eliminado.');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setDeletingId(null);
    }
  };

  const title =
    view.mode === 'form'
      ? `${view.item ? 'Editar' : 'Registrar'} · ${sectionLabel(view.section)}`
      : view.mode === 'import'
        ? `Importar · ${sectionLabel(view.section)}`
        : 'Línea Base';

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size='xl'
      radius='md'
      centered
      zIndex={MODAL_Z}
      title={
        <Stack gap={0}>
          <Text fw={700}>{title}</Text>
          <Text size='xs' c='dimmed'>
            {companyName}
          </Text>
        </Stack>
      }
    >
      {view.mode === 'form' ? (
        <BaselineForm
          section={view.section}
          item={view.item}
          companies={companies}
          defaultCompanyId={companyId}
          onCancel={() => setView({ mode: 'list' })}
          onSaved={() => backToList(view.item ? 'Cambios guardados.' : 'Software registrado.')}
        />
      ) : view.mode === 'import' ? (
        <ImportPanel
          section={view.section}
          existing={items ?? []}
          companies={companies}
          defaultCompanyId={companyId}
          onCancel={() => setView({ mode: 'list' })}
          onImported={backToList}
        />
      ) : (
        <Stack gap='md'>
          {error ? <ErrorAlert text={error} /> : null}
          {notice ? (
            <Alert icon={<IconCheck size={18} />} color='teal' variant='light' withCloseButton onClose={() => setNotice(null)}>
              {notice}
            </Alert>
          ) : null}
          {!items ? (
            error ? null : <Skeleton height={220} />
          ) : (
            BASELINE_SECTIONS.map((s) => {
              const list = items.filter((i) => i.section === s.value);
              const { color, icon: Icon, empty } = SECTION_STYLE[s.value];
              return (
                <Paper key={s.value} withBorder radius='md' p='sm'>
                  <Stack gap='xs'>
                    <Group justify='space-between' gap='xs'>
                      <Group gap='xs'>
                        <ThemeIcon size='sm' radius='md' variant='light' color={color}>
                          <Icon size={14} />
                        </ThemeIcon>
                        <Title order={6} c={color}>
                          {s.label}
                        </Title>
                        <Badge size='xs' variant='light' color={color}>
                          {list.length}
                        </Badge>
                      </Group>
                      <Group gap='xs'>
                        <Button size='xs' variant='light' leftSection={<IconDownload size={14} />} onClick={() => setView({ mode: 'import', section: s.value })}>
                          Importar
                        </Button>
                        <Button size='xs' leftSection={<IconPlus size={14} />} onClick={() => setView({ mode: 'form', section: s.value, item: null })}>
                          Registrar
                        </Button>
                      </Group>
                    </Group>
                    {list.length ? (
                      <ScrollArea.Autosize mah='30vh' type='auto' offsetScrollbars>
                        <Stack gap={6}>
                          {list.map((i) => (
                            <Paper key={i.id} withBorder radius='sm' px='sm' py={6}>
                              <Group justify='space-between' wrap='nowrap' gap='sm'>
                                <Stack gap={0} style={{ minWidth: 0, flex: 1 }}>
                                  <Text size='sm' fw={600} lineClamp={1}>
                                    {i.name}
                                  </Text>
                                  <Text size='xs' c='dimmed' lineClamp={2}>
                                    {[i.company, categoryLabel(i.category), i.provider, i.version ? `Versión ${i.version}` : '', i.notes]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </Text>
                                </Stack>
                                <Group gap={4} wrap='nowrap'>
                                  <Tooltip label='Editar' withArrow zIndex={COMBOBOX.zIndex}>
                                    <ActionIcon
                                      size='sm'
                                      variant='subtle'
                                      aria-label={`Editar ${i.name}`}
                                      onClick={() => setView({ mode: 'form', section: i.section, item: i })}
                                    >
                                      <IconEdit size={15} />
                                    </ActionIcon>
                                  </Tooltip>
                                  <Tooltip label='Eliminar' withArrow zIndex={COMBOBOX.zIndex}>
                                    <ActionIcon
                                      size='sm'
                                      variant='subtle'
                                      color='red'
                                      aria-label={`Eliminar ${i.name}`}
                                      loading={deletingId === i.id}
                                      onClick={() => void remove(i)}
                                    >
                                      <IconTrash size={15} />
                                    </ActionIcon>
                                  </Tooltip>
                                </Group>
                              </Group>
                            </Paper>
                          ))}
                        </Stack>
                      </ScrollArea.Autosize>
                    ) : (
                      <Text size='xs' c='dimmed'>
                        {empty}
                      </Text>
                    )}
                  </Stack>
                </Paper>
              );
            })
          )}
        </Stack>
      )}
    </Modal>
  );
}
