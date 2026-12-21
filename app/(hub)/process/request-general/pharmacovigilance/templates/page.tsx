'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  NumberInput,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { IconArrowLeft, IconPencil, IconPlus } from '@tabler/icons-react';
import { RequestsHeader, RequestsPage } from '../../../../../../components/request-general/list/RequestListUi';
import { TemplateVariablesHelp } from '../../../../../../components/pharmacovigilance/CaseActionModals';
import { CASE_STATUSES, caseStatusOf } from '../../../../../../lib/pharmacovigilance/cases';

/**
 * E-mail templates of the pharmacovigilance module (2026-12-16). Only users with
 * «Gestionar farmacovigilancia». A template without company is shared by every company.
 */

type Template = {
  id: number;
  companyId: number | null;
  name: string;
  subject: string;
  body: string;
  statusKey: string | null;
  active: boolean;
  displayOrder: number;
  /** null = both programs. */
  program: string | null;
};

const EMPTY: Template = { id: 0, companyId: null, name: '', subject: '', body: '', statusKey: null, active: true, displayOrder: 0, program: null };

const PROGRAM_OPTIONS = [
  { value: '', label: 'Farmacovigilancia y Tecnovigilancia' },
  { value: 'pharmacovigilance', label: 'Solo Farmacovigilancia' },
  { value: 'technovigilance', label: 'Solo Tecnovigilancia' },
];

function programLabel(program: string | null): string {
  return PROGRAM_OPTIONS.find((o) => o.value === (program ?? ''))?.label ?? 'Ambos';
}

function Content() {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Template | null>(null);
  // Programs the user manages; with only one, new templates belong to it.
  const [programs, setPrograms] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/pharmacovigilance/templates', { cache: 'no-store' });
      const j = (await r.json().catch(() => null)) as { templates?: Template[]; available?: boolean; programs?: string[]; error?: string } | null;
      if (!r.ok || !j?.templates) throw new Error(j?.error || 'No se pudieron cargar las plantillas.');
      setTemplates(j.templates);
      setAvailable(j.available !== false);
      setPrograms(Array.isArray(j.programs) ? j.programs : []);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    setSaveError(null);
    const r = await fetch('/api/pharmacovigilance/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...editing, id: editing.id || null }),
    });
    setSaving(false);
    if (!r.ok) {
      const j = (await r.json().catch(() => null)) as { error?: string } | null;
      setSaveError(j?.error || 'No se pudo guardar.');
      return;
    }
    setEditing(null);
    void load();
  };

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={[
          { title: 'Procesos', href: '/process' },
          { title: 'Solicitudes Farmacovigilancia', href: '/process/request-general/pharmacovigilance' },
          { title: 'Plantillas de correo' },
        ]}
        title='Plantillas de correo'
        subtitle='Textos para escribirle al reportante desde cada caso. Las variables entre llaves se llenan solas al enviar.'
        actions={
          <>
            <Button variant='default' radius='xl' leftSection={<IconArrowLeft size={16} />} component={Link} href='/process/request-general/pharmacovigilance'>
              Volver
            </Button>
            <Button radius='xl' leftSection={<IconPlus size={16} />} onClick={() => setEditing({ ...EMPTY, program: programs.length === 1 ? programs[0] : null })} disabled={!available}>
              Nueva plantilla
            </Button>
          </>
        }
      />

      {error ? (
        <Alert color='red' variant='light' mt='md'>
          {error}
        </Alert>
      ) : !templates ? (
        <Group justify='center' py='xl'>
          <Loader size='sm' />
        </Group>
      ) : (
        <Card shadow='sm' radius='md' withBorder mt='md'>
          {!available && (
            <Alert color='yellow' variant='light' mb='md'>
              Falta correr en la base el SQL 2026-12-16-pharmacovigilance-cases.
            </Alert>
          )}
          <Table striped highlightOnHover fz='sm'>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Nombre</Table.Th>
                <Table.Th>Asunto</Table.Th>
                <Table.Th>Cambia el estado a</Table.Th>
                <Table.Th>Programa</Table.Th>
                <Table.Th>Alcance</Table.Th>
                <Table.Th>Activa</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {templates.map((t) => (
                <Table.Tr key={t.id}>
                  <Table.Td fw={600}>{t.name}</Table.Td>
                  <Table.Td>{t.subject}</Table.Td>
                  <Table.Td>{t.statusKey ? caseStatusOf(t.statusKey).label : '—'}</Table.Td>
                  <Table.Td>{programLabel(t.program)}</Table.Td>
                  <Table.Td>{t.companyId === null ? 'Todas las empresas' : `Empresa ${t.companyId}`}</Table.Td>
                  <Table.Td>
                    <Badge color={t.active ? 'teal' : 'gray'} variant='light'>
                      {t.active ? 'Sí' : 'No'}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Button size='xs' variant='subtle' leftSection={<IconPencil size={14} />} onClick={() => setEditing({ ...t })}>
                      Editar
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {templates.length === 0 && (
            <Text size='sm' c='dimmed' ta='center' py='lg'>
              No hay plantillas.
            </Text>
          )}
        </Card>
      )}

      <Modal opened={Boolean(editing)} onClose={() => setEditing(null)} title={editing?.id ? 'Editar plantilla' : 'Nueva plantilla'} size='xl'>
        {editing && (
          <Stack>
            <TextInput label='Nombre' value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.currentTarget.value })} maxLength={120} required />
            <TextInput label='Asunto' value={editing.subject} onChange={(e) => setEditing({ ...editing, subject: e.currentTarget.value })} maxLength={250} required />
            <Textarea
              label='Texto'
              description='Puede usar **negrita** y listas con guiones.'
              autosize
              minRows={8}
              maxRows={20}
              value={editing.body}
              onChange={(e) => setEditing({ ...editing, body: e.currentTarget.value })}
              required
            />
            <TemplateVariablesHelp />
            <Select
              label='Programa'
              data={PROGRAM_OPTIONS}
              value={editing.program ?? ''}
              onChange={(v) => setEditing({ ...editing, program: v ? v : null })}
              allowDeselect={false}
            />
            <Group grow>
              <Select
                label='Al enviarla, cambiar el estado a'
                placeholder='Sin cambio'
                clearable
                data={CASE_STATUSES.map((s) => ({ value: s.key, label: s.label }))}
                value={editing.statusKey}
                onChange={(v) => setEditing({ ...editing, statusKey: v })}
              />
              <NumberInput label='Orden' min={0} max={999} value={editing.displayOrder} onChange={(v) => setEditing({ ...editing, displayOrder: Number(v) || 0 })} />
            </Group>
            <Switch label='Activa' checked={editing.active} onChange={(e) => setEditing({ ...editing, active: e.currentTarget.checked })} />
            {saveError && <Alert color='red' variant='light'>{saveError}</Alert>}
            <Group justify='flex-end'>
              <Button variant='default' onClick={() => setEditing(null)}>
                Cancelar
              </Button>
              <Button onClick={save} loading={saving} disabled={!editing.name.trim() || !editing.subject.trim() || !editing.body.trim()}>
                Guardar
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </RequestsPage>
  );
}

export default function PharmacovigilanceTemplatesPage() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
