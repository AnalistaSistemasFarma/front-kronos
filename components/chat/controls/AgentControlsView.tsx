'use client';

import { ActionIcon, Alert, Anchor, Badge, Button, Card, Container, Group, Loader, Select, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { IconPencil, IconPlus, IconShieldLock, IconTrash } from '@tabler/icons-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { isLive } from '../../../lib/agent-controls/engine';
import { EFFECT_COLOR, EFFECT_LABEL, formatMoment, ruleSentence } from '../../../lib/agent-controls/wording';
import { AuthorLine } from './AuthorLine';
import { BasePolicyList, basePeople } from './BasePolicyList';
import { CompanyGrid } from './CompanyGrid';
import { ConnectionsCard, NotConnectedCard, OtherConnectionsCard } from './ConnectionsCard';
import { LinksCard } from './LinksCard';
import { MemoryCard } from './MemoryCard';
import { GrantsCard } from './GrantsCard';
import { HistoryPanel } from './HistoryPanel';
import { RuleDialog } from './RuleDialog';
import { SettingsCard } from './SettingsCard';
import { TestPanel } from './TestPanel';
import { postControls, type ControlsData, type StoredRule } from './types';
import { useSwitches } from './useSwitches';
import { brandText } from '../../../lib/brand/config';

const REFRESH_MS = 10_000;
const WAITING_MS = 1_500;

/** «Controles del agente»: what an agent may do, and restrictions on top of it. Administrators change it; the assignable permission only looks (server check). */
export default function AgentControlsView() {
  const [agents, setAgents] = useState<Array<{ code: string; name: string }> | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [data, setData] = useState<ControlsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'new' | StoredRule | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);

  const read = useCallback(async (query: string) => {
    const res = await fetch(`/api/chat/controls${query}`, { cache: 'no-store' }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (!res?.ok || !body) {
      setError(body?.error || 'No se pudieron cargar los controles.');
      return null;
    }
    setError(null);
    return body;
  }, []);

  useEffect(() => {
    void read('').then((body) => {
      if (!body) return;
      setAgents(body.agents);
      const wanted = new URLSearchParams(window.location.search).get('agent');
      setCode(body.agents.find((a: { code: string }) => a.code === wanted)?.code ?? body.agents[0]?.code ?? null);
    });
  }, [read]);

  const load = useCallback(async () => {
    if (!code) return;
    const body = await read(`?agent=${encodeURIComponent(code)}`);
    if (body) setData(body);
  }, [code, read]);
  // Right after a change, look often until the agent says that it applies the new version.
  const online = data?.agent.lastSeenAt ? Date.now() - new Date(data.agent.lastSeenAt).getTime() < 60_000 : false;
  const waiting = online && data!.agent.appliedRevision !== data!.agent.revision;
  useEffect(() => {
    void load();
    // The applied version, the use of today and the refused attempts come from the agent.
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(), waiting ? WAITING_MS : REFRESH_MS);
    return () => clearInterval(timer);
  }, [load, waiting]);

  const remove = async (rule: StoredRule) => {
    if (!data) return;
    try {
      await postControls({ agent: data.agent.code, action: 'disable', revision: data.agent.revision, id: rule.id, confirmed: true });
      toast.success('Regla retirada');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo retirar la regla.');
    }
    setRemoving(null);
    await load();
  };

  const catalog = data?.agent.catalog ?? null;
  const switches = useSwitches(data, catalog, load);
  const people = catalog ? basePeople(catalog) : [];
  const shown = person && people.includes(person) ? person : (people[0] ?? '');
  return (
    <Container size='lg' py='md' px={{ base: 'sm', sm: 'md' }}>
      <Stack gap='md'>
        <Group justify='space-between' align='flex-end'>
          <Group gap='xs' wrap='nowrap'>
            <IconShieldLock size={26} />
            <Title order={1} size='h2'>
              Controles del agente
            </Title>
          </Group>
          {agents && agents.length > 0 && (
            <Select aria-label='Agente' data={agents.map((a) => ({ value: a.code, label: a.name }))} value={code} onChange={(v) => v && (setData(null), setCode(v))} allowDeselect={false} w={{ base: '100%', xs: 260 }} />
          )}
        </Group>
        {data?.canManage && (
          <Anchor component={Link} href='/process/chat/controls/all' size='sm' data-testid='agent-access-all'>
            Ver los permisos de todos los agentes
          </Anchor>
        )}
        {data && (
          <Alert color={data.canManage ? 'gray' : 'blue'} variant='light' p='xs' data-testid='agent-controls-role'>
            <Text size='sm'>
              {data.canManage
                ? brandText('Solo un administrador de SynerLink cambia estas reglas. Quien tenga el permiso "Controles del agente" solo puede verlas.')
                : brandText('Usted puede ver los controles. Solo un administrador de SynerLink puede cambiarlos.')}
            </Text>
          </Alert>
        )}
        {error && (
          <Alert color='red' variant='light' data-testid='agent-controls-error'>
            {error}
          </Alert>
        )}
        {agents?.length === 0 && <Text c='dimmed'>Ningún agente tiene controles todavía.</Text>}
        {!data && !error && agents?.length !== 0 && <Loader />}
        {data && !catalog && <Alert color='orange'>El agente todavía no ha publicado su política base. Aparecerá cuando se conecte.</Alert>}
        {catalog && <CompanyGrid catalog={catalog} person={shown} switches={switches} />}
        {catalog?.connections && <ConnectionsCard connections={catalog.connections} switches={switches} />}
        {data?.resources && catalog?.grantable && <GrantsCard key={`grants-${data.agent.code}`} data={data} state={data.resources} grantable={catalog.grantable} onSaved={load} />}
        {catalog?.not_connected && <NotConnectedCard names={catalog.not_connected} />}
        {data?.memory && <MemoryCard key={`memory-${data.agent.code}`} data={data} memory={data.memory} onSaved={load} />}
        {data?.links && <LinksCard key={`links-${data.agent.code}`} data={data} state={data.links} onSaved={load} />}
        {data && (
          <SimpleGrid cols={{ base: 1, md: 2 }}>
            <SettingsCard key={`${data.agent.code}-${data.agent.revision}`} agent={data.agent} author={data.authors?.[data.agent.updatedBy]?.name} canManage={data.canManage} onSaved={() => void load()} />
            {catalog && <TestPanel key={data.agent.code} code={data.agent.code} catalog={catalog} person={people[0] ?? ''} />}
          </SimpleGrid>
        )}
        {data && catalog && (
          <>
            <Card withBorder radius='md' data-testid='agent-rules'>
              <Stack gap='sm'>
                <Group justify='space-between'>
                  <Title order={3} size='h4'>
                    Reglas agregadas
                  </Title>
                  {data.canManage && (
                    <Button leftSection={<IconPlus size={16} />} onClick={() => setDialog('new')} data-testid='agent-rule-new'>
                      Agregar regla
                    </Button>
                  )}
                </Group>
                <Text size='sm' c='dimmed'>
                  Un bloqueo siempre gana. Estas reglas no pueden dar más de lo que permite la política base; eso se cambia en el código, con revisión.
                </Text>
                {data.rules.length === 0 && <Text size='sm'>No hay reglas agregadas. Aplica solo la política base.</Text>}
                {data.rules.map((rule) => {
                  const live = isLive(rule, new Date());
                  return (
                    <Group key={rule.id} justify='space-between' align='flex-start' wrap='nowrap' data-testid='agent-rule'>
                      <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                        <Group gap={6}>
                          <Badge color={live ? EFFECT_COLOR[rule.effect] : 'gray'} variant='light' tt='none'>
                            {live ? EFFECT_LABEL[rule.effect] : 'Vencida'}
                          </Badge>
                          <Text size='xs' c='dimmed'>
                            Regla {rule.id}
                          </Text>
                        </Group>
                        <Text size='sm'>{ruleSentence(catalog, rule)}</Text>
                        <Text size='xs' c='dimmed'>
                          Motivo: {rule.reason}{rule.ends_at && ` · Hasta ${formatMoment(rule.ends_at)}`}
                        </Text>
                        <div style={{ marginTop: 6 }}>
                          <AuthorLine email={rule.created_by} author={data.authors?.[rule.created_by]} at={rule.created_at} />
                        </div>
                      </div>
                      {!data.canManage ? null : removing === rule.id ? (
                        <Stack gap={4}>
                          <Button size='xs' color='red' onClick={() => void remove(rule)} data-testid='agent-rule-remove-confirm'>
                            Retirar
                          </Button>
                          <Button size='xs' variant='default' onClick={() => setRemoving(null)}>
                            No
                          </Button>
                        </Stack>
                      ) : (
                        <Group gap={4} wrap='nowrap'>
                          <ActionIcon variant='subtle' size='lg' aria-label={`Editar la regla ${rule.id}`} onClick={() => setDialog(rule)}>
                            <IconPencil size={18} />
                          </ActionIcon>
                          <ActionIcon variant='subtle' size='lg' color='red' aria-label={`Retirar la regla ${rule.id}`} onClick={() => setRemoving(rule.id)}>
                            <IconTrash size={18} />
                          </ActionIcon>
                        </Group>
                      )}
                    </Group>
                  );
                })}
              </Stack>
            </Card>
            <Card withBorder radius='md' data-testid='agent-base-policy'>
              <Stack gap='sm'>
                <Group justify='space-between'>
                  <Title order={3} size='h4'>
                    Qué puede hacer hoy
                  </Title>
                  {people.length > 1 && <Select aria-label='Persona' data={people} value={shown} onChange={setPerson} allowDeselect={false} />}
                </Group>
                <Text size='sm' c='dimmed' style={{ overflowWrap: 'anywhere' }}>
                  Para {shown}. Las demás personas no tienen acceso. Un color sólido indica que lo cambió una regla agregada. Política base: {catalog.policy_id}.
                </Text>
                <BasePolicyList catalog={catalog} rules={data.rules} person={shown} switches={switches} />
              </Stack>
            </Card>
            <SimpleGrid cols={{ base: 1, md: 2 }}>
              <HistoryPanel data={data} catalog={catalog} />
            </SimpleGrid>
          </>
        )}
        {data?.canManage && <OtherConnectionsCard />}
      </Stack>
      {data && catalog && dialog && (
        <RuleDialog data={data} catalog={catalog} current={dialog === 'new' ? null : dialog} onClose={() => setDialog(null)} onSaved={() => void load()} />
      )}
      {switches.dialog}
    </Container>
  );
}
