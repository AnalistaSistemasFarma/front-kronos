'use client';

import { Alert, Button, Group, List, Modal, ScrollArea, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useEffect, useState, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { PROCESS_BLOCK_REASON_MAX, parseBogotaDateTime, processBlockMessage, toBogotaInput } from '../../../lib/requests-general/processBlock';

export interface BlockTarget {
  id: number;
  label: string;
  isExternal?: boolean;
}

export interface CurrentBlock {
  idProcess: number;
  reason: string;
  startsAt: string;
  endsAt: string;
  active: boolean;
  createdBy?: string;
}

interface Props {
  opened: boolean;
  onClose: () => void;
  onSaved: () => void;
  targets: BlockTarget[];
  /** Process picker shown instead of the fixed list. */
  picker?: ReactNode;
  /** Block being edited (one process). */
  current?: CurrentBlock | null;
  /** How many of the targets already have a block that would be replaced. */
  replaces?: number;
}

/** «Bloquear temporalmente»: reason, optional start and end in Bogotá time. The server validates everything again. */
export function ProcessBlockDialog({ opened, onClose, onSaved, targets, picker, current, replaces = 0 }: Props) {
  const [reason, setReason] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [saving, setSaving] = useState(false);
  const phone = useMediaQuery('(max-width: 48em)');

  useEffect(() => {
    if (!opened) return;
    setReason(current?.reason ?? '');
    setStartsAt(current && !current.active ? toBogotaInput(current.startsAt) : '');
    setEndsAt(current ? toBogotaInput(current.endsAt) : '');
  }, [opened, current]);

  const end = parseBogotaDateTime(endsAt);
  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/requests-general/process-block', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ processIds: targets.map((t) => t.id), reason, endsAt, ...(startsAt ? { startsAt } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar el bloqueo');
      toast.success(targets.length === 1 ? 'Bloqueo guardado' : `Bloqueo guardado en ${targets.length} procesos`);
      onSaved();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar el bloqueo');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={current ? 'Editar bloqueo temporal' : 'Bloquear temporalmente'} size='lg' fullScreen={phone} data-testid='process-block-dialog'>
      <Stack gap='sm'>
        {picker ?? (
        <div>
          <Text size='sm' fw={500}>
            {targets.length === 1 ? 'Proceso' : `${targets.length} procesos`}
          </Text>
          <ScrollArea.Autosize mah={150}>
            <List size='sm'>
              {targets.map((t) => (
                <List.Item key={t.id}>{t.label}</List.Item>
              ))}
            </List>
          </ScrollArea.Autosize>
        </div>
        )}
        {replaces > 0 && !current && (
          <Alert color='orange' variant='light' p='xs'>
            <Text size='sm'>{replaces === 1 ? 'Uno de los procesos ya tiene un bloqueo. Se reemplazará.' : `${replaces} de los procesos ya tienen un bloqueo. Se reemplazará.`}</Text>
          </Alert>
        )}
        {targets.some((t) => t.isExternal) && (
          <Alert color='orange' variant='light' p='xs'>
            <Text size='sm'>El formulario público también quedará bloqueado y mostrará este motivo a personas externas.</Text>
          </Alert>
        )}
        <Textarea
          label='Motivo'
          description={`Lo leerán las personas que intenten crear una solicitud. ${reason.length}/${PROCESS_BLOCK_REASON_MAX}`}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          maxLength={PROCESS_BLOCK_REASON_MAX}
          autosize
          minRows={2}
          required
          data-testid='process-block-reason'
        />
        <TextInput type='datetime-local' label='Inicio (opcional)' description='Hora de Colombia. Vacío: empieza al guardar.' value={startsAt} onChange={(e) => setStartsAt(e.currentTarget.value)} data-testid='process-block-start' />
        <TextInput type='datetime-local' label='Fin' description='Hora de Colombia. El proceso se habilita solo en ese momento.' value={endsAt} onChange={(e) => setEndsAt(e.currentTarget.value)} required data-testid='process-block-end' />
        {reason.trim() && end && (
          <Alert color='gray' variant='light' title='Mensaje que verán' data-testid='process-block-preview'>
            <Text size='sm' style={{ overflowWrap: 'anywhere' }}>
              {processBlockMessage(reason, end)}
            </Text>
          </Alert>
        )}
        <Text size='xs' c='dimmed'>
          Las solicitudes que ya existen siguen su curso.
        </Text>
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button color='orange' loading={saving} disabled={!reason.trim() || !end || targets.length === 0} onClick={() => void save()} data-testid='process-block-save'>
            {current ? 'Guardar cambios' : targets.length > 1 ? `Bloquear ${targets.length} procesos` : 'Bloquear'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Removes the block of one or more processes. Returns true when the server accepted it. */
export async function removeBlock(processIds: number[]): Promise<boolean> {
  try {
    const res = await fetch('/api/requests-general/process-block', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ processIds }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo quitar el bloqueo');
    toast.success(data.removed ? 'Bloqueo retirado' : 'Ya no había bloqueo');
    return true;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'No se pudo quitar el bloqueo');
    return false;
  }
}
