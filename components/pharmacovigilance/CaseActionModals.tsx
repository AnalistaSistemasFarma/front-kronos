'use client';

import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Checkbox, Group, Modal, Select, Stack, Switch, Text, TextInput, Textarea } from '@mantine/core';
import { CASE_STATUSES, TEMPLATE_VARIABLES, caseStatusOf, renderTemplate } from '../../lib/pharmacovigilance/cases';

/**
 * Action windows of one pharmacovigilance case (2026-12-16): change status, send an e-mail
 * from a template, register a reply received by e-mail and add a note. Every action is stored
 * in the interactions history by the server.
 */

export type TemplateOption = { id: number; name: string; subject: string; body: string; statusKey: string | null };

export type CaseContext = {
  requestId: number;
  caseNumber: string;
  company: string;
  drug: string | null;
  receivedAt: string;
  statusKey: string;
  reporterName: string | null;
  reporterEmail: string | null;
  myName: string;
  /** Official company contact for client communication (Ryan / Farmalogica / OLP). */
  responsibleName: string | null;
};

async function post(url: string, body: unknown): Promise<{ ok: boolean; error?: string; warning?: string }> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => null)) as { error?: string; warning?: string } | null;
  if (!r.ok) return { ok: false, error: j?.error || 'No se pudo completar la acción.' };
  return { ok: true, warning: j?.warning };
}

function templateValues(c: CaseContext, statusKey: string): Record<string, string> {
  return {
    radicado: c.caseNumber,
    reportante: c.reporterName ?? '',
    empresa: c.company,
    medicamento: c.drug ?? '',
    'fecha_recepcion': new Date(c.receivedAt).toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: 'long', year: 'numeric' }),
    estado: caseStatusOf(statusKey).label,
    // Prefer the company contact so the reporter always sees Gabriela / Diana / Daniel.
    responsable: c.responsibleName || c.myName,
  };
}

const statusOptions = CASE_STATUSES.map((s) => ({ value: s.key, label: s.label }));

