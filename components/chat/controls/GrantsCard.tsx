'use client';

import { Badge, Button, Card, Group, Modal, Select, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
import { useState } from 'react';
import toast from 'react-hot-toast';
import type { Access, Grantable } from '../../../lib/agent-controls/engine';
import { KINDS, type GrantState } from '../../../lib/agent-controls/grant-rules';
import { companyLabel, formatMoment, LIMIT_LABEL } from '../../../lib/agent-controls/wording';
import { postControls, type ControlsData } from './types';

const EMPTY = { kind: 'site', account: '', company: '', resource: '', folder: '', access: 'read' as Access, until: '', reason: '' };

/** Opens a site, a folder, a mailbox or the attendance data for the agent. The list of kinds, companies and access comes from the code of the agent. */
export function GrantsCard({ data, state, grantable, onSaved }: { data: ControlsData; state: GrantState; grantable: Grantable[]; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const kinds = grantable.filter((g) => KINDS[g.kind]);
  if (!kinds.length) return null;
  const sites = kinds.find((g) => g.kind === (form?.kind ?? 'site')) ?? kinds[0];
  const isSite = form?.kind === 'site';
  const isAccount = form?.kind === 'drive' || form?.kind === 'mailbox';
  const chosen = isSite ? state.directory.find((d) => String(d.id) === form?.resource) : form?.company ? { label: isAccount ? form.account : KINDS.attendance, company: form.company, sensitive: true } : undefined;
  const complete = isSite ? Boolean(form?.resource) : Boolean(form?.company) && (!isAccount || form!.account.includes('@')) && (form?.kind !== 'drive' || Boolean(form.folder.trim()));
  const open = new Set(state.grants.filter((g) => !g.folder).map((g) => `${g.company}/${g.code}`));
  const options = state.directory.filter((d) => d.kind === 'site' && d.company === form?.company && !open.has(`${d.company}/${d.code}`));

  const send = async (body: Record<string, unknown>) => {
    setSaving(true);
    try {
      await postControls({ agent: data.agent.code, ...body });
      toast.success('Cambio guardado. El agente lo aplica en unos segundos.');
      setForm(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar.');
    }
    setConfirming(false);
    await onSaved();
    setSaving(false);
  };
  const change = (patch: Partial<typeof EMPTY>) => {
    setConfirming(false);
    setForm((f) => (f ? { ...f, ...patch } : f));
  };

  return (
    <Card withBorder radius='md' data-testid='agent-grants'>
      <Stack gap='sm'>
        <Group justify='space-between' gap='xs'>
          <Title order={3} size='h4'>
            Recursos habilitados desde aquí
          </Title>
          {data.canManage && (
            <Button size='xs' variant='light' onClick={() => setForm(EMPTY)} data-testid='agent-grant-new'>
              Habilitar un recurso
            </Button>
          )}
        </Group>
        <Text size='sm' c='dimmed'>
          Sitios, carpetas, buzones y asistencia. Se suman a la política base. Los datos personales protegidos siguen bloqueados en todos.
        </Text>
        {!state.grants.length && <Text size='sm'>No hay recursos adicionales.</Text>}
        {state.grants.map((g) => (
          <Group key={g.id} justify='space-between' align='flex-start' gap='xs' data-testid='agent-grant'>
            <div style={{ flex: '1 1 14rem', minWidth: 0, overflowWrap: 'anywhere' }}>
              <Group gap={6}>
                <Text size='sm'>
                  {companyLabel(g.company)} · {KINDS[g.kind]}: {g.label}
                  {g.folder && ` · carpeta ${g.folder}`}
                </Text>
                {g.sensitive && <Badge color='red' variant='light' tt='none'>Sensible</Badge>}
              </Group>
              <Text size='xs' c='dimmed'>
                {g.access === 'write' ? 'Lee y escribe' : 'Lee'} · {g.endsAt ? `${new Date(g.endsAt).getTime() <= Date.now() ? 'venció el' : 'hasta el'} ${formatMoment(g.endsAt)}` : 'sin fecha final'} · {g.reason} · {g.createdBy}
              </Text>
              <Text size='xs' c='dimmed'>{LIMIT_LABEL[(g.folder ? 'runtime' : kinds.find((k) => k.kind === g.kind)?.companies[g.company]) ?? 'runtime']}</Text>
            </div>
            {data.canManage && (
              <Button size='xs' color='red' variant='light' disabled={saving} onClick={() => void send({ action: 'grant-end', id: g.id })} data-testid='agent-grant-end'>
                Retirar
              </Button>
            )}
          </Group>
        ))}
      </Stack>
      <Modal opened={form !== null} onClose={() => (setForm(null), setConfirming(false))} title='Habilitar un recurso' centered>
        {form && (
          <Stack>
            <Select label='Tipo' data={kinds.map((k) => ({ value: k.kind, label: KINDS[k.kind] }))} value={form.kind} onChange={(v) => v && change({ ...EMPTY, kind: v, reason: form.reason })} allowDeselect={false} data-testid='agent-grant-kind' />
            <Select label='Empresa' data={Object.keys(sites.companies).map((c) => ({ value: c, label: companyLabel(c) }))} value={form.company || null} onChange={(v) => change({ company: v ?? '', resource: '', folder: '' })} data-testid='agent-grant-company' />
            {form.company && (
              <Text size='xs' c={sites.companies[form.company] === 'server' ? 'dimmed' : 'orange'} data-testid='agent-grant-limit'>
                {LIMIT_LABEL[sites.companies[form.company]]}
                {isSite && !sites.folders[form.company] && ' En esta empresa el agente lee las listas de otros sitios, no sus archivos.'}
              </Text>
            )}
            {isSite && (
              <Select label='Sitio' searchable data={options.map((d) => ({ value: String(d.id), label: d.sensitive ? `${d.label} (sensible)` : d.label }))} value={form.resource || null} onChange={(v) => change({ resource: v ?? '' })} disabled={!form.company} nothingFoundMessage='No está en la lista. Pida que lo agreguen.' data-testid='agent-grant-site' />
            )}
            {isAccount && <TextInput label='Cuenta' placeholder={`persona@${sites.domains?.[form.company] ?? 'empresa.com'}`} value={form.account} disabled={!form.company} onChange={(e) => change({ account: e.currentTarget.value })} data-testid='agent-grant-account' />}
            {chosen?.sensitive && (
              <Text size='sm' c='red' data-testid='agent-grant-sensitive'>
                {isAccount ? 'Es la cuenta de una persona: debe existir su autorización. ' : ''}Puede tener datos personales protegidos por la Ley 1581. Habilitarlo no permite entregar salarios, salud, cédulas ni procesos disciplinarios. Explique bien el motivo.
              </Text>
            )}
            {form.company && sites.folders[form.company] && <TextInput label={form.kind === 'drive' ? 'Carpeta' : 'Solo una carpeta (opcional)'} placeholder='Informes/2026' value={form.folder} onChange={(e) => change({ folder: e.currentTarget.value })} maxLength={400} data-testid='agent-grant-folder' />}
            <SimpleGrid cols={2}>
              <Select label='Permiso' description={sites.access.includes('write') ? undefined : 'Este agente solo puede leer.'} data={[{ value: 'read', label: 'Leer' }, ...(sites.access.includes('write') ? [{ value: 'write', label: 'Leer y escribir' }] : [])]} value={form.access} onChange={(v) => v && change({ access: v as Access })} allowDeselect={false} />
              <TextInput type='date' label='Hasta (opcional)' description='Vacío: sin fecha final.' value={form.until} onChange={(e) => change({ until: e.currentTarget.value })} />
            </SimpleGrid>
            <TextInput label='Motivo' value={form.reason} onChange={(e) => change({ reason: e.currentTarget.value })} maxLength={300} data-testid='agent-grant-reason' />
            {confirming && chosen && (
              <Text size='sm' c='orange'>
                {data.agent.name} podrá leer {form.folder ? `la carpeta ${form.folder} de ` : ''}{chosen.label} de {companyLabel(chosen.company)}. ¿Lo confirma?
              </Text>
            )}
            <Button
              color={confirming ? 'orange' : undefined}
              loading={saving}
              disabled={!complete || !form.reason.trim()}
              onClick={() => (confirming ? void send({ action: 'grant-add', ...(isSite ? { resource: Number(form.resource) } : { kind: form.kind, company: form.company, account: form.account }), folder: form.folder, access: form.access, endsAt: form.until ? `${form.until}T23:59:00-05:00` : null, reason: form.reason, confirmed: true }) : setConfirming(true))}
              data-testid='agent-grant-save'
            >
              {confirming ? 'Sí, habilitar' : 'Habilitar'}
            </Button>
          </Stack>
        )}
      </Modal>
    </Card>
  );
}
