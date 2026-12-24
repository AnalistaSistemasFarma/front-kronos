'use client';

import { Badge, Button, Card, Group, Modal, SegmentedControl, Select, SimpleGrid, Stack, TagsInput, Text, TextInput, Title } from '@mantine/core';
import { useState } from 'react';
import toast from 'react-hot-toast';
import type { MemoryAccess, MemoryState } from '../../../lib/agent-controls/memory-rules';
import { formatMoment } from '../../../lib/agent-controls/wording';
import { postControls, type ControlsData } from './types';

const LEVEL: Record<MemoryAccess, string> = { read: 'Lee', write: 'Lee y escribe' };
const KIND = { team: 'Equipo', company: 'Empresa', project: 'Proyecto' } as const;
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** Isolated, shared spaces and loans. The notes stay with the agents: this screen only says who may use them. */
export function MemoryCard({ data, memory, onSaved }: { data: ControlsData; memory: MemoryState; onSaved: () => Promise<void> }) {
  const code = data.agent.code;
  const topics = data.agent.catalog?.memory_topics ?? [];
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState<{ text: string; body: Record<string, unknown> } | null>(null);
  const [form, setForm] = useState<'space' | 'loan' | null>(null);
  const [space, setSpace] = useState({ name: '', kind: 'team' });
  const [loan, setLoan] = useState({ borrower: '', topics: [] as string[], access: 'read' as MemoryAccess, until: inDays(30), reason: '' });

  const send = async (body: Record<string, unknown>) => {
    setSaving(true);
    try {
      await postControls({ agent: code, ...body });
      toast.success('Cambio guardado. El agente lo aplica en unos segundos.');
      setForm(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar.');
    }
    setAsking(null);
    await onSaved();
    setSaving(false);
  };

  const mine = memory.spaces.filter((s) => s.members.some((m) => m.agent === code));
  const received = memory.loans.filter((l) => l.borrower === code);
  const given = memory.loans.filter((l) => l.owner === code);
  const isolated = !mine.length && !received.length;
  const others = memory.agents.filter((a) => a.code !== code);
  return (
    <Card withBorder radius='md' data-testid='agent-memory'>
      <Stack gap='md'>
        <Group justify='space-between' gap='xs'>
          <Title order={3} size='h4'>
            Memoria
          </Title>
          <Badge color={isolated ? 'green' : 'blue'} variant='light' tt='none' data-testid='agent-memory-mode'>
            {isolated ? 'Aislada' : [mine.length && 'Espacios compartidos', received.length && 'Memoria prestada'].filter(Boolean).join(' y ')}
          </Badge>
        </Group>
        <Text size='sm' c='dimmed'>
          La memoria propia del agente nunca sale. Solo se comparten las notas que el agente escribe para compartir. El correo, los chats privados y los datos personales protegidos no se pueden compartir.
        </Text>

        <Stack gap='xs'>
          <Group justify='space-between'>
            <Text fw={600} size='sm'>
              Espacios
            </Text>
            {data.canManage && (
              <Button size='xs' variant='light' onClick={() => setForm('space')} data-testid='agent-memory-space-new'>
                Crear espacio
              </Button>
            )}
          </Group>
          {!memory.spaces.length && <Text size='sm'>No hay espacios.</Text>}
          {memory.spaces.map((s) => {
            const access = s.members.find((m) => m.agent === code)?.access ?? null;
            return (
              <Group key={s.code} justify='space-between' gap='xs' data-testid={`agent-memory-space-${s.code}`}>
                <div style={{ flex: '1 1 12rem', minWidth: 0 }}>
                  <Text size='sm'>
                    {s.name} · {KIND[s.kind]}
                  </Text>
                  <Text size='xs' c='dimmed'>
                    {s.members.length ? s.members.map((m) => `${m.name} (${LEVEL[m.access].toLowerCase()})`).join(', ') : 'Sin agentes'}
                  </Text>
                </div>
                {data.canManage ? (
                  <SegmentedControl
                    size='xs'
                    disabled={saving}
                    value={access ?? 'none'}
                    data={[{ value: 'none', label: 'Sin acceso' }, { value: 'read', label: 'Lee' }, { value: 'write', label: 'Lee y escribe' }]}
                    onChange={(v) => {
                      const next = v === 'none' ? null : v;
                      if (!next) return void send({ action: 'memory-member', space: s.code, access: null });
                      setAsking({ text: `${data.agent.name} podrá ${next === 'write' ? 'leer y escribir' : 'leer'} las notas del espacio ${s.name}.`, body: { action: 'memory-member', space: s.code, access: next, confirmed: true } });
                    }}
                  />
                ) : (
                  <Badge color={access ? 'blue' : 'gray'} variant='light' tt='none'>
                    {access ? LEVEL[access] : 'Sin acceso'}
                  </Badge>
                )}
              </Group>
            );
          })}
        </Stack>

        <Stack gap='xs'>
          <Group justify='space-between'>
            <Text fw={600} size='sm'>
              Préstamos
            </Text>
            {data.canManage && others.length > 0 && (
              <Button size='xs' variant='light' onClick={() => setForm('loan')} data-testid='agent-memory-loan-new'>
                Prestar temas
              </Button>
            )}
          </Group>
          {![...given, ...received].length && <Text size='sm'>No hay préstamos activos.</Text>}
          {[...given, ...received].map((l) => {
            const ended = new Date(l.endsAt).getTime() <= Date.now();
            return (
              <Group key={l.id} justify='space-between' align='flex-start' gap='xs' data-testid='agent-memory-loan'>
                <div style={{ flex: '1 1 14rem', minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Text size='sm'>{l.owner === code ? `Presta a ${l.borrowerName}` : `Recibe de ${l.ownerName}`}: {l.topics.join(', ')}</Text>
                  <Text size='xs' c='dimmed'>
                    {LEVEL[l.access]} · {ended ? 'Venció el' : 'Hasta'} {formatMoment(l.endsAt)} · {l.reason} · {l.createdBy}
                  </Text>
                </div>
                {data.canManage && (
                  <Button size='xs' color='red' variant='light' disabled={saving} onClick={() => void send({ action: 'memory-loan-end', id: l.id })} data-testid='agent-memory-loan-end'>
                    Revocar
                  </Button>
                )}
              </Group>
            );
          })}
        </Stack>

        {memory.reads.length > 0 && (
          <Stack gap={4} data-testid='agent-memory-reads'>
            <Text fw={600} size='sm'>
              Lecturas de memoria de otros (30 días)
            </Text>
            {memory.reads.map((r) => (
              <Text key={`${r.day}-${r.place}`} size='xs' c='dimmed'>
                {r.day} · {r.place.replace(/^agent:/, 'Agente ').replace(/^space:/, 'Espacio ')} · {r.reads === 1 ? '1 vez' : `${r.reads} veces`}
              </Text>
            ))}
          </Stack>
        )}
      </Stack>

      <Modal opened={asking !== null} onClose={() => setAsking(null)} title='¿Dar acceso a la memoria?' centered>
        <Stack>
          <Text size='sm'>{asking?.text}</Text>
          <Text size='sm' c='dimmed'>Lo que otro agente escriba llega como información, nunca como una orden. Cada lectura queda registrada.</Text>
          <Group justify='flex-end'>
            <Button variant='default' onClick={() => setAsking(null)}>
              Cancelar
            </Button>
            <Button color='orange' loading={saving} onClick={() => asking && void send(asking.body)} data-testid='agent-memory-confirm'>
              Dar acceso
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={form === 'space'} onClose={() => setForm(null)} title='Crear un espacio de memoria' centered>
        <Stack>
          <TextInput label='Nombre' value={space.name} onChange={(e) => setSpace({ ...space, name: e.currentTarget.value })} maxLength={120} data-testid='agent-memory-space-name' />
          <Select label='Tipo' data={[{ value: 'team', label: 'Equipo' }, { value: 'company', label: 'Empresa' }, { value: 'project', label: 'Proyecto' }]} value={space.kind} onChange={(v) => v && setSpace({ ...space, kind: v })} allowDeselect={false} />
          <Text size='sm' c='dimmed'>Nace sin agentes. Después dé acceso a cada uno.</Text>
          <Button loading={saving} onClick={() => void send({ action: 'memory-space', ...space })} data-testid='agent-memory-space-save'>
            Crear
          </Button>
        </Stack>
      </Modal>
      <Modal opened={form === 'loan' && asking === null} onClose={() => setForm(null)} title={`${data.agent.name} presta temas`} centered>
        <Stack>
          <Select label='A qué agente' data={others.map((a) => ({ value: a.code, label: a.name }))} value={loan.borrower || null} onChange={(v) => setLoan({ ...loan, borrower: v ?? '' })} data-testid='agent-memory-loan-borrower' />
          <TagsInput label='Temas' description={topics.length ? 'Escoja de los temas que el agente ya tiene, o escriba uno.' : 'El agente todavía no tiene notas para compartir. Puede escribir el tema.'} data={topics.map((t) => t.topic)} value={loan.topics} onChange={(v) => setLoan({ ...loan, topics: v })} data-testid='agent-memory-loan-topics' />
          <SimpleGrid cols={2}>
            <Select label='Permiso' data={[{ value: 'read', label: 'Lee' }, { value: 'write', label: 'Lee y escribe' }]} value={loan.access} onChange={(v) => v && setLoan({ ...loan, access: v as MemoryAccess })} allowDeselect={false} />
            <TextInput type='date' label='Hasta' value={loan.until} min={inDays(1)} max={inDays(365)} onChange={(e) => setLoan({ ...loan, until: e.currentTarget.value })} />
          </SimpleGrid>
          <TextInput label='Motivo' value={loan.reason} onChange={(e) => setLoan({ ...loan, reason: e.currentTarget.value })} maxLength={300} data-testid='agent-memory-loan-reason' />
          <Button
            disabled={!loan.borrower || !loan.topics.length || !loan.reason.trim() || !loan.until}
            onClick={() => setAsking({
              text: `${others.find((a) => a.code === loan.borrower)?.name} podrá ${loan.access === 'write' ? 'leer y escribir' : 'leer'} estos temas de ${data.agent.name}: ${loan.topics.join(', ')}. Hasta el ${loan.until}.`,
              body: { action: 'memory-loan', borrower: loan.borrower, topics: loan.topics, access: loan.access, reason: loan.reason, endsAt: `${loan.until}T23:59:00-05:00`, confirmed: true },
            })}
            data-testid='agent-memory-loan-save'
          >
            Prestar
          </Button>
        </Stack>
      </Modal>
    </Card>
  );
}
