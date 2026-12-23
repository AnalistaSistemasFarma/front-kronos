'use client';

import { Badge, Button, Card, Checkbox, Group, Loader, ScrollArea, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconClockPause, IconSearch } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatBlockDate } from '../../../lib/requests-general/processBlock';
import { ProcessBlockDialog, removeBlock, type CurrentBlock } from './ProcessBlockDialog';

interface FlowRow {
  id: number;
  process: string;
  category: string | null;
  company: string | null;
  is_external?: boolean | null;
}

interface FlowOption {
  id: number;
  process: string;
  detail: string;
  search: string;
  isExternal: boolean;
}

interface BlockGroup {
  key: string;
  block: CurrentBlock;
  flows: FlowOption[];
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** One option per process: the endpoint repeats a flow for each company and owner. */
export function toFlowOptions(rows: FlowRow[]): FlowOption[] {
  const byId = new Map<number, FlowRow[]>();
  for (const row of rows) byId.set(row.id, [...(byId.get(row.id) ?? []), row]);
  return [...byId.entries()]
    .map(([id, group]) => {
      const companies = [...new Set(group.map((g) => g.company?.trim()).filter(Boolean))].join(', ');
      const process = group[0].process.trim();
      const detail = [companies, group[0].category?.trim()].filter(Boolean).join(' · ');
      return { id, process, detail, search: plain(`${process} ${detail} ${id}`), isExternal: group.some((g) => Boolean(g.is_external)) };
    })
    .sort((a, b) => a.process.localeCompare(b.process, 'es') || a.detail.localeCompare(b.detail, 'es'));
}

/** Every word must match, in any order and without accents: "pago tesoreria". */
export function filterFlows(flows: FlowOption[], text: string): FlowOption[] {
  const words = plain(text).split(/\s+/).filter(Boolean);
  return words.length ? flows.filter((f) => words.every((w) => f.search.includes(w))) : flows;
}

/** Blocks saved together (same process name, reason and dates) read as one line. */
export function groupBlocks(blocks: CurrentBlock[], flows: FlowOption[]): BlockGroup[] {
  const byId = new Map(flows.map((f) => [f.id, f]));
  const groups = new Map<string, BlockGroup>();
  for (const block of blocks) {
    const flow = byId.get(block.idProcess) ?? { id: block.idProcess, process: `Proceso ${block.idProcess}`, detail: '', search: '', isExternal: false };
    const key = [flow.process, block.reason, block.startsAt.slice(0, 16), block.endsAt, block.active].join('|');
    const group = groups.get(key);
    if (group) group.flows.push(flow);
    else groups.set(key, { key, block, flows: [flow] });
  }
  return [...groups.values()];
}

/** «Bloqueos temporales» in the workflow administration: current and scheduled blocks, and a new one for several processes. */
export function ProcessBlockPanel() {
  const [canManage, setCanManage] = useState(false);
  const [blocks, setBlocks] = useState<CurrentBlock[]>([]);
  const [flows, setFlows] = useState<FlowOption[] | null>(null);
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<number[]>([]);
  const [dialog, setDialog] = useState<'new' | BlockGroup | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const loadBlocks = useCallback(async () => {
    const res = await fetch('/api/requests-general/process-block', { cache: 'no-store' }).catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as { canManage: boolean; blocks: CurrentBlock[] };
    setCanManage(data.canManage);
    setBlocks(data.blocks);
  }, []);
  useEffect(() => {
    void loadBlocks();
  }, [loadBlocks]);
  useEffect(() => {
    if (!canManage) return;
    fetch('/api/requests-general/workflow-administration?active=1', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: FlowRow[]) => setFlows(toFlowOptions(Array.isArray(rows) ? rows : [])))
      .catch(() => setFlows([]));
  }, [canManage]);

  const visible = useMemo(() => filterFlows(flows ?? [], search), [flows, search]);
  const groups = useMemo(() => groupBlocks(blocks, flows ?? []), [blocks, flows]);
  if (!canManage) return null;

  const editing = dialog && dialog !== 'new' ? dialog : null;
  const targets = (editing ? editing.flows : (flows ?? []).filter((f) => chosen.includes(f.id))).map((f) => ({ id: f.id, label: [f.process, f.detail].filter(Boolean).join(' · '), isExternal: f.isExternal }));
  const visibleIds = visible.map((f) => f.id);
  const allVisible = visibleIds.length > 0 && visibleIds.every((id) => chosen.includes(id));
  const toggleVisible = () => setChosen((prev) => (allVisible ? prev.filter((id) => !visibleIds.includes(id)) : [...new Set([...prev, ...visibleIds])]));

  const remove = async (group: BlockGroup) => {
    setRemoving(true);
    if (await removeBlock(group.flows.map((f) => f.id))) await loadBlocks();
    setRemoving(false);
    setConfirming(null);
  };

