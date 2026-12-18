'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Menu,
  Select,
  Stack,
  Text,
  ThemeIcon,
  Timeline,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconChevronDown,
  IconFileTypePdf,
  IconInbox,
  IconMail,
  IconMailForward,
  IconNote,
  IconProgress,
  IconSend,
  IconShieldHeart,
} from '@tabler/icons-react';
import { PanelCard, panelStyles as ps } from '../ui/panel/Panel';
import {
  EmailInModal,
  EmailModal,
  NoteModal,
  StatusModal,
  type CaseContext,
  type TemplateOption,
} from './CaseActionModals';
import {
  CLASSIFICATIONS,
  caseStatusOf,
  classificationOf,
  eventTitle,
  type CaseEvent,
} from '../../lib/pharmacovigilance/cases';

/**
 * Case management block inside the normal request screen (view-request).
 * Status, classification, e-mail/notes and the interactions history live here;
 * form fields and workflow tasks stay in the solicitud UI.
 */

type PanelDetail = {
  request: { id: number; consecutive: string | null; company: string; createdAt: string };
  summary: { serious: boolean; seriousness: string | null; drug: string | null };
  case: { status: string; classification: string; available: boolean };
  events: CaseEvent[];
  reporter: { name: string | null; email: string | null };
  responsible: { name: string; email: string | null; userId: string } | null;
  canManage: boolean;
  me: { name: string };
  templates: TemplateOption[];
};

type ModalKey = 'status' | 'email' | 'emailIn' | 'note' | null;

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short' });
}

