'use client';

import { Badge, Button, Card, Group, Modal, MultiSelect, NumberInput, Select, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconArrowNarrowRight } from '@tabler/icons-react';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { LINK_MAX_PER_DAY, type AgentLink, type LinkMode, type LinkState } from '../../../lib/agent-controls/link-rules';
import { companyLabel, formatMoment } from '../../../lib/agent-controls/wording';
import { postControls, type ControlsData } from './types';

const MODE: Record<LinkMode, string> = { query: 'Solo consulta', action: 'Consulta y pide acciones, con aprobación' };
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** Who asks whom. The other agent answers with the permissions of the person there, never with more. */
export function LinksCard({ data, state, onSaved }: { data: ControlsData; state: LinkState; onSaved: () => Promise<void> }) {
  const code = data.agent.code;
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ to: '', areas: [] as string[], companies: [] as string[], mode: 'query' as LinkMode, maxPerDay: 50 as number | string, until: inDays(30), reason: '' });
  const targets = state.targets.filter((t) => t.code !== code);
  const target = targets.find((t) => t.code === form.to);
  const areaLabel = (link: AgentLink, area: string) => state.targets.find((t) => t.code === link.to)?.areas.find((a) => a.id === area)?.label ?? area;

  const send = async (body: Record<string, unknown>) => {
    setSaving(true);
    try {
      await postControls({ agent: code, ...body });
      toast.success('Cambio guardado. Los dos agentes lo aplican en unos segundos.');
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar.');
    }
    setConfirming(false);
    await onSaved();
    setSaving(false);
  };

  return (
    <Card withBorder radius='md' data-testid='agent-links'>
      <Stack gap='sm'>
        <Group justify='space-between' gap='xs'>
          <Title order={3} size='h4'>
            Preguntas entre agentes
          </Title>
          {data.canManage && targets.length > 0 && (
            <Button size='xs' variant='light' onClick={() => setOpen(true)} data-testid='agent-link-new'>
              Crear enlace
            </Button>
          )}
        </Group>
        <Text size='sm' c='dimmed'>
          Apagado por defecto. Un enlace va en una sola dirección. El otro agente responde con los permisos que la persona tiene allá. Correo, reuniones, chats, asistencia y memoria nunca responden.
        </Text>
        {!state.links.length && <Text size='sm'>No hay enlaces activos.</Text>}
        {state.links.map((l) => (
          <Group key={l.id} justify='space-between' align='flex-start' gap='xs' data-testid='agent-link'>
            <div style={{ flex: '1 1 14rem', minWidth: 0, overflowWrap: 'anywhere' }}>
              <Group gap={6}>
                <Badge variant={l.from === code ? 'filled' : 'light'} color='blue' tt='none'>
                  {l.fromName}
                </Badge>
                <IconArrowNarrowRight size={18} aria-label='le pregunta a' />
                <Badge variant={l.to === code ? 'filled' : 'light'} color='blue' tt='none'>
                  {l.toName}
                </Badge>
              </Group>
              <Text size='sm' mt={4}>
                {l.areas.map((a) => areaLabel(l, a)).join(', ')}
                {l.companies.length > 0 && ` · ${l.companies.map(companyLabel).join(', ')}`}
              </Text>
              <Text size='xs' c='dimmed'>
                {MODE[l.mode]} · hasta {l.maxPerDay} al día · {new Date(l.endsAt).getTime() <= Date.now() ? 'venció el' : 'hasta el'} {formatMoment(l.endsAt)} · {l.reason} · {l.createdBy}
              </Text>
              <Text size='xs' c='dimmed' data-testid='agent-link-use'>
                Últimos 30 días: {l.answered} respondidas, {l.refused} rechazadas
              </Text>
            </div>
            {data.canManage && (
              <Button size='xs' color='red' variant='light' disabled={saving} onClick={() => void send({ action: 'link-end', id: l.id })} data-testid='agent-link-end'>
                Cerrar
              </Button>
            )}
          </Group>
        ))}
      </Stack>
      <Modal opened={open} onClose={() => (setOpen(false), setConfirming(false))} title={`${data.agent.name} le pregunta a otro agente`} centered>
        <Stack>
          <Select label='A qué agente' data={targets.map((t) => ({ value: t.code, label: t.name }))} value={form.to || null} onChange={(v) => setForm({ ...form, to: v ?? '', areas: [], companies: [] })} data-testid='agent-link-to' />
          <MultiSelect label='Áreas' data={(target?.areas ?? []).map((a) => ({ value: a.id, label: a.label }))} value={form.areas} onChange={(v) => setForm({ ...form, areas: v })} disabled={!target} data-testid='agent-link-areas' />
          <MultiSelect label='Empresas' description='Vacío: solo preguntas que no son de una empresa.' data={(target?.companies ?? []).map((c) => ({ value: c, label: companyLabel(c) }))} value={form.companies} onChange={(v) => setForm({ ...form, companies: v })} disabled={!target} data-testid='agent-link-companies' />
          <Select label='Permiso' data={[{ value: 'query', label: MODE.query }, { value: 'action', label: MODE.action }]} value={form.mode} onChange={(v) => v && setForm({ ...form, mode: v as LinkMode })} allowDeselect={false} />
          <SimpleGrid cols={2}>
            <NumberInput label='Máximo al día' min={1} max={LINK_MAX_PER_DAY} allowDecimal={false} value={form.maxPerDay} onChange={(v) => setForm({ ...form, maxPerDay: v })} />
            <TextInput type='date' label='Hasta' value={form.until} min={inDays(1)} max={inDays(365)} onChange={(e) => setForm({ ...form, until: e.currentTarget.value })} />
          </SimpleGrid>
          <TextInput label='Motivo' value={form.reason} onChange={(e) => setForm({ ...form, reason: e.currentTarget.value })} maxLength={300} data-testid='agent-link-reason' />
          {confirming && (
            <Text size='sm' c='orange'>
              {data.agent.name} podrá preguntarle a {target?.name}. Cada pregunta queda registrada en los dos agentes. ¿Lo confirma?
            </Text>
          )}
          <Button
            color={confirming ? 'orange' : undefined}
            loading={saving}
            disabled={!form.to || !form.areas.length || !form.reason.trim() || !form.until}
            onClick={() => (confirming ? void send({ action: 'link-add', ...form, endsAt: `${form.until}T23:59:00-05:00`, confirmed: true }) : setConfirming(true))}
            data-testid='agent-link-save'
          >
            {confirming ? 'Sí, crear el enlace' : 'Crear enlace'}
          </Button>
        </Stack>
      </Modal>
    </Card>
  );
}
