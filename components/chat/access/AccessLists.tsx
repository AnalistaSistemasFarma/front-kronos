'use client';

import { Badge, Button, Card, Divider, Group, Modal, Select, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { CATALOG, type AccessRule, type Effect, type Level } from '../../../lib/agent-access/engine';
import { EFFECT_TINT, EFFECT_WORD, LEVEL_LABEL, scopeText, targetText, TEMPLATES } from '../../../lib/agent-access/rules';
import type { AccessAgent, AccessProposal, StoredAccessRule } from '../../../lib/agent-access/store';
import { companyLabel, formatMoment } from '../../../lib/agent-controls/wording';
import { AuthorLine } from '../controls/AuthorLine';
import { postAccess, type AccessData } from './types';

const nameOf = (data: AccessData) => (code: string) => data.agents.find((a) => a.agent === code)?.name ?? code;

function useSend(onSaved: () => Promise<void>) {
  const [saving, setSaving] = useState(false);
  const send = async (body: Record<string, unknown>, done: string) => {
    setSaving(true);
    try {
      await postAccess(body);
      toast.success(done);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar.');
      return false;
    } finally {
      await onSaved();
      setSaving(false);
    }
  };
  return { saving, send };
}

/** Rules of one level or of one agent, with who wrote each one. */
export function RuleList({ data, rules, scopes, agent, onSaved }: { data: AccessData; rules: StoredAccessRule[]; scopes: Level[]; agent?: AccessAgent; onSaved: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<number | null>(null);
  const { saving, send } = useSend(onSaved);
  return (
    <Card withBorder radius='md' data-testid='access-rules'>
      <Stack gap='sm'>
        <Group justify='space-between'>
          <Title order={3} size='h4'>
            {agent ? 'Reglas de este agente' : 'Reglas'}
          </Title>
          <Button size='xs' leftSection={<IconPlus size={16} />} onClick={() => setOpen(true)} data-testid='access-rule-new'>
            Agregar regla
          </Button>
        </Group>
        {!rules.length && <Text size='sm'>No hay reglas.</Text>}
        {rules.map((r) => (
          <Stack key={r.id} gap={6} data-testid='access-rule'>
            <Group justify='space-between' align='flex-start' gap='xs'>
              <div style={{ flex: '1 1 14rem', minWidth: 0, overflowWrap: 'anywhere' }}>
                <Group gap={6}>
                  <Badge tt='none' variant='light' color={EFFECT_TINT[r.effect]}>
                    {EFFECT_WORD[r.effect]}
                  </Badge>
                  <Text size='sm' fw={500}>
                    {targetText(r)}
                    {r.company !== '*' && ` · datos de ${r.company}`}
                  </Text>
                </Group>
                <Text size='xs' c='dimmed'>
                  {scopeText(r, nameOf(data))} · {r.reason}
                  {r.ends_at && ` · hasta ${formatMoment(r.ends_at)}`}
                </Text>
              </div>
              <Button size='xs' color='red' variant={removing === r.id ? 'filled' : 'light'} disabled={saving} onClick={() => (removing === r.id ? void send({ action: 'rule-end', id: r.id, confirmed: true }, 'Regla retirada.') : setRemoving(r.id))} data-testid='access-rule-end'>
                {removing === r.id ? 'Confirmar' : 'Retirar'}
              </Button>
            </Group>
            <AuthorLine email={r.created_by} author={data.authors[r.created_by]} at={r.created_at} />
            <Divider />
          </Stack>
        ))}
      </Stack>
      {open && <RuleForm data={data} scopes={scopes} agent={agent} onClose={() => setOpen(false)} onSaved={onSaved} />}
    </Card>
  );
}

function RuleForm({ data, scopes, agent, onClose, onSaved }: { data: AccessData; scopes: Level[]; agent?: AccessAgent; onClose: () => void; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState({ scope: scopes[0], key: agent?.agent ?? '', person: '', what: '', company: '*', effect: 'deny' as Effect, until: '', reason: '' });
  const [asking, setAsking] = useState(false);
  const { saving, send } = useSend(onSaved);
  const set = (patch: Partial<typeof form>) => {
    setAsking(false);
    setForm((f) => ({ ...f, ...patch }));
  };
  const [kind, target] = form.what === '*' ? ['all', '*'] : form.what.split(':');
  const fn = CATALOG.functions.find((f) => kind === 'function' && f.id === target);
  const byCompany = kind !== 'function' || fn?.by_company;
  const people = [...new Set((agent ? [agent.owner, ...agent.users] : data.agents.flatMap((a) => [a.owner, ...a.users])).filter((p): p is string => Boolean(p)))].sort();
  const rule: Omit<AccessRule, 'id' | 'ends_at'> = {
    scope: form.scope, key: form.scope === 'global' || (form.scope === 'person' && !agent) ? '*' : form.key, person: form.scope === 'person' ? form.person : null,
    target_kind: (kind || 'function') as AccessRule['target_kind'], target: target ?? '', company: byCompany ? form.company : '*', effect: form.effect,
  };
  const save = async () => {
    if (form.effect !== 'deny' && !asking) return setAsking(true);
    if (await send({ action: 'rule-add', ...rule, reason: form.reason, ends_at: form.until ? `${form.until}T23:59:00-05:00` : null, confirmed: true }, 'Regla guardada.')) onClose();
    else setAsking(false);
  };
  return (
    <Modal opened onClose={onClose} title='Agregar regla' centered>
      <Stack>
        <Select label='A quién se aplica' data={scopes.map((s) => ({ value: s, label: s === 'person' && !agent ? 'Persona, en todos los agentes' : LEVEL_LABEL[s] }))} value={form.scope} onChange={(v) => v && set({ scope: v as Level, key: agent?.agent ?? '' })} allowDeselect={false} data-testid='access-form-scope' />
        {form.scope === 'company' && <Select label='Agentes de la empresa' data={data.companies.map((c) => ({ value: c, label: companyLabel(c) }))} value={form.key || null} onChange={(v) => set({ key: v ?? '' })} />}
        {form.scope === 'template' && <Select label='Plantilla' data={Object.entries(TEMPLATES).map(([value, label]) => ({ value, label }))} value={form.key || null} onChange={(v) => set({ key: v ?? '' })} data-testid='access-form-template' />}
        {form.scope === 'person' && <Select label='Persona' searchable data={people} value={form.person || null} onChange={(v) => set({ person: v ?? '' })} />}
        <Select
          label='Función o área' searchable data-testid='access-form-target' value={form.what || null} onChange={(v) => set({ what: v ?? '' })}
          data={[
            { group: 'Todo', items: [{ value: '*', label: 'Todas las funciones (solo bloquear)' }] },
            { group: 'Áreas', items: CATALOG.areas.map((a) => ({ value: `area:${a.id}`, label: `Área ${a.label}` })) },
            { group: 'Funciones', items: CATALOG.functions.filter((f) => !f.always).map((f) => ({ value: `function:${f.id}`, label: f.label })) },
          ]}
        />
        <SimpleGrid cols={2}>
          <Select label='Efecto' data={(['deny', 'confirm', 'allow'] as const).map((e) => ({ value: e, label: EFFECT_WORD[e] }))} value={form.effect} onChange={(v) => v && set({ effect: v as Effect })} allowDeselect={false} data-testid='access-form-effect' />
          <Select label='Datos de' data={[{ value: '*', label: 'Todas las empresas' }, ...data.companies.map((c) => ({ value: c, label: companyLabel(c) }))]} value={byCompany ? form.company : '*'} disabled={!byCompany} onChange={(v) => v && set({ company: v })} allowDeselect={false} />
        </SimpleGrid>
        <TextInput type='date' label='Hasta (opcional)' value={form.until} onChange={(e) => set({ until: e.currentTarget.value })} />
        <TextInput label='Motivo' value={form.reason} maxLength={300} onChange={(e) => set({ reason: e.currentTarget.value })} data-testid='access-form-reason' />
        {asking && (
          <Text size='sm' c='orange'>
            {EFFECT_WORD[form.effect]}: {targetText(rule)}. Se aplica a: {scopeText(rule, nameOf(data))}. ¿Lo confirma?
          </Text>
        )}
        <Button loading={saving} disabled={!form.what || !form.reason.trim()} color={asking ? 'orange' : undefined} onClick={() => void save()} data-testid='access-form-save'>
          {asking ? 'Sí, guardar' : 'Guardar regla'}
        </Button>
      </Stack>
    </Modal>
  );
}

/** Access that an agent has today outside this screen. Accepting writes it as a rule; nothing changes in the agent. */
export function ProposalList({ data, proposals, onSaved }: { data: AccessData; proposals: AccessProposal[]; onSaved: () => Promise<void> }) {
  const [asking, setAsking] = useState<number | null>(null);
  const { saving, send } = useSend(onSaved);
  return (
    <Card withBorder radius='md' data-testid='access-proposals'>
      <Stack gap='sm'>
        <Title order={3} size='h4'>
          Accesos que ya existen
        </Title>
        <Text size='sm' c='dimmed'>
          Salen de los conectores actuales. Aceptar solo los escribe como regla aquí. No cambia ni reinicia al agente.
        </Text>
        {!proposals.length && <Text size='sm'>No hay propuestas pendientes.</Text>}
        {proposals.map((p) => (
          <Group key={p.id} justify='space-between' align='flex-start' gap='xs' data-testid='access-proposal'>
            <div style={{ flex: '1 1 14rem', minWidth: 0, overflowWrap: 'anywhere' }}>
              <Text size='sm'>
                <b>{nameOf(data)(p.agent)}</b> · {CATALOG.functions.find((f) => f.id === p.fn)?.label ?? p.fn}
                {p.company !== '*' && ` · ${p.company}`}
              </Text>
              <Text size='xs' c='dimmed'>
                {p.detail}
              </Text>
            </div>
            <Group gap={6}>
              <Button size='xs' variant={asking === p.id ? 'filled' : 'light'} color={asking === p.id ? 'orange' : undefined} disabled={saving} onClick={() => (asking === p.id ? void send({ action: 'proposal', id: p.id, accept: true, confirmed: true }, 'Propuesta aceptada.') : setAsking(p.id))} data-testid='access-proposal-accept'>
                {asking === p.id ? 'Confirmar' : 'Aceptar'}
              </Button>
              <Button size='xs' variant='default' disabled={saving} onClick={() => void send({ action: 'proposal', id: p.id, accept: false }, 'Propuesta rechazada.')}>
                Rechazar
              </Button>
            </Group>
          </Group>
        ))}
      </Stack>
    </Card>
  );
}

const ACTION: Record<string, string> = {
  'first-rules': 'Creó las reglas iniciales', 'rule-added': 'Agregó una regla', 'rule-ended': 'Retiró una regla', profile: 'Cambió el perfil de un agente', owner: 'Registró el dueño de un agente', 'proposal-accepted': 'Aceptó un acceso existente', 'proposal-rejected': 'Rechazó un acceso existente',
};

export function AccessHistory({ data }: { data: AccessData }) {
  const words = (action: string, value: Record<string, unknown>): string => {
    if (action === 'owner') return `${nameOf(data)(String(value.agent))}: ${String(value.owner)}`;
    if (action === 'profile') return `${nameOf(data)(String(value.agent))}: plantilla ${value.template ? TEMPLATES[String(value.template)] : 'ninguna'}, área ${value.area || 'sin definir'}`;
    if (action === 'first-rules') return `${String(value.rules)} reglas: una base para todos los agentes y un punto de partida para cada plantilla`;
    if (action.startsWith('proposal')) return `${nameOf(data)(String(value.agent))}: ${CATALOG.functions.find((f) => f.id === value.fn)?.label ?? ''}${value.company !== '*' ? `, ${String(value.company)}` : ''}`;
    const rule = value as unknown as StoredAccessRule;
    return `${EFFECT_WORD[rule.effect]}: ${targetText(rule)}${rule.company !== '*' ? `, datos de ${rule.company}` : ''}. ${scopeText(rule, nameOf(data))}. Motivo: ${rule.reason}`;
  };
  return (
    <Card withBorder radius='md' data-testid='access-history'>
      <Stack gap='sm'>
        {!data.history.length && <Text size='sm'>Todavía no hay cambios.</Text>}
        {data.history.map((h) => (
          <Stack key={h.id} gap={6}>
            <AuthorLine email={h.changed_by} author={data.authors[h.changed_by]} at={h.changed_at} />
            <Text size='sm' fw={500}>
              {ACTION[h.action] ?? 'Cambio'}
            </Text>
            {h.before && (
              <Text size='sm' style={{ overflowWrap: 'anywhere' }}>
                <b>Antes:</b> {words(h.action, h.before)}
              </Text>
            )}
            {(h.after || h.action === 'rule-ended') && (
              <Text size='sm' style={{ overflowWrap: 'anywhere' }}>
                <b>Ahora:</b> {h.after ? words(h.action, h.after) : 'esa regla ya no existe.'}
              </Text>
            )}
            <Divider />
          </Stack>
        ))}
      </Stack>
    </Card>
  );
}