function eventIcon(e: CaseEvent) {
  switch (e.type) {
    case 'email_out':
      return <IconMailForward size={14} />;
    case 'email_in':
      return <IconInbox size={14} />;
    case 'note':
      return <IconNote size={14} />;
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

export default function PharmacovigilanceCasePanel({
  requestId,
  mb,
}: {
  requestId: number;
  /** Kept for call-site parity with other request detail panels (Sales/Purchase). */
  mb?: string | number;
}) {
  const [data, setData] = useState<PanelDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalKey>(null);
  const [savingClass, setSavingClass] = useState(false);
  const [loading, setLoading] = useState(true);
  const [downloadingDossier, setDownloadingDossier] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await fetch(`/api/pharmacovigilance/requests/${requestId}`, { cache: 'no-store' });
      if (r.status === 403 || r.status === 404) {
        setData(null);
        return;
      }
      const j = (await r.json().catch(() => null)) as (PanelDetail & { error?: string }) | null;
      if (!r.ok || !j?.request) throw new Error(j?.error || 'No se pudo cargar el caso.');
      setData(j);
    } catch (e) {
      setError((e as Error).message);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [requestId]);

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
            responsibleName: data.responsible?.name ?? null,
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
      body: JSON.stringify({
        action: 'classification',
        classification: value,
        message: `Clasificado como «${classificationOf(value).label}».`,
      }),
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

  const downloadDossier = async () => {
    if (!data) return;
    setDownloadingDossier(true);
    setNotice(null);
    try {
      const r = await fetch(`/api/pharmacovigilance/requests/${data.request.id}/dossier`, { cache: 'no-store' });
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        setNotice(j?.error || 'No se pudo generar el expediente.');
        return;
      }
      const blob = await r.blob();
      const cd = r.headers.get('Content-Disposition') || '';
      const match = /filename="([^"]+)"/i.exec(cd);
      const fileName = match?.[1] || `Expediente-${data.request.consecutive || data.request.id}.pdf`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice('Expediente descargado.');
      void load();
    } catch {
      setNotice('No se pudo descargar el expediente. Revise su conexión e intente de nuevo.');
    } finally {
      setDownloadingDossier(false);
    }
  };

  if (loading) {
    return (
      <div className={ps.root} style={{ background: 'transparent', marginBottom: 24 }}>
        <PanelCard>
          <Group justify='center' py='md'>
            <Loader size='sm' />
          </Group>
        </PanelCard>
      </div>
    );
  }

  if (!data || !ctx) {
    if (error) {
      return (
        <Alert color='red' variant='light' mb={mb ?? 'lg'}>
          {error}
        </Alert>
      );
    }
    return null;
  }

  const status = caseStatusOf(data.case.status);
  const actionsEnabled = data.case.available && data.canManage;
  const ordered = [...data.events].reverse();

  return (
    <div className={ps.root} style={{ background: 'transparent', marginBottom: mb ?? 24 }}>
      <Stack gap='md'>
        {notice && (
          <Alert
            color={/no se pudo|error|falló|revise/i.test(notice) ? 'red' : 'teal'}
            variant='light'
            withCloseButton
            onClose={() => setNotice(null)}
          >
            {notice}
          </Alert>
        )}
        {!data.case.available && (
          <Alert color='yellow' variant='light' title='Gestión de casos sin instalar'>
            Falta correr en la base el SQL 2026-12-16-pharmacovigilance-cases. Las acciones están desactivadas.
          </Alert>
        )}

        <PanelCard
          title='Farmacovigilancia'
          description={
            data.responsible
              ? `Responsable del caso: ${data.responsible.name}. Estado, clasificación y correos con el reportante.`
              : 'Estado del caso, clasificación y acciones. Los datos del reporte y las tareas están más abajo, en la solicitud.'
          }
          actions={
            <Group gap='xs' wrap='wrap' justify='flex-end'>
              {data.canManage && (
                <Button
                  size='xs'
                  radius='xl'
                  color='red'
                  variant='light'
                  leftSection={<IconFileTypePdf size={14} />}
                  loading={downloadingDossier}
                  onClick={() => void downloadDossier()}
                >
                  Expediente PDF
                </Button>
              )}
              <Button
                size='xs'
                radius='xl'
                leftSection={<IconSend size={14} />}
                onClick={() => setModal('email')}
                disabled={!actionsEnabled}
              >
                Enviar correo
              </Button>
              <Button
                size='xs'
                radius='xl'
                variant='light'
                leftSection={<IconProgress size={14} />}
                onClick={() => setModal('status')}
                disabled={!actionsEnabled}
              >
                Cambiar estado
              </Button>
              <Menu position='bottom-end' withinPortal>
                <Menu.Target>
                  <Button size='xs' radius='xl' variant='default' rightSection={<IconChevronDown size={12} />} disabled={!actionsEnabled}>
                    Más
                  </Button>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item leftSection={<IconInbox size={16} />} onClick={() => setModal('emailIn')}>
                    Registrar respuesta por correo
                  </Menu.Item>
                  <Menu.Item leftSection={<IconNote size={16} />} onClick={() => setModal('note')}>
                    Agregar nota interna
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </Group>
          }
        >
          <Group justify='space-between' align='flex-start' wrap='wrap' gap='md' mb='md'>
            <Stack gap={8}>
              <Group gap='xs' wrap='wrap'>
                <ThemeIcon size={28} radius='xl' color='teal' variant='light'>
                  <IconShieldHeart size={16} />
                </ThemeIcon>
                <Badge color={status.color} size='lg' styles={{ label: { textTransform: 'none' } }}>
                  {status.label}
                </Badge>
                <Badge
                  color={classificationOf(data.case.classification).color}
                  variant='light'
                  size='lg'
                  styles={{ label: { textTransform: 'none' } }}
                >
                  {classificationOf(data.case.classification).label}
                </Badge>
                {data.summary.serious && (
                  <Badge
                    color='red'
                    variant='outline'
                    size='lg'
                    leftSection={<IconAlertTriangle size={14} />}
                    styles={{ label: { textTransform: 'none' } }}
                  >
                    Reportante: {data.summary.seriousness}
                  </Badge>
                )}
              </Group>
              {data.responsible && (
                <Text size='sm'>
                  <b>Responsable:</b> {data.responsible.name}
                  {data.responsible.email ? ` · ${data.responsible.email}` : ''}
                </Text>
              )}
              <Text size='sm'>
                <b>Reportante:</b> {data.reporter.name ?? '—'}
                {data.reporter.email ? ` · ${data.reporter.email}` : ''}
              </Text>
              {data.summary.drug && (
                <Text size='sm'>
                  <b>Medicamento:</b> {data.summary.drug}
                </Text>
              )}
            </Stack>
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
          </Group>

          <Text fw={700} size='sm' mb={4}>
            Historial del caso
          </Text>
          <Text size='xs' c='dimmed' mb='md'>
            {data.events.length} registro(s) · lo más reciente arriba. Las notas generales de la solicitud siguen en el historial de abajo.
          </Text>
          {ordered.length === 0 ? (
            <Text size='sm' c='dimmed'>
              Sin interacciones todavía.
            </Text>
          ) : (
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
                        <Badge
                          size='xs'
                          color='blue'
                          variant='filled'
                          leftSection={<IconMail size={10} />}
                          styles={{ label: { textTransform: 'none' } }}
                        >
                          Vía correo
                        </Badge>
                      )}
                      <Badge
                        size='xs'
                        variant='light'
                        color={e.visibility === 'reporter' ? 'teal' : 'gray'}
                        styles={{ label: { textTransform: 'none' } }}
                      >
                        {e.visibility === 'reporter' ? 'Visible para el reportante' : 'Nota interna'}
                      </Badge>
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
          )}
        </PanelCard>
      </Stack>

      <StatusModal opened={modal === 'status'} onClose={() => setModal(null)} ctx={ctx} onDone={done('Estado actualizado.')} />
      <EmailModal
        opened={modal === 'email'}
        onClose={() => setModal(null)}
        ctx={ctx}
        templates={data.templates}
        onDone={done('Correo enviado y registrado en el historial.')}
      />
      <EmailInModal opened={modal === 'emailIn'} onClose={() => setModal(null)} ctx={ctx} onDone={done('Respuesta registrada en el historial.')} />
      <NoteModal opened={modal === 'note'} onClose={() => setModal(null)} ctx={ctx} onDone={done('Nota guardada.')} />
    </div>
  );
}
