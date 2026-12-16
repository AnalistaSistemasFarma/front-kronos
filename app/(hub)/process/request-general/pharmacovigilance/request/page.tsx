'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Alert,
  Badge,
  Button,
  Card,
  Grid,
  Group,
  Loader,
  Menu,
  Select,
  Stack,
  Table,
  Text,
  ThemeIcon,
  Timeline,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconChecklist,
  IconChevronDown,
  IconFileDownload,
  IconFileTypePdf,
  IconInbox,
  IconMail,
  IconMailForward,
  IconNote,
  IconProgress,
  IconSend,
} from '@tabler/icons-react';
import { RequestsHeader, RequestsPage } from '../../../../../../components/request-general/list/RequestListUi';
import {
  EmailInModal,
  EmailModal,
  NoteModal,
  StatusModal,
  type CaseContext,
  type TemplateOption,
} from '../../../../../../components/pharmacovigilance/CaseActionModals';
import {
  CLASSIFICATIONS,
  caseStatusOf,
  classificationOf,
  eventTitle,
  type CaseEvent,
} from '../../../../../../lib/pharmacovigilance/cases';

/**
 * Detail of one pharmacovigilance case (2026-12-15; case management 2026-12-16):
 * actions, interactions history (status, notes, e-mails sent and received), report data,
 * tasks and the dossier in PDF.
 */

type Detail = {
  request: {
    id: number;
    consecutive: string | null;
    company: string;
    process: string;
    createdAt: string;
    status: string;
    statusId: number;
  };
  summary: { serious: boolean; seriousness: string | null; drug: string | null };
  sections: { key: string; title: string; fields: { label: string; value: string }[] }[];
  tasks: { id: number; task: string; status: string; assigned: string | null; endDate: string | null; resolvedAt: string | null }[];
  case: { status: string; classification: string; available: boolean };
  events: CaseEvent[];
  reporter: { name: string | null; email: string | null };
  canManage: boolean;
  me: { name: string };
  templates: TemplateOption[];
};

type ModalKey = 'status' | 'email' | 'emailIn' | 'note' | null;

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short' });
}

function eventIcon(e: CaseEvent) {
  switch (e.type) {
    case 'email_out':
      return <IconMailForward size={14} />;
    case 'email_in':
      return <IconInbox size={14} />;
    case 'note':
      return <IconNote size={14} />;
    case 'dossier':
      return <IconFileDownload size={14} />;
    case 'classification':
      return <IconAlertTriangle size={14} />;
    default:
      return <IconProgress size={14} />;
  }
}

function eventColor(e: CaseEvent): string {
  if (e.type === 'email_out' || e.type === 'email_in') return 'blue';
  if (e.type === 'status' || e.type === 'received') return caseStatusOf(e.statusKey).color;
  if (e.type === 'classification') return 'red';
  return 'gray';
}

function History({ events }: { events: CaseEvent[] }) {
  const ordered = [...events].reverse();
  return (
    <Timeline bulletSize={26} lineWidth={2} active={ordered.length}>
      {ordered.map((e) => (
        <Timeline.Item
          key={`${e.type}-${e.id}-${e.createdAt}`}
          color={eventColor(e)}
          bullet={
            <ThemeIcon size={26} radius='xl' color={eventColor(e)}>
              {eventIcon(e)}
            </ThemeIcon>
          }
          title={
            <Group gap={6} wrap='wrap'>
              <Text size='sm' fw={700}>
                {eventTitle(e)}
              </Text>
              {e.channel === 'email' && (
                <Badge size='xs' color='blue' variant='filled' leftSection={<IconMail size={10} />} styles={{ label: { textTransform: 'none' } }}>
                  Vía correo
                </Badge>
              )}
              <Badge size='xs' variant='light' color={e.visibility === 'reporter' ? 'teal' : 'gray'} styles={{ label: { textTransform: 'none' } }}>
                {e.visibility === 'reporter' ? 'Visible para el reportante' : 'Nota interna'}
              </Badge>
              {e.statusKey && e.type !== 'received' && e.type !== 'status' && (
                <Badge size='xs' variant='outline' color={caseStatusOf(e.statusKey).color} styles={{ label: { textTransform: 'none' } }}>
                  {`Estado: ${caseStatusOf(e.statusKey).label}`}
                </Badge>
              )}
            </Group>
          }
        >
          <Text size='xs' c='dimmed'>
            {formatDateTime(e.createdAt)} · {e.createdByName || 'Sistema'}
          </Text>
          {(e.emailSubject || e.emailTo) && (
            <Text size='xs' c='dimmed' mt={2}>
              {e.emailTo ? `${e.type === 'email_in' ? 'De' : 'Para'}: ${e.emailTo}` : ''}
              {e.emailSubject ? ` · Asunto: ${e.emailSubject}` : ''}
            </Text>
          )}
          {e.message && (
            <Text size='sm' mt={4} style={{ whiteSpace: 'pre-wrap' }}>
              {e.message}
            </Text>
          )}
        </Timeline.Item>
      ))}
    </Timeline>
  );
}

