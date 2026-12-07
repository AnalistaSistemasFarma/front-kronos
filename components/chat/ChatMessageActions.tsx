'use client';

import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Alert, Button, Group, Menu, Modal, Stack, Text, Textarea } from '@mantine/core';
import { IconAlertCircle, IconBan, IconDots, IconPencil, IconTrash } from '@tabler/icons-react';
import { useSoftCancelButtonProps } from '../../hooks/useSoftAccentColor';
import { DELETED_MESSAGE_LABEL } from '../../lib/chat/message-edit-rules';

/**
 * EDIT / DELETE of my own chat messages (2026-12-03): the ⋯ menu of the bubble (desktop, shown on
 * hover like the react button), the inline editor and the delete confirmation. On the phone the same
 * actions live in the long-press sheet (HojaMensaje). The server checks every rule again.
 */

export function MessageMenu({
  canEdit,
  canDelete,
  onEdit,
  onDelete,
}: {
  canEdit: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (!canEdit && !canDelete) return null;
  return (
    <Menu opened={open} onChange={setOpen} position='bottom-end' withinPortal shadow='md' width={180}>
      <Menu.Target>
        <ActionIcon
          variant='subtle'
          color='gray'
          radius='xl'
          size='sm'
          className={`chat-reaccionar-btn${open ? ' chat-reaccionar-btn--abierto' : ''}`}
          aria-label='Más acciones del mensaje'
          title='Más acciones'
          data-testid='chat-mensaje-menu'
        >
          <IconDots size={16} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        {canEdit && (
          <Menu.Item leftSection={<IconPencil size={16} />} onClick={onEdit} data-testid='chat-mensaje-editar'>
            Editar
          </Menu.Item>
        )}
        {canDelete && (
          <Menu.Item
            color='red'
            leftSection={<IconTrash size={16} />}
            onClick={onDelete}
            data-testid='chat-mensaje-eliminar'
          >
            Eliminar
          </Menu.Item>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}

/** Inline editor inside the bubble. Enter + Ctrl/⌘ saves, Escape cancels. */
export function InlineMessageEditor({
  initial,
  onSave,
  onCancel,
}: {
  initial: string;
  /** Resolves to an error text, or null when saved. */
  onSave: (text: string) => Promise<string | null>;
  onCancel: () => void;
}) {
  const cancelButtonProps = useSoftCancelButtonProps();
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const unchanged = text.trim() === initial.trim();
  const empty = text.trim() === '';

  const save = async () => {
    if (saving || empty) return;
    if (unchanged) {
      onCancel();
      return;
    }
    setSaving(true);
    setError(null);
    const result = await onSave(text);
    setSaving(false);
    if (result) setError(result);
  };

  return (
    <Stack gap={6} className='chat-editor-mensaje' data-testid='chat-editor-mensaje' onClick={(e) => e.stopPropagation()}>
      {error && (
        <Alert color='red' variant='light' icon={<IconAlertCircle size={16} />} p='xs'>
          {error}
        </Alert>
      )}
      <Textarea
        ref={ref}
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        autosize
        minRows={1}
        maxRows={10}
        size='md'
        aria-label='Editar mensaje'
        disabled={saving}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void save();
          }
        }}
      />
      <Group gap='xs' justify='flex-end'>
        <Button size='xs' {...cancelButtonProps} onClick={onCancel} disabled={saving} data-testid='chat-editor-cancelar'>
          Cancelar
        </Button>
        <Button size='xs' onClick={() => void save()} loading={saving} disabled={empty} data-testid='chat-editor-guardar'>
          Guardar
        </Button>
      </Group>
    </Stack>
  );
}

/** Confirmation before deleting. */
export function DeleteMessageModal({
  opened,
  onClose,
  onConfirm,
}: {
  opened: boolean;
  onClose: () => void;
  /** Resolves to an error text, or null when deleted. */
  onConfirm: () => Promise<string | null>;
}) {
  const cancelButtonProps = useSoftCancelButtonProps();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (opened) setError(null);
  }, [opened]);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    const result = await onConfirm();
    setBusy(false);
    if (result) setError(result);
  };
  return (
    <Modal opened={opened} onClose={busy ? () => undefined : onClose} title='¿Eliminar este mensaje?' centered size='sm'>
      <Stack gap='sm'>
        {error && (
          <Alert color='red' variant='light' icon={<IconAlertCircle size={16} />}>
            {error}
          </Alert>
        )}
        <Text size='sm'>
          El mensaje y sus adjuntos dejarán de verse para todos los participantes. En su lugar aparecerá{' '}
          <b>{DELETED_MESSAGE_LABEL}</b>. Esta acción no se puede deshacer.
        </Text>
        <Group justify='flex-end' gap='xs'>
          <Button {...cancelButtonProps} onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button color='red' onClick={() => void confirm()} loading={busy} data-testid='chat-confirmar-eliminar'>
            Eliminar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** What a deleted message shows, for everybody. */
export function DeletedMessageContent() {
  return (
    <Group gap={6} wrap='nowrap' className='chat-mensaje-eliminado' data-testid='chat-mensaje-eliminado'>
      <IconBan size={14} aria-hidden />
      <Text size='sm' fs='italic'>
        {DELETED_MESSAGE_LABEL}
      </Text>
    </Group>
  );
}
