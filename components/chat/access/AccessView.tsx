'use client';

import { Alert, Anchor, Badge, Card, Container, Group, Loader, Select, SimpleGrid, Stack, Tabs, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { IconShieldLock } from '@tabler/icons-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CATALOG, decide } from '../../../lib/agent-access/engine';
import { RUNTIMES, TEMPLATES } from '../../../lib/agent-access/rules';
import { companyLabel } from '../../../lib/agent-controls/wording';
import AgentAvatar from '../AgentAvatar';
import { AgentAccess } from './AgentAccess';
import { AccessHistory, ProposalList, RuleList } from './AccessLists';
import { enforcement, type AccessData } from './types';

const options = (values: Record<string, string>) => Object.entries(values).map(([value, label]) => ({ value, label }));

/** «Permisos de todos los agentes»: one catalog, rules at five levels, and what each agent really obeys. */
export default function AccessView({ talks = false }: { talks?: boolean }) {
  const [data, setData] = useState<AccessData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState({ text: '', company: null as string | null, runtime: null as string | null, template: null as string | null, area: null as string | null });

  const load = useCallback(async () => {
    const res = await fetch('/api/chat/controls/all', { cache: 'no-store' }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (!res?.ok || !body) return setError(body?.error || 'No se pudieron cargar los permisos.');
    setError(null);
    setData(body);
  }, []);
  useEffect(() => void load(), [load]);

  const areas = useMemo(() => [...new Set((data?.agents ?? []).map((a) => a.area).filter((a): a is string => Boolean(a)))].sort(), [data]);
  const shown = (data?.agents ?? []).filter(
    (a) =>
      (!filter.text || `${a.name} ${a.agent}`.toLowerCase().includes(filter.text.toLowerCase())) && (!filter.company || a.companies.includes(filter.company)) &&
      (!filter.runtime || a.runtime === filter.runtime) && (!filter.template || a.template === filter.template) && (!filter.area || a.area === filter.area)
  );
  const agent = data?.agents.find((a) => a.agent === selected) ?? null;
  const allowed = (code: string) => {
    const a = data!.agents.find((x) => x.agent === code)!;
    return CATALOG.functions.filter((f) => !f.always && (f.by_company ? data!.companies : [null]).some((c) => decide(data!.rules, a, f.id, c, a.owner ?? a.users[0] ?? null).effect !== 'deny')).length;
  };

  return (
    <Container size='lg' py='md' px={{ base: 'sm', sm: 'md' }}>
      <Stack gap='md'>
        <Group justify='space-between' align='flex-end'>
          <Group gap='xs' wrap='nowrap'>
            <IconShieldLock size={26} />
            <Title order={1} size='h2'>
              Permisos de todos los agentes
            </Title>
          </Group>
          <Group gap='md'>
            {talks && (
              <Anchor component={Link} href='/process/chat/controls/talks' size='sm'>
                Conversaciones entre agentes
              </Anchor>
            )}
            <Anchor component={Link} href='/process/chat/controls' size='sm'>
              Controles de un agente
            </Anchor>
          </Group>
        </Group>
        {error && (
          <Alert color='red' variant='light' data-testid='access-error'>
            {error}
          </Alert>
        )}
        {!data && !error && <Loader />}
        {data && (
          <>
            <Alert color='blue' variant='light' p='xs'>
              <Text size='sm'>
                Gana la regla más estricta: bloqueado, pide aprobación, permitido. Lo que nadie permite está negado. Una regla solo cambia a un agente que diga <b>Se aplica</b>; en los demás es informativa.
              </Text>
            </Alert>
            <Tabs defaultValue='agents' keepMounted={false}>
              <Tabs.List mb='md'>
                <Tabs.Tab value='agents'>Agentes</Tabs.Tab>
                <Tabs.Tab value='rules'>Reglas generales y plantillas</Tabs.Tab>
                <Tabs.Tab value='proposals' data-testid='access-tab-proposals'>
                  Propuestas {data.proposals.length > 0 && `(${data.proposals.length})`}
                </Tabs.Tab>
                <Tabs.Tab value='history'>Historial</Tabs.Tab>
              </Tabs.List>
              <Tabs.Panel value='agents'>
                {agent ? (
                  <AgentAccess key={agent.agent} agent={agent} data={data} onBack={() => setSelected(null)} onSaved={load} />
                ) : (
                  <Stack gap='sm'>
                    <SimpleGrid cols={{ base: 2, md: 5 }} spacing='xs'>
                      <TextInput aria-label='Buscar agente' placeholder='Buscar agente' value={filter.text} onChange={(e) => setFilter({ ...filter, text: e.currentTarget.value })} data-testid='access-search' />
                      <Select aria-label='Empresa' placeholder='Empresa' clearable data={data.companies.map((c) => ({ value: c, label: companyLabel(c) }))} value={filter.company} onChange={(company) => setFilter({ ...filter, company })} />
                      <Select aria-label='Área' placeholder='Área' clearable data={areas} value={filter.area} onChange={(area) => setFilter({ ...filter, area })} />
                      <Select aria-label='Plantilla' placeholder='Plantilla' clearable data={options(TEMPLATES)} value={filter.template} onChange={(template) => setFilter({ ...filter, template })} />
                      <Select aria-label='Tipo' placeholder='Tipo' clearable data={options(RUNTIMES)} value={filter.runtime} onChange={(runtime) => setFilter({ ...filter, runtime })} />
                    </SimpleGrid>
                    <Text size='xs' c='dimmed' data-testid='access-count'>
                      {shown.length} de {data.agents.length} agentes
                    </Text>
                    <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing='xs'>
                      {shown.map((a) => {
                        const state = enforcement(a);
                        return (
                          <UnstyledButton key={a.agent} onClick={() => setSelected(a.agent)} data-testid={`access-agent-${a.agent}`}>
                            <Card withBorder radius='md' p='sm' h='100%'>
                              <Group wrap='nowrap' align='flex-start' gap='sm'>
                                <AgentAvatar code={a.agent} displayName={a.name} avatarUrl={a.avatarUrl} size={36} showStatus={false} withTooltip={false} />
                                <div style={{ minWidth: 0 }}>
                                  <Text fw={600} size='sm'>
                                    {a.name}
                                  </Text>
                                  <Text size='xs' c='dimmed'>
                                    {[a.companies.map(companyLabel).join(', ') || 'Sin empresa', a.template ? TEMPLATES[a.template] : 'Sin plantilla', RUNTIMES[a.runtime]].join(' · ')}
                                  </Text>
                                  <Group gap={6} mt={6}>
                                    <Badge size='sm' tt='none' variant='light' color={state.applied ? 'green' : 'gray'}>
                                      {state.text}
                                    </Badge>
                                    <Badge size='sm' tt='none' variant='outline' color='gray'>
                                      {allowed(a.agent)} funciones
                                    </Badge>
                                    {(a.missing === null || a.missing.length > 0) && (
                                      <Badge size='sm' tt='none' variant='light' color='yellow'>
                                        Información incompleta
                                      </Badge>
                                    )}
                                    {!a.owner && (
                                      <Badge size='sm' tt='none' variant='light' color='orange'>
                                        {a.proposedOwner ? 'Dueño por confirmar' : 'Sin dueño'}
                                      </Badge>
                                    )}
                                  </Group>
                                </div>
                              </Group>
                            </Card>
                          </UnstyledButton>
                        );
                      })}
                    </SimpleGrid>
                  </Stack>
                )}
              </Tabs.Panel>
              <Tabs.Panel value='rules'>
                <RuleList data={data} rules={data.rules.filter((r) => r.scope !== 'agent' && !(r.scope === 'person' && r.key !== '*'))} scopes={['global', 'company', 'template', 'person']} onSaved={load} />
              </Tabs.Panel>
              <Tabs.Panel value='proposals'>
                <ProposalList data={data} proposals={data.proposals} onSaved={load} />
              </Tabs.Panel>
              <Tabs.Panel value='history'>
                <AccessHistory data={data} />
              </Tabs.Panel>
            </Tabs>
          </>
        )}
      </Stack>
    </Container>
  );
}