function Content() {
  const sp = useSearchParams();
  const id = Number.parseInt(sp.get('id') ?? '', 10);
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalKey>(null);
  const [savingClass, setSavingClass] = useState(false);

  const load = useCallback(async () => {
    if (!Number.isInteger(id) || id <= 0) {
      setError('No se indicó el reporte.');
      return;
    }
    try {
      const r = await fetch(`/api/pharmacovigilance/requests/${id}`, { cache: 'no-store' });
      const j = (await r.json().catch(() => null)) as (Detail & { error?: string }) | null;
      if (!r.ok || !j?.request) throw new Error(j?.error || 'No se pudo cargar el reporte.');
      setData(j);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const caseNumber = data ? data.request.consecutive || `#${data.request.id}` : '';
  const ctx: CaseContext | null = useMemo(
    () =>
      data
        ? {
            requestId: data.request.id,
            caseNumber,
            company: data.request.company,
            drug: data.summary.drug,
            receivedAt: data.request.createdAt,
            statusKey: data.case.status,
            reporterName: data.reporter.name,
            reporterEmail: data.reporter.email,
            myName: data.me.name,
          }
        : null,
    [data, caseNumber]
  );

  const done = (message: string) => (warning?: string) => {
    setModal(null);
    setNotice(warning || message);
    void load();
  };

  const classify = async (value: string | null) => {
    if (!value || !data || value === data.case.classification) return;
    setSavingClass(true);
    const r = await fetch(`/api/pharmacovigilance/requests/${data.request.id}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'classification', classification: value, message: `Clasificado como «${classificationOf(value).label}».` }),
    });
    setSavingClass(false);
    if (!r.ok) {
      const j = (await r.json().catch(() => null)) as { error?: string } | null;
      setNotice(j?.error || 'No se pudo clasificar el caso.');
      return;
    }
    setNotice('Clasificación guardada.');
    void load();
  };

  const status = data ? caseStatusOf(data.case.status) : null;
  const actionsEnabled = Boolean(data?.case.available);

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={[
          { title: 'Procesos', href: '/process' },
          { title: 'Solicitudes Farmacovigilancia', href: '/process/request-general/pharmacovigilance' },
          { title: data?.request.consecutive || (Number.isInteger(id) ? `#${id}` : 'Reporte') },
        ]}
        title={data ? `Caso ${caseNumber}` : 'Caso de farmacovigilancia'}
        subtitle={data ? `${data.request.company} · ${data.request.process} · Recibido ${formatDateTime(data.request.createdAt)}` : 'Detalle del reporte de evento adverso'}
        actions={
          data ? (
            <>
              <Button variant='default' radius='xl' leftSection={<IconArrowLeft size={16} />} component={Link} href='/process/request-general/pharmacovigilance'>
                Volver
              </Button>
              {data.canManage && (
                <Button
                  radius='xl'
                  color='red'
                  variant='light'
                  leftSection={<IconFileTypePdf size={16} />}
                  component='a'
                  href={`/api/pharmacovigilance/requests/${data.request.id}/dossier`}
                  onClick={() => setTimeout(() => void load(), 3000)}
                >
                  Descargar expediente
                </Button>
              )}
              <Button
                radius='xl'
                variant='default'
                leftSection={<IconChecklist size={16} />}
                component={Link}
                href={`/process/request-general/view-activities?requestId=${data.request.id}&from=assigned-activities`}
              >
                Tareas
              </Button>
            </>
          ) : undefined
        }
      />

      {error ? (
        <Alert color='red' variant='light' mt='md'>
          {error}
        </Alert>
      ) : !data || !ctx || !status ? (
        <Group justify='center' py='xl'>
          <Loader size='sm' />
        </Group>
      ) : (
        <Stack gap='md' mt='md'>
          {notice && (
            <Alert color='teal' variant='light' withCloseButton onClose={() => setNotice(null)}>
              {notice}
            </Alert>
          )}
          {!data.case.available && (
            <Alert color='yellow' variant='light' title='Gestión de casos sin instalar'>
              Falta correr en la base el SQL 2026-12-16-pharmacovigilance-cases. Las acciones están desactivadas.
            </Alert>
          )}

          <Card shadow='sm' radius='md' withBorder p='lg'>
            <Group justify='space-between' align='flex-start' wrap='wrap' gap='md'>
              <Stack gap={6}>
                <Group gap='xs' wrap='wrap'>
                  <Badge color={status.color} size='lg' styles={{ label: { textTransform: 'none' } }}>
                    {status.label}
                  </Badge>
                  <Badge color={classificationOf(data.case.classification).color} variant='light' size='lg' styles={{ label: { textTransform: 'none' } }}>
                    {classificationOf(data.case.classification).label}
                  </Badge>
                  {data.summary.serious && (
                    <Badge color='red' variant='outline' size='lg' leftSection={<IconAlertTriangle size={14} />} styles={{ label: { textTransform: 'none' } }}>
                      Reportante: {data.summary.seriousness}
                    </Badge>
                  )}
                </Group>
                <Text size='sm'>
                  <b>Reportante:</b> {data.reporter.name ?? '—'} {data.reporter.email ? `· ${data.reporter.email}` : ''}
                </Text>
                {data.summary.drug && (
                  <Text size='sm'>
                    <b>Medicamento:</b> {data.summary.drug}
                  </Text>
                )}
              </Stack>
              <Stack gap='xs' align='flex-end'>
                <Group gap='xs' wrap='wrap' justify='flex-end'>
                  <Button leftSection={<IconSend size={16} />} onClick={() => setModal('email')} disabled={!actionsEnabled}>
                    Enviar correo
                  </Button>
                  <Button variant='light' leftSection={<IconProgress size={16} />} onClick={() => setModal('status')} disabled={!actionsEnabled}>
                    Cambiar estado
                  </Button>
                  <Menu position='bottom-end' withinPortal>
                    <Menu.Target>
                      <Button variant='default' rightSection={<IconChevronDown size={14} />} disabled={!actionsEnabled}>
                        Más
                      </Button>
                    </Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item leftSection={<IconInbox size={16} />} onClick={() => setModal('emailIn')}>
                        Registrar respuesta recibida por correo
                      </Menu.Item>
                      <Menu.Item leftSection={<IconNote size={16} />} onClick={() => setModal('note')}>
                        Agregar nota interna
                      </Menu.Item>
                    </Menu.Dropdown>
                  </Menu>
                </Group>
                <Select
                  label='Clasificación del caso'
                  data={CLASSIFICATIONS.map((c) => ({ value: c.key, label: c.label }))}
                  value={data.case.classification}
                  onChange={classify}
                  allowDeselect={false}
                  disabled={!actionsEnabled || savingClass}
                  w={220}
                  size='xs'
                />
              </Stack>
            </Group>
          </Card>

          <Grid gutter='md'>
            <Grid.Col span={{ base: 12, lg: 7 }}>
              <Card shadow='sm' radius='md' withBorder p='lg'>
                <Group justify='space-between' mb='md'>
                  <Text fw={700}>Historial de interacciones</Text>
                  <Text size='xs' c='dimmed'>
                    {data.events.length} registro(s) · lo más reciente arriba
                  </Text>
                </Group>
                <History events={data.events} />
              </Card>
            </Grid.Col>
            <Grid.Col span={{ base: 12, lg: 5 }}>
              <Stack gap='md'>
                {data.sections.map((s) => (
                  <Card key={s.key} shadow='sm' radius='md' withBorder p='lg'>
                    <Text fw={700} mb='xs'>
                      {s.title}
                    </Text>
                    <Stack gap={6}>
                      {s.fields.map((f) => (
                        <div key={f.label}>
                          <Text size='xs' c='dimmed'>
                            {f.label}
                          </Text>
                          <Text size='sm' style={{ whiteSpace: 'pre-wrap' }}>
                            {f.value}
                          </Text>
                        </div>
                      ))}
                    </Stack>
                  </Card>
                ))}
                <Card shadow='sm' radius='md' withBorder p='lg'>
                  <Text fw={700} mb='xs'>
                    Tareas del flujo
                  </Text>
                  {data.tasks.length === 0 ? (
                    <Text size='sm' c='dimmed'>
                      El reporte aún no tiene tareas.
                    </Text>
                  ) : (
                    <Table striped fz='sm'>
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th>Tarea</Table.Th>
                          <Table.Th>Responsable</Table.Th>
                          <Table.Th>Estado</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {data.tasks.map((t) => (
                          <Table.Tr key={t.id}>
                            <Table.Td>{t.task}</Table.Td>
                            <Table.Td>{t.assigned ?? '—'}</Table.Td>
                            <Table.Td>{t.status}</Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  )}
                </Card>
              </Stack>
            </Grid.Col>
          </Grid>

          <StatusModal opened={modal === 'status'} onClose={() => setModal(null)} ctx={ctx} onDone={done('Estado actualizado.')} />
          <EmailModal opened={modal === 'email'} onClose={() => setModal(null)} ctx={ctx} templates={data.templates} onDone={done('Correo enviado y registrado en el historial.')} />
          <EmailInModal opened={modal === 'emailIn'} onClose={() => setModal(null)} ctx={ctx} onDone={done('Respuesta registrada en el historial.')} />
          <NoteModal opened={modal === 'note'} onClose={() => setModal(null)} ctx={ctx} onDone={done('Nota guardada.')} />
        </Stack>
      )}
    </RequestsPage>
  );
}

export default function PharmacovigilanceRequestPage() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
