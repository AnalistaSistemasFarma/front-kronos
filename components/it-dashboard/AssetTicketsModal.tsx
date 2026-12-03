'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { IconAlertCircle, IconPlus, IconTicket, IconX } from '@tabler/icons-react';
import { TICKET_PRIORITIES, TICKET_SITES, TICKET_TYPES, type AssetTicket } from '../../lib/it-dashboard/assetTickets';

type Option = { value: string; label: string };

const EMPTY = {
  caseType: 'Incidente',
  priority: 'Media',
  site: 'Administrativa',
  subject: '',
  description: '',
  categoryId: '',
  subcategoryId: '',
  activityId: '',
  departmentId: '',
  technicianId: '',
};

function statusColor(s: string): string {
  const v = s.toLowerCase();
  if (v.startsWith('cerrad') || v.startsWith('resuelt')) return 'teal';
  if (v.startsWith('cancel')) return 'gray';
  if (v.startsWith('abiert')) return 'red';
  return 'blue';
}

function formatTime(iso: string | null): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Bogota' }).format(new Date(iso));
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error('No se pudo cargar la lista.');
  return (await r.json()) as T;
}

/**
 * «Tickets asociados» of a hardware asset (2026-12-03): help-desk cases
 * linked to the asset and a form to create a new one already linked.
 */