/** Change of status, optionally sent to the reporter by e-mail. */
export function StatusModal({ opened, onClose, ctx, onDone }: { opened: boolean; onClose: () => void; ctx: CaseContext; onDone: (warning?: string) => void }) {
  const [statusKey, setStatusKey] = useState<string | null>(ctx.statusKey);
  const [message, setMessage] = useState('');
  const [visible, setVisible] = useState(false);
  const [sendEmail, setSendEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened) {
      setStatusKey(ctx.statusKey);
      setMessage('');
      setVisible(false);
      setSendEmail(false);
      setError(null);
    }
  }, [opened, ctx.statusKey]);

  const submit = async () => {
    if (!statusKey) return;
    setBusy(true);
    setError(null);
    const r =
      sendEmail && ctx.reporterEmail
        ? await post(`/api/pharmacovigilance/requests/${ctx.requestId}/email`, {
            to: ctx.reporterEmail,
            subject: `Actualización de su reporte ${ctx.caseNumber}: ${caseStatusOf(statusKey).label}`,
            message: message || `Su reporte ${ctx.caseNumber} cambió al estado «${caseStatusOf(statusKey).label}».`,
            statusKey,
          })
        : await post(`/api/pharmacovigilance/requests/${ctx.requestId}/events`, { action: 'status', statusKey, message, visibility: visible ? 'reporter' : 'internal' });
    setBusy(false);
    if (!r.ok) return setError(r.error ?? null);
    onDone(r.warning);
  };

  return (
    <Modal opened={opened} onClose={onClose} title='Cambiar estado del caso' size='lg'>
      <Stack>
        <Select label='Nuevo estado' data={statusOptions} value={statusKey} onChange={setStatusKey} allowDeselect={false} />
        <Textarea label='Mensaje' placeholder='Qué se hizo o por qué cambia el estado' autosize minRows={3} maxRows={10} value={message} onChange={(e) => setMessage(e.currentTarget.value)} />
        <Switch checked={visible || sendEmail} disabled={sendEmail} onChange={(e) => setVisible(e.currentTarget.checked)} label='Visible para el reportante' />
        <Checkbox
          checked={sendEmail}
          disabled={!ctx.reporterEmail}
          onChange={(e) => setSendEmail(e.currentTarget.checked)}
          label={ctx.reporterEmail ? `Enviar también por correo a ${ctx.reporterEmail}` : 'El reporte no tiene correo del reportante'}
        />
        {error && <Alert color='red' variant='light'>{error}</Alert>}
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={submit} loading={busy} disabled={!statusKey}>
            Guardar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** E-mail to the reporter from a template, sent from the mailbox of the person in charge. */
export function EmailModal({
  opened,
  onClose,
  ctx,
  templates,
  onDone,
}: {
  opened: boolean;
  onClose: () => void;
  ctx: CaseContext;
  templates: TemplateOption[];
  onDone: (warning?: string) => void;
}) {
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [statusKey, setStatusKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened) {
      setTemplateId(null);
      setTo(ctx.reporterEmail ?? '');
      setSubject(`Su reporte ${ctx.caseNumber}`);
      setMessage('');
      setStatusKey(null);
      setError(null);
    }
  }, [opened, ctx.reporterEmail, ctx.caseNumber]);

  const applyTemplate = (id: string | null) => {
    setTemplateId(id);
    const t = templates.find((x) => String(x.id) === id);
    if (!t) return;
    const values = templateValues(ctx, t.statusKey ?? ctx.statusKey);
    setSubject(renderTemplate(t.subject, values));
    setMessage(renderTemplate(t.body, values));
    setStatusKey(t.statusKey);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await post(`/api/pharmacovigilance/requests/${ctx.requestId}/email`, {
      to: to.trim(),
      subject,
      message,
      templateId: templateId ? Number(templateId) : null,
      statusKey,
    });
    setBusy(false);
    if (!r.ok) return setError(r.error ?? null);
    onDone(r.warning);
  };

  return (
    <Modal opened={opened} onClose={onClose} title='Enviar correo al reportante' size='xl'>
      <Stack>
        <Select
          label='Plantilla'
          placeholder={templates.length ? 'Elija una plantilla (opcional)' : 'No hay plantillas configuradas'}
          data={templates.map((t) => ({ value: String(t.id), label: t.name }))}
          value={templateId}
          onChange={applyTemplate}
          clearable
          disabled={templates.length === 0}
        />
        <TextInput label='Para' value={to} onChange={(e) => setTo(e.currentTarget.value)} required />
        <TextInput label='Asunto' value={subject} onChange={(e) => setSubject(e.currentTarget.value)} required maxLength={250} />
        <Textarea
          label='Mensaje'
          description='Puede usar **negrita** y listas con guiones. No incluya datos clínicos del paciente.'
          autosize
          minRows={8}
          maxRows={18}
          value={message}
          onChange={(e) => setMessage(e.currentTarget.value)}
          required
        />
        <Select label='Cambiar el estado del caso a' placeholder='Sin cambio de estado' data={statusOptions} value={statusKey} onChange={setStatusKey} clearable />
        <Text size='xs' c='dimmed'>
          El correo sale desde su buzón (módulo Correo) y queda en el historial del caso como «vía correo», visible para el reportante.
        </Text>
        {error && <Alert color='red' variant='light'>{error}</Alert>}
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={submit} loading={busy} disabled={!to.trim() || !subject.trim() || !message.trim()}>
            Enviar correo
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Reply received by e-mail: pasted into the history so the trace stays complete. */
export function EmailInModal({ opened, onClose, ctx, onDone }: { opened: boolean; onClose: () => void; ctx: CaseContext; onDone: () => void }) {
  const [from, setFrom] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened) {
      setFrom(ctx.reporterEmail ?? '');
      setSubject(`RE: Su reporte ${ctx.caseNumber}`);
      setMessage('');
      setError(null);
    }
  }, [opened, ctx.reporterEmail, ctx.caseNumber]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await post(`/api/pharmacovigilance/requests/${ctx.requestId}/events`, { action: 'email_in', emailFrom: from.trim(), emailSubject: subject, message });
    setBusy(false);
    if (!r.ok) return setError(r.error ?? null);
    onDone();
  };

  return (
    <Modal opened={opened} onClose={onClose} title='Registrar respuesta recibida por correo' size='lg'>
      <Stack>
        <TextInput label='De' value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput label='Asunto' value={subject} onChange={(e) => setSubject(e.currentTarget.value)} maxLength={250} />
        <Textarea label='Texto del correo' placeholder='Pegue aquí la respuesta del reportante' autosize minRows={6} maxRows={18} value={message} onChange={(e) => setMessage(e.currentTarget.value)} required />
        {error && <Alert color='red' variant='light'>{error}</Alert>}
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={submit} loading={busy} disabled={!message.trim()}>
            Registrar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Internal note (or visible for the reporter, without e-mail). */
export function NoteModal({ opened, onClose, ctx, onDone }: { opened: boolean; onClose: () => void; ctx: CaseContext; onDone: () => void }) {
  const [message, setMessage] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened) {
      setMessage('');
      setVisible(false);
      setError(null);
    }
  }, [opened]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await post(`/api/pharmacovigilance/requests/${ctx.requestId}/events`, { action: 'note', message, visibility: visible ? 'reporter' : 'internal' });
    setBusy(false);
    if (!r.ok) return setError(r.error ?? null);
    onDone();
  };

  return (
    <Modal opened={opened} onClose={onClose} title='Agregar nota' size='lg'>
      <Stack>
        <Textarea label='Nota' autosize minRows={4} maxRows={14} value={message} onChange={(e) => setMessage(e.currentTarget.value)} required />
        <Switch checked={visible} onChange={(e) => setVisible(e.currentTarget.checked)} label='Visible para el reportante (no se envía correo)' />
        {error && <Alert color='red' variant='light'>{error}</Alert>}
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={submit} loading={busy} disabled={!message.trim()}>
            Guardar nota
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Help text with the template variables (templates screen). */
export function TemplateVariablesHelp() {
  const text = useMemo(() => TEMPLATE_VARIABLES.map((v) => `{{${v.key}}} ${v.label}`).join(' · '), []);
  return (
    <Text size='xs' c='dimmed'>
      Variables: {text}
    </Text>
  );
}
