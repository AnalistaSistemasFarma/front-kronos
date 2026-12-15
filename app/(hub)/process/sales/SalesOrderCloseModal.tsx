'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, Stack, Text, Textarea, ThemeIcon } from '@mantine/core';
import { IconDoorExit } from '@tabler/icons-react';
import toast from 'react-hot-toast';

/**
 * Close a sales order (SAPSEND ModalAlertCancelOrder): asks for the reason, which is mandatory, and closes the
 * order in SAP (the reason is saved in the order as «Name: comment»). The server checks the permission again.
 */
export default function SalesOrderCloseModal({ opened, onClose, companyId, docEntry, docNum, onClosed }: {
  opened: boolean;
  onClose: () => void;
  companyId: string | null;
  docEntry: number;
  docNum: number;
  onClosed: () => void;
}) {
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened) {
      setComment('');
      setError(null);
    }
  }, [opened]);

  const confirm = async () => {
    if (!comment.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const r = await fetch('/api/sales/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: Number(companyId), docEntry, comment: comment.trim() }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'No se pudo cerrar la orden de venta.');
      toast.success(`Orden de venta ${docNum} cerrada en SAP.`);
      onClosed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal opened={opened} onClose={() => !saving && onClose()} centered size='md' zIndex={1400} title={<Text fw={700}>{'Cerrar orden de venta'}</Text>}>
      <Stack align='center' gap='sm'>
        <ThemeIcon size={56} radius='xl' color='red' variant='light'>
          <IconDoorExit size={30} />
        </ThemeIcon>
        <Text fw={600} ta='center'>{`¿Está seguro de cerrar la orden de venta ${docNum}?`}</Text>
        <Text size='sm' c='dimmed' ta='center'>{'La orden se cierra en SAP y ya no se podrá entregar ni facturar lo pendiente.'}</Text>
        <Textarea
          w='100%' autosize minRows={3} maxLength={200} data-autofocus required
          label='Motivo' placeholder='Comentario del porqué se cierra.'
          value={comment} onChange={(e) => setComment(e.currentTarget.value)}
          description={`${comment.length}/200`}
        />
        {error && <Alert color='red' w='100%'>{error}</Alert>}
      </Stack>
      <Group justify='flex-end' mt='md'>
        <Button variant='default' onClick={onClose} disabled={saving}>Cancelar</Button>
        <Button color='red' leftSection={<IconDoorExit size={16} />} onClick={confirm} loading={saving} disabled={!comment.trim()}>{'Cerrar orden'}</Button>
      </Group>
    </Modal>
  );
}
