'use client';

import { Badge, Button, Card, Group, Stack, Text } from '@mantine/core';
import { IconClockPause } from '@tabler/icons-react';
import { useCallback, useEffect, useState } from 'react';
import { formatBlockDate, type ProcessBlockView } from '../../../lib/requests-general/processBlock';
import { ProcessBlockDialog, removeBlock, type CurrentBlock } from './ProcessBlockDialog';

interface BlockState {
  block: ProcessBlockView | null;
  canManage: boolean;
  current?: CurrentBlock | null;
}

/** «Bloqueo temporal» of one flow. Everyone sees the state; only administrators change it. */
export function ProcessBlockCard({ processId, label, isExternal, active, onChanged }: { processId: number; label: string; isExternal?: boolean; active: boolean; onChanged?: () => void }) {
  const [state, setState] = useState<BlockState | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/requests-general/process-block?id=${processId}`, { cache: 'no-store' });
    if (res.ok) setState((await res.json()) as BlockState);
  }, [processId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!state || (!state.canManage && !state.block)) return null;
  const current = state.current ?? null;
  const changed = () => {
    void load();
    onChanged?.();
  };
  const remove = async () => {
    setRemoving(true);
    if (await removeBlock([processId])) changed();
    setRemoving(false);
    setConfirming(false);
  };

  return (
    <Card withBorder radius='md' p='md' data-testid='process-block-card'>
      <Stack gap='sm'>
        <Group justify='space-between'>
          <Group gap='xs'>
            <IconClockPause size={18} style={{ color: `var(--mantine-color-${state.block ? 'orange-6' : 'dimmed'})` }} />
            <Text size='sm' c='dimmed' fw={500}>
              Bloqueo temporal
            </Text>
            <Badge variant='light' color={state.block ? 'orange' : current ? 'blue' : 'gray'}>
              {state.block ? 'Bloqueado temporalmente' : current ? 'Programado' : 'Sin bloqueo'}
            </Badge>
          </Group>
          {state.canManage && (
            <Group gap='xs'>
              {current && !confirming && (
                <Button size='xs' variant='subtle' color='red' onClick={() => setConfirming(true)} data-testid='process-block-remove'>
                  Quitar bloqueo
                </Button>
              )}
              {confirming && (
                <>
                  <Button size='xs' variant='default' onClick={() => setConfirming(false)}>
                    No
                  </Button>
                  <Button size='xs' color='red' loading={removing} onClick={() => void remove()} data-testid='process-block-remove-confirm'>
                    Sí, quitar ahora
                  </Button>
                </>
              )}
              {!confirming && (current || active) && (
                <Button size='xs' variant='light' color='orange' onClick={() => setEditing(true)} data-testid='process-block-edit'>
                  {current ? 'Editar bloqueo' : 'Bloquear temporalmente'}
                </Button>
              )}
            </Group>
          )}
        </Group>
        {current ? (
          <Text size='sm' style={{ overflowWrap: 'anywhere' }}>
            {`Desde el ${formatBlockDate(current.startsAt)} hasta el ${formatBlockDate(current.endsAt).replace(/\.$/, '')}. Motivo: ${current.reason}`}
          </Text>
        ) : (
          state.block && (
            <Text size='sm' style={{ overflowWrap: 'anywhere' }}>
              {state.block.message}
            </Text>
          )
        )}
        {current?.createdBy && (
          <Text size='xs' c='dimmed'>
            Lo puso {current.createdBy}
          </Text>
        )}
      </Stack>
      <ProcessBlockDialog opened={editing} onClose={() => setEditing(false)} onSaved={changed} targets={[{ id: processId, label, isExternal }]} current={current} />
    </Card>
  );
}
