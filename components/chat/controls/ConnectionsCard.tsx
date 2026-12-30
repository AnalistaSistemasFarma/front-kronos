'use client';

import { Accordion, Badge, Card, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import { useEffect, useState } from 'react';
import type { Connection } from '../../../lib/agent-controls/engine';
import { companyLabel, formatMoment, KIND_LABEL, LIMIT_LABEL } from '../../../lib/agent-controls/wording';
import { PermissionSwitch } from './BasePolicyList';
import type { Switches } from './useSwitches';

function ConnectionList({ connections, switches }: { connections: Connection[]; switches?: Switches }) {
  const companies = [...new Set(connections.map((c) => c.company))];
  return (
    <Stack gap='md'>
      {companies.map((company) => (
        <Stack key={company} gap='xs'>
          <Text size='sm' fw={600}>
            {companyLabel(company)}
          </Text>
          {connections.filter((c) => c.company === company).map((c) => (
            <Group key={`${c.kind}-${c.name}-${c.access}`} justify='space-between' align='flex-start' gap='xs' data-testid='agent-connection'>
              <div style={{ flex: '1 1 14rem', minWidth: 0, overflowWrap: 'anywhere' }}>
                <Text size='sm'>{c.name}</Text>
                <Text size='xs' c={c.limited_by === 'none' ? 'orange' : 'dimmed'}>
                  {KIND_LABEL[c.kind]}. {LIMIT_LABEL[c.limited_by]}
                </Text>
              </div>
              <Stack gap={4} align='flex-end'>
                <Badge color={c.access === 'write' ? 'orange' : 'gray'} variant='light' tt='none'>
                  {c.access === 'write' ? 'Escribe' : 'Lee'}
                </Badge>
                {switches && c.switch && !switches.readOnly && <PermissionSwitch switches={switches} label={c.name} kind={c.switch.kind} target={c.switch.target} short />}
              </Stack>
            </Group>
          ))}
        </Stack>
      ))}
    </Stack>
  );
}

/** What this agent reaches, by name. A switch only where turning it off has a real effect. */
export function ConnectionsCard({ connections, switches }: { connections: Connection[]; switches: Switches }) {
  return (
    <Card withBorder radius='md' data-testid='agent-connections'>
      <Stack gap='sm'>
        <Title order={3} size='h4'>
          Qué tiene conectado
        </Title>
        <Text size='sm' c='dimmed'>
          Sitios, buzones y carpetas exactos. Lo que no está en esta lista, el agente no lo alcanza por SharePoint ni por Microsoft 365.
        </Text>
        <ConnectionList connections={connections} switches={switches} />
      </Stack>
    </Card>
  );
}

export function NotConnectedCard({ names }: { names: string[] }) {
  if (!names.length) return null;
  return (
    <Card withBorder radius='md' data-testid='agent-not-connected'>
      <Stack gap='sm'>
        <Title order={3} size='h4'>
          Funciones que este agente no tiene
        </Title>
        <Text size='sm' c='dimmed'>
          Las personas las han pedido. Conectarlas es un trabajo aparte, no un interruptor.
        </Text>
        {names.map((name) => (
          <Group key={name} justify='space-between' wrap='nowrap' gap='xs'>
            <Text size='sm'>{name}</Text>
            <Badge color='gray' variant='outline' tt='none' style={{ flexShrink: 0 }}>
              No conectado
            </Badge>
          </Group>
        ))}
      </Stack>
    </Card>
  );
}

interface Snapshot {
  takenAt: string;
  agents: Array<{ agent: string; connections: Connection[] }>;
}

/** Read-only photo of the other agents. The server gives it to administrators only. */
export function OtherConnectionsCard() {
  const [snapshot, setSnapshot] = useState<Snapshot | null | undefined>(undefined);
  const [filter, setFilter] = useState('');
  useEffect(() => {
    void fetch('/api/chat/controls?view=connections', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { snapshot: null }))
      .then((body) => setSnapshot(body.snapshot ?? null))
      .catch(() => setSnapshot(null));
  }, []);
  if (snapshot === undefined) return null;
  const wanted = filter.trim().toLowerCase();
  const agents = snapshot?.agents.filter((a) => !wanted || `${a.agent} ${a.connections.map((c) => c.name).join(' ')}`.toLowerCase().includes(wanted)) ?? [];
  return (
    <Card withBorder radius='md' data-testid='agent-other-connections'>
      <Stack gap='sm'>
        <Title order={3} size='h4'>
          Conexiones de los demás agentes
        </Title>
        {!snapshot ? (
          <Text size='sm' c='dimmed'>Todavía no se ha publicado esta información.</Text>
        ) : (
          <>
            <Text size='sm' c='dimmed'>
              Solo lectura y solo para quien puede cambiar los controles. Foto del {formatMoment(snapshot.takenAt)}. Cubre los conectores de SharePoint y Microsoft 365; no cubre SAP ni conectores propios de cada agente.
            </Text>
            <TextInput aria-label='Buscar' placeholder='Buscar por agente, sitio o buzón' value={filter} onChange={(e) => setFilter(e.currentTarget.value)} />
            <Accordion variant='separated' multiple>
              {agents.map((a) => (
                <Accordion.Item key={a.agent} value={a.agent}>
                  <Accordion.Control>
                    <Group justify='space-between' pr='xs' gap='xs'>
                      <Text fw={500}>{a.agent}</Text>
                      <Group gap={6}>
                        {a.connections.some((c) => c.access === 'write') && <Badge color='orange' variant='light' tt='none'>Escribe</Badge>}
                        {a.connections.some((c) => c.limited_by === 'none') && <Badge color='orange' variant='outline' tt='none'>Sin límite por sitio</Badge>}
                        <Badge color='gray' variant='light' tt='none'>{a.connections.length}</Badge>
                      </Group>
                    </Group>
                  </Accordion.Control>
                  <Accordion.Panel>
                    <ConnectionList connections={a.connections} />
                  </Accordion.Panel>
                </Accordion.Item>
              ))}
            </Accordion>
          </>
        )}
      </Stack>
    </Card>
  );
}
