'use client';

import { Accordion, Alert, Badge, Button, Card, Group, Select, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconArrowLeft } from '@tabler/icons-react';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { CATALOG, decide, EFFECTS } from '../../../lib/agent-access/engine';
import { EFFECT_TINT, EFFECT_WORD, originText, RUNTIMES, TEMPLATES } from '../../../lib/agent-access/rules';
import type { AccessAgent } from '../../../lib/agent-access/store';
import { companyLabel } from '../../../lib/agent-controls/wording';
import { ProposalList, RuleList } from './AccessLists';
import { enforcement, postAccess, type AccessData } from './types';

const KIND = { read: 'Leer', write: 'Escribir o crear', external: 'Sale de la conversación' };

/** One agent: profile, what it can do for one person and one company, and from which level each answer comes. */
export function AgentAccess({ agent, data, onBack, onSaved }: { agent: AccessAgent; data: AccessData; onBack: () => void; onSaved: () => Promise<void> }) {
  const people = [...new Set([agent.owner, ...agent.users].filter((p): p is string => Boolean(p)))];
  const [person, setPerson] = useState<string | null>(people[0] ?? null);
  const [company, setCompany] = useState<string>(agent.companies[0] ?? data.companies[0]);
  const [profile, setProfile] = useState({ template: agent.template, area: agent.area ?? '', runtime: agent.runtime });
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [owning, setOwning] = useState(false);
  const state = enforcement(agent);
  const changed = profile.template !== agent.template || profile.area !== (agent.area ?? '') || profile.runtime !== agent.runtime;

  const save = async () => {
    if (profile.template !== agent.template && !asking) return setAsking(true);
    setSaving(true);
    try {
      await postAccess({ action: 'profile', agent: agent.agent, ...profile, confirmed: true });
      toast.success('Perfil guardado.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar.');
    }
    setAsking(false);
    await onSaved();
    setSaving(false);
  };

  const own = async () => {
    if (!owning) return setOwning(true);
    setSaving(true);
    try {
      await postAccess({ action: 'owner', agent: agent.agent, confirmed: true });
      toast.success('Dueño registrado.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar.');
    }
    setOwning(false);
    await onSaved();
    setSaving(false);
  };

  return (
    <Stack gap='md' data-testid='access-detail'>
      <Group justify='space-between'>
        <Group gap='xs'>
          <Button variant='subtle' size='compact-sm' leftSection={<IconArrowLeft size={16} />} onClick={onBack}>
            Agentes
          </Button>
          <Title order={2} size='h3'>
            {agent.name}
          </Title>
        </Group>
        <Badge tt='none' size='lg' variant='light' color={state.applied ? 'green' : 'gray'} data-testid='access-enforcement'>
          {state.text}
        </Badge>
      </Group>
      {(agent.missing === null || agent.missing.length > 0) && (
        <Alert color='yellow' variant='light' title='Información incompleta' data-testid='access-incomplete'>
          <Text size='sm'>
            {agent.missing === null ? 'Todavía no se han importado los accesos que este agente tiene hoy.' : 'Este agente puede tener más accesos de los que se ven aquí. Falta:'}
          </Text>
          {agent.missing?.map((m) => (
            <Text key={m} size='sm' style={{ overflowWrap: 'anywhere' }}>
              · {m}
            </Text>
          ))}
        </Alert>
      )}
      {!agent.owner && (
        <Alert color='orange' variant='light' title={agent.proposedOwner ? 'Dueño por confirmar' : 'Sin dueño registrado'} data-testid='access-owner'>
          <Text size='sm' style={{ overflowWrap: 'anywhere' }}>
            {agent.proposedOwner
              ? `${agent.proposedOwner}. ${agent.proposedOwnerSource ?? ''}`
              : 'No hay un registro que diga quién es. Sus tareas programadas no podrán usar funciones de una persona. El dueño se registra en el perfil del agente.'}
          </Text>
          {agent.proposedOwner && (
            <Button size='xs' mt='xs' color={owning ? 'orange' : undefined} variant='light' loading={saving} onClick={() => void own()} data-testid='access-owner-confirm'>
              {owning ? 'Sí, es el dueño' : 'Confirmar dueño'}
            </Button>
          )}
        </Alert>
      )}
      <Card withBorder radius='md'>
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <Select label='Plantilla' placeholder='Sin plantilla' clearable data={Object.entries(TEMPLATES).map(([value, label]) => ({ value, label }))} value={profile.template} onChange={(template) => setProfile({ ...profile, template })} data-testid='access-template' />
          <TextInput label='Área de trabajo' value={profile.area} maxLength={60} onChange={(e) => setProfile({ ...profile, area: e.currentTarget.value })} />
          <Select label='Tipo' data={Object.entries(RUNTIMES).map(([value, label]) => ({ value, label }))} value={profile.runtime} onChange={(v) => v && setProfile({ ...profile, runtime: v })} allowDeselect={false} />
        </SimpleGrid>
        <Text size='xs' c='dimmed' mt='sm' style={{ overflowWrap: 'anywhere' }}>
          Dueño: {agent.owner ?? 'sin registrar'} · Personas autorizadas: {agent.users.length} · Empresas: {agent.companies.map(companyLabel).join(', ') || 'ninguna'}
        </Text>
        {changed && (
          <Group justify='flex-end' mt='sm'>
            {asking && (
              <Text size='sm' c='orange'>
                La plantilla cambia lo que este agente puede hacer. ¿Lo confirma?
              </Text>
            )}
            <Button size='xs' color={asking ? 'orange' : undefined} loading={saving} onClick={() => void save()} data-testid='access-profile-save'>
              {asking ? 'Sí, cambiar' : 'Guardar perfil'}
            </Button>
          </Group>
        )}
      </Card>
      <Card withBorder radius='md'>
        <Stack gap='sm'>
          <Title order={3} size='h4'>
            {state.applied ? 'Qué puede hacer' : 'Qué podría hacer si estas reglas se aplicaran'}
          </Title>
          {!state.applied && (
            <Text size='sm' c='orange' data-testid='access-not-applied'>
              Hoy estas reglas no bloquean a este agente. Sus accesos reales conocidos están en Propuestas.
            </Text>
          )}
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Select label='Cuando escribe' data={people} value={person} onChange={setPerson} allowDeselect={false} placeholder='Sin personas autorizadas' data-testid='access-person' />
            <Select label='Datos de la empresa' data={data.companies.map((c) => ({ value: c, label: companyLabel(c) }))} value={company} onChange={(v) => v && setCompany(v)} allowDeselect={false} data-testid='access-company' />
          </SimpleGrid>
          <Accordion variant='separated' multiple>
            {CATALOG.areas.map((area) => {
              const rows = CATALOG.functions.filter((f) => f.area === area.id).map((f) => ({ f, answer: decide(data.rules, agent, f.id, f.by_company ? company : null, person) }));
              return (
                <Accordion.Item key={area.id} value={area.id}>
                  <Accordion.Control>
                    <Group justify='space-between' pr='xs' gap='xs'>
                      <Text fw={500}>{area.label}</Text>
                      <Group gap={6}>
                        {[...EFFECTS].reverse().map((e) => {
                          const n = rows.filter((r) => r.answer.effect === e).length;
                          return n ? (
                            <Badge key={e} tt='none' variant='light' color={EFFECT_TINT[e]}>
                              {n} {EFFECT_WORD[e].toLowerCase()}
                            </Badge>
                          ) : null;
                        })}
                      </Group>
                    </Group>
                  </Accordion.Control>
                  <Accordion.Panel>
                    <Stack gap='sm'>
                      {rows.map(({ f, answer }) => (
                        <Group key={f.id} justify='space-between' align='flex-start' gap='xs' data-testid={`access-fn-${f.id}`}>
                          <div style={{ flex: '1 1 12rem', minWidth: 0 }}>
                            <Text size='sm'>{f.label}</Text>
                            <Text size='xs' c='dimmed'>
                              {KIND[f.kind]}
                              {f.identity && ' · usa la cuenta de quien escribe'}
                            </Text>
                          </div>
                          <Stack gap={2} align='flex-end'>
                            <Badge tt='none' variant='light' color={EFFECT_TINT[answer.effect]}>
                              {EFFECT_WORD[answer.effect]}
                            </Badge>
                            <Text size='xs' c='dimmed' ta='right'>
                              {originText(answer.origin, data.rules.find((r) => r.id === answer.rule))}
                            </Text>
                          </Stack>
                        </Group>
                      ))}
                    </Stack>
                  </Accordion.Panel>
                </Accordion.Item>
              );
            })}
          </Accordion>
        </Stack>
      </Card>
      <RuleList data={data} rules={data.rules.filter((r) => r.key === agent.agent && (r.scope === 'agent' || r.scope === 'person'))} scopes={['agent', 'person']} agent={agent} onSaved={onSaved} />
      {data.proposals.some((p) => p.agent === agent.agent) && <ProposalList data={data} proposals={data.proposals.filter((p) => p.agent === agent.agent)} onSaved={onSaved} />}
    </Stack>
  );
}