  const picker = (
    <Stack gap='xs'>
      <TextInput
        label='Procesos'
        description='Busque por proceso, categoría o empresa. Puede elegir varios.'
        placeholder='Ej.: Solicitud de Pago'
        leftSection={<IconSearch size={16} />}
        value={search}
        onChange={(e) => setSearch(e.currentTarget.value)}
        required
        data-testid='process-block-search'
      />
      {flows === null ? (
        <Loader size='sm' />
      ) : (
        <>
          <Group justify='space-between' gap='xs'>
            <Text size='sm' fw={500} data-testid='process-block-count'>
              {chosen.length === 1 ? '1 proceso elegido' : `${chosen.length} procesos elegidos`}
            </Text>
            {search.trim() && visible.length > 0 && (
              <Button size='xs' variant='light' onClick={toggleVisible} data-testid='process-block-all'>
                {allVisible ? 'Quitar los de la búsqueda' : `Elegir los ${visible.length} de la búsqueda`}
              </Button>
            )}
          </Group>
          <ScrollArea.Autosize mah={260} type='auto'>
            <Stack gap='xs' pr='sm'>
              {visible.map((f) => (
                <Checkbox
                  key={f.id}
                  label={f.process}
                  description={f.detail}
                  checked={chosen.includes(f.id)}
                  onChange={() => setChosen((prev) => (prev.includes(f.id) ? prev.filter((x) => x !== f.id) : [...prev, f.id]))}
                />
              ))}
              {visible.length === 0 && (
                <Text size='sm' c='dimmed'>
                  Ningún proceso activo coincide con la búsqueda.
                </Text>
              )}
            </Stack>
          </ScrollArea.Autosize>
        </>
      )}
    </Stack>
  );

  return (
    <Card shadow='sm' p='lg' radius='md' withBorder mb='6' data-testid='process-block-panel'>
      <Stack gap='md'>
        <Group justify='space-between'>
          <Group gap='xs'>
            <IconClockPause size={20} />
            <Title order={3}>Bloqueos temporales</Title>
          </Group>
          <Button
            color='orange'
            onClick={() => {
              setChosen([]);
              setSearch('');
              setDialog('new');
            }}
            data-testid='process-block-new'
          >
            Bloquear temporalmente
          </Button>
        </Group>
        {groups.length === 0 && (
          <Text size='sm' c='dimmed'>
            No hay bloqueos vigentes ni programados.
          </Text>
        )}
        {groups.map((g) => (
          <Card key={g.key} withBorder radius='md' p='md' data-testid='process-block-item'>
            <Stack gap={6}>
              <Group gap='xs'>
                <Badge variant='light' color={g.block.active ? 'orange' : 'blue'}>
                  {g.block.active ? 'Bloqueado ahora' : 'Programado'}
                </Badge>
                <Text fw={600}>{g.flows[0].process}</Text>
                {g.flows.length > 1 && (
                  <Text size='sm' c='dimmed'>
                    {g.flows.length} procesos
                  </Text>
                )}
              </Group>
              <Text size='sm' c='dimmed'>
                {g.flows.map((f) => f.detail).filter(Boolean).join(' · ')}
              </Text>
              <Text size='sm'>
                {g.block.active ? 'Empezó el' : 'Empieza el'} {formatBlockDate(g.block.startsAt).replace(/\.$/, '')}. Termina el {formatBlockDate(g.block.endsAt).replace(/\.$/, '')}.
              </Text>
              <Text size='sm' style={{ overflowWrap: 'anywhere' }}>
                Motivo: {g.block.reason}
              </Text>
              {confirming === g.key ? (
                <Group gap='xs'>
                  <Text size='sm'>¿Quitar el bloqueo ahora?</Text>
                  <Button size='xs' variant='default' onClick={() => setConfirming(null)}>
                    No
                  </Button>
                  <Button size='xs' color='red' loading={removing} onClick={() => void remove(g)} data-testid='process-block-item-confirm'>
                    Sí, quitar
                  </Button>
                </Group>
              ) : (
                <Group gap='xs'>
                  <Button size='xs' variant='light' color='orange' onClick={() => setDialog(g)} data-testid='process-block-item-edit'>
                    Editar bloqueo
                  </Button>
                  <Button size='xs' variant='subtle' color='red' onClick={() => setConfirming(g.key)} data-testid='process-block-item-remove'>
                    Quitar bloqueo
                  </Button>
                </Group>
              )}
            </Stack>
          </Card>
        ))}
      </Stack>
      <ProcessBlockDialog
        opened={dialog !== null}
        onClose={() => setDialog(null)}
        onSaved={() => void loadBlocks()}
        targets={targets}
        picker={editing ? undefined : picker}
        current={editing?.block ?? null}
        replaces={editing ? 0 : chosen.filter((id) => blocks.some((b) => b.idProcess === id)).length}
      />
    </Card>
  );
}