export default function AssetTicketsModal({
  assetId,
  assetName,
  opened,
  onClose,
}: {
  assetId: number;
  assetName: string;
  opened: boolean;
  onClose: () => void;
}) {
  const [tickets, setTickets] = useState<AssetTicket[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [categories, setCategories] = useState<Option[]>([]);
  const [subcategories, setSubcategories] = useState<Option[]>([]);
  const [activities, setActivities] = useState<Option[]>([]);
  const [departments, setDepartments] = useState<Option[]>([]);
  const [technicians, setTechnicians] = useState<Option[]>([]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await fetch(`/api/it-dashboard/assets/${assetId}/tickets`, { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? 'No se pudieron cargar los tickets.');
      setTickets(j.tickets as AssetTicket[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
    }
  }, [assetId]);

  useEffect(() => {
    if (!opened) return;
    setTickets(null);
    setCreating(false);
    setNotice(null);
    void load();
  }, [opened, load]);

  // Catalogs of «Crear Nuevo Caso», loaded when the form opens.
  useEffect(() => {
    if (!creating || categories.length) return;
    void (async () => {
      try {
        const [cats, deps, techs] = await Promise.all([
          getJson<Array<{ id_category: number; category: string }>>('/api/help-desk/categories'),
          getJson<Array<{ id_department: number; department: string }>>('/api/help-desk/departments'),
          getJson<Array<{ id_subprocess_user_company: number; name: string }>>('/api/help-desk/technical'),
        ]);
        setCategories(cats.map((c) => ({ value: String(c.id_category), label: c.category.trim() })));
        setDepartments(deps.map((d) => ({ value: String(d.id_department), label: d.department.trim() })));
        setTechnicians(techs.map((t) => ({ value: String(t.id_subprocess_user_company), label: t.name })));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No se pudieron cargar las listas.');
      }
    })();
  }, [creating, categories.length]);

  useEffect(() => {
    setSubcategories([]);
    if (!form.categoryId) return;
    void getJson<Array<{ id_subcategory: number; subcategory: string }>>(`/api/help-desk/subcategories?category_id=${form.categoryId}`)
      .then((rows) => setSubcategories(rows.map((s) => ({ value: String(s.id_subcategory), label: s.subcategory.trim() }))))
      .catch(() => setSubcategories([]));
  }, [form.categoryId]);

  useEffect(() => {
    setActivities([]);
    if (!form.subcategoryId) return;
    void getJson<Array<{ id_activity: number; activity: string }>>(`/api/help-desk/activities?subcategory_id=${form.subcategoryId}`)
      .then((rows) => setActivities(rows.map((a) => ({ value: String(a.id_activity), label: a.activity.trim() }))))
      .catch(() => setActivities([]));
  }, [form.subcategoryId]);

  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    setSaving(true);
    setError(null);
    setFields({});
    try {
      const r = await fetch(`/api/it-dashboard/assets/${assetId}/tickets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, technicianId: form.technicianId || null }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (j.fields) setFields(j.fields as Record<string, string>);
        throw new Error(j.error ?? 'No se pudo crear el ticket.');
      }
      setTickets(j.tickets as AssetTicket[]);
      setNotice(`Ticket #${j.id} creado y asociado a este activo.`);
      setCreating(false);
      setForm(EMPTY);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
    } finally {
      setSaving(false);
    }
  };

  const sel = { comboboxProps: { zIndex: 700, withinPortal: true }, searchable: true, size: 'xs' as const };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size='60rem'
      radius='md'
      centered
      zIndex={600}
      title={
        <Group gap='xs'>
          <IconTicket size={20} />
          <Text fw={700}>{`Tickets asociados · ${assetName}`}</Text>
        </Group>
      }
    >
      <Stack gap='sm'>
        {error ? (
          <Alert color='red' variant='light' icon={<IconAlertCircle size={18} />} withCloseButton onClose={() => setError(null)}>
            {error}
          </Alert>
        ) : null}
        {notice ? (
          <Alert color='teal' variant='light' withCloseButton onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        ) : null}

        <Group justify='space-between'>
          <Text size='sm' c='dimmed'>
            {tickets ? `${tickets.length} ticket${tickets.length === 1 ? '' : 's'} de mesa de ayuda asociados a este activo` : ''}
          </Text>
          {!creating ? (
            <Button size='xs' leftSection={<IconPlus size={14} />} onClick={() => setCreating(true)}>
              Crear ticket
            </Button>
          ) : null}
        </Group>

        {creating ? (
          <Paper withBorder radius='md' p='md'>
            <Stack gap='sm'>
              <Group justify='space-between'>
                <Text fw={600} size='sm'>
                  Nuevo ticket asociado a este activo
                </Text>
                <Button size='compact-xs' variant='subtle' color='gray' leftSection={<IconX size={12} />} onClick={() => setCreating(false)}>
                  Cancelar
                </Button>
              </Group>
              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing='sm'>
                <Select {...sel} label='Tipo de solicitud' data={[...TICKET_TYPES]} value={form.caseType} onChange={(v) => set({ caseType: v ?? '' })} error={fields.caseType} allowDeselect={false} />
                <Select {...sel} label='Prioridad' data={[...TICKET_PRIORITIES]} value={form.priority} onChange={(v) => set({ priority: v ?? '' })} error={fields.priority} allowDeselect={false} />
                <Select {...sel} label='Sitio' data={[...TICKET_SITES]} value={form.site} onChange={(v) => set({ site: v ?? '' })} error={fields.site} allowDeselect={false} />
                <Select {...sel} label='Categoría' data={categories} value={form.categoryId || null} onChange={(v) => set({ categoryId: v ?? '', subcategoryId: '', activityId: '' })} error={fields.categoryId} />
                <Select {...sel} label='Subcategoría' data={subcategories} value={form.subcategoryId || null} onChange={(v) => set({ subcategoryId: v ?? '', activityId: '' })} error={fields.subcategoryId} disabled={!form.categoryId} />
                <Select {...sel} label='Actividad' data={activities} value={form.activityId || null} onChange={(v) => set({ activityId: v ?? '' })} error={fields.activityId} disabled={!form.subcategoryId} />
                <Select {...sel} label='Departamento' data={departments} value={form.departmentId || null} onChange={(v) => set({ departmentId: v ?? '' })} error={fields.departmentId} />
                <Select {...sel} label='Técnico (opcional)' data={technicians} value={form.technicianId || null} onChange={(v) => set({ technicianId: v ?? '' })} error={fields.technicianId} clearable />
              </SimpleGrid>
              <TextInput size='xs' label='Asunto' maxLength={200} value={form.subject} onChange={(e) => set({ subject: e.currentTarget.value })} error={fields.subject} description='Se guarda con la etiqueta del activo al inicio.' />
              <Textarea size='xs' label='Descripción detallada' autosize minRows={3} maxRows={8} maxLength={4000} value={form.description} onChange={(e) => set({ description: e.currentTarget.value })} error={fields.description} />
              <Group justify='flex-end'>
                <Button size='xs' loading={saving} onClick={() => void save()}>
                  Crear ticket
                </Button>
              </Group>
            </Stack>
          </Paper>
        ) : null}

        {!tickets ? (
          error ? null : <Skeleton height={120} />
        ) : tickets.length === 0 ? (
          <Text size='sm' c='dimmed' ta='center' py='md'>
            Este activo aún no tiene tickets asociados.
          </Text>
        ) : (
          <ScrollArea.Autosize mah={380} type='auto'>
            <Table striped highlightOnHover fz='sm'>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>#</Table.Th>
                  <Table.Th>Asunto</Table.Th>
                  <Table.Th>Tipo</Table.Th>
                  <Table.Th>Prioridad</Table.Th>
                  <Table.Th>Estado</Table.Th>
                  <Table.Th>Técnico</Table.Th>
                  <Table.Th>Creado</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {tickets.map((t) => (
                  <Table.Tr key={t.id}>
                    <Table.Td>
                      <Anchor href={`/process/help-desk/view-ticket?id=${t.id}`} target='_blank' size='sm'>
                        {t.id}
                      </Anchor>
                    </Table.Td>
                    <Table.Td>{t.subject}</Table.Td>
                    <Table.Td>{t.caseType}</Table.Td>
                    <Table.Td>{t.priority}</Table.Td>
                    <Table.Td>
                      <Badge size='sm' variant='light' color={statusColor(t.status)}>
                        {t.status || '—'}
                      </Badge>
                    </Table.Td>
                    <Table.Td>{t.technician ?? 'Sin asignar'}</Table.Td>
                    <Table.Td>{formatTime(t.createdAt)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea.Autosize>
        )}
      </Stack>
    </Modal>
  );
}
