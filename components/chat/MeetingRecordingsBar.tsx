'use client';

import { useRef, useState } from 'react';
import { Alert, Badge, Button, Group, Modal, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconEyeOff, IconEye, IconFileText, IconRecordMail, IconSend, IconTrash, IconVideo, IconX } from '@tabler/icons-react';
import {
  AUDIO_RETENTION_DAYS,
  deleteBlockedReason,
  formatBogotaDateTime,
  formatElapsed,
  type MeetingRecordingDto,
  type MeetingStatus,
} from '../../lib/meeting-recorder/rules';

/**
 * Meetings recorded in this thread (2026-12-22, Nicolás Rivera, SynerLink prod conv 1 msg 60099: the
 * pinned meetings took too much space and could not be removed).
 *   - LiveRecordings: a live recording always has its own row; it cannot be removed.
 *   - MeetingRecordingsBar: ONE line. One meeting shows its name; several collapse into «3 reuniones».
 *     The X removes them from the chat of this person only (server side, every device).
 *   - MeetingListModal: every meeting of the thread, including the removed ones, with «Borrar» for the
 *     person who recorded it.
 */

const STATUS_COLORS: Record<MeetingStatus, string> = {
  recording: 'red',
  pending: 'gray',
  transcribing: 'blue',
  ready: 'green',
  error: 'red',
  canceled: 'gray',
};

export function LiveRecordings({ recordings }: { recordings: MeetingRecordingDto[] }) {
  return recordings.map((r) => (
    <div key={r.id} className='meeting-bar meeting-bar--live' role='status' data-testid={`meeting-live-${r.id}`}>
      <IconRecordMail size={16} aria-hidden='true' className='meeting-bar__icon' />
      <Text size='xs' fw={700} style={{ flex: '0 0 auto' }}>
        Grabando ahora
      </Text>
      <Text size='xs' truncate title={r.title}>
        {r.title}
      </Text>
    </div>
  ));
}

export function MeetingRecordingsBar({
  recordings,
  busy,
  onOpenList,
  onView,
  onDismiss,
}: {
  /** Every meeting of the thread that is not live, newest first. */
  recordings: MeetingRecordingDto[];
  busy: boolean;
  onOpenList: () => void;
  onView: (id: number) => void;
  onDismiss: (ids: number[]) => Promise<boolean>;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const pinned = recordings.filter((r) => !r.dismissed);
  if (recordings.length === 0) return null;

  if (pinned.length === 0) {
    return (
      <UnstyledButton
        className='meeting-bar__button meeting-bar__button--quiet'
        onClick={onOpenList}
        aria-haspopup='dialog'
        aria-label={`Reuniones de esta conversación (${recordings.length})`}
        data-testid='meeting-list-open'
      >
        <IconVideo size={16} aria-hidden='true' />
        <span>Reuniones</span>
      </UnstyledButton>
    );
  }

  const single = pinned.length === 1 ? pinned[0] : null;
  const processing = pinned.filter((r) => r.status === 'pending' || r.status === 'transcribing').length;
  const failed = pinned.filter((r) => r.status === 'error').length;
  const color = failed > 0 ? 'red' : processing > 0 ? 'blue' : 'green';
  const label = single ? single.title : `${pinned.length} reuniones`;
  // «Listo» is only announced (aria-label): the room goes to the title.
  const detail = single ? (single.status === 'ready' ? null : single.statusLabel) : processing > 0 ? `${processing} en proceso` : failed > 0 ? `${failed} con error` : null;
  const removeLabel = single ? `Quitar del chat: ${single.title}` : `Quitar del chat las ${pinned.length} reuniones`;

  const dismiss = async () => {
    // The X disappears with the row: keep the keyboard focus on the «Reuniones» button that replaces it.
    const box = boxRef.current?.parentElement;
    if (await onDismiss(pinned.map((r) => r.id))) {
      requestAnimationFrame(() => box?.querySelector<HTMLButtonElement>('[data-testid="meeting-list-open"]')?.focus());
    }
  };

  return (
    <div className='meeting-bar' ref={boxRef} data-testid='meeting-bar'>
      <UnstyledButton
        className='meeting-bar__button meeting-bar__main'
        onClick={onOpenList}
        aria-haspopup='dialog'
        aria-label={`${label}${single || detail ? `, ${(detail ?? single!.statusLabel).toLowerCase()}` : ''}. Abrir la lista de reuniones`}
        title={single?.title}
        data-testid='meeting-bar-open'
      >
        <span className='meeting-bar__dot' style={{ backgroundColor: `var(--mantine-color-${color}-6)` }} aria-hidden='true' />
        <span className='meeting-bar__title'>{label}</span>
        {detail && (
          <span className='meeting-bar__detail' data-testid='meeting-recording-status'>
            {detail}
          </span>
        )}
      </UnstyledButton>
      {single?.status === 'ready' && (
        <Tooltip label='Ver transcripción'>
          <UnstyledButton
            className='meeting-bar__button meeting-bar__action'
            onClick={() => onView(single.id)}
            aria-label={`Ver transcripción: ${single.title}`}
            data-testid='meeting-recording-view'
          >
            <IconFileText size={16} aria-hidden='true' />
          </UnstyledButton>
        </Tooltip>
      )}
      <Tooltip label={single ? 'Quitar del chat' : 'Quitar todas del chat'}>
        <UnstyledButton className='meeting-bar__button meeting-bar__action' onClick={() => void dismiss()} disabled={busy} aria-label={removeLabel} data-testid='meeting-bar-dismiss'>
          <IconX size={16} aria-hidden='true' />
        </UnstyledButton>
      </Tooltip>
    </div>
  );
}

export function MeetingListModal({
  recordings,
  busyId,
  error,
  onClose,
  onView,
  onSend,
  onDismiss,
  onDelete,
}: {
  recordings: MeetingRecordingDto[];
  busyId: number | null;
  error: string | null;
  onClose: () => void;
  onView: (id: number) => void;
  onSend: (id: number) => void;
  onDismiss: (id: number, dismissed: boolean) => void;
  onDelete: (id: number) => Promise<boolean>;
}) {
  const [confirming, setConfirming] = useState<MeetingRecordingDto | null>(null);

  // One dialog at a time: the confirmation replaces the list and gives it back at the end.
  if (confirming) {
    const back = () => setConfirming(null);
    return (
      <Modal opened onClose={back} title='Borrar reunión' centered closeButtonProps={{ 'aria-label': 'Cerrar' }} data-testid='meeting-delete-modal'>
        <Stack gap='sm'>
          <Text size='sm'>
            ¿Confirma que desea borrar <b>{confirming.title}</b>? Dejará de verse para todas las personas de esta conversación y no podrá recuperarla.
          </Text>
          <Text size='sm' className='chat-text-muted'>
            El audio se elimina del servidor a más tardar {AUDIO_RETENTION_DAYS} días después de la grabación. Los mensajes que ya están en el chat (la
            transcripción y el resumen del asistente) no se borran.
          </Text>
          {error && <Alert color='red'>{error}</Alert>}
          <Group justify='flex-end' gap='xs'>
            <Button className='meeting-action' variant='default' onClick={back} data-autofocus>
              Cancelar
            </Button>
            <Button
              className='meeting-action'
              color='red'
              leftSection={<IconTrash size={16} />}
              loading={busyId === confirming.id}
              onClick={async () => {
                if (await onDelete(confirming.id)) back();
              }}
              data-testid='meeting-delete-confirm'
            >
              Borrar reunión
            </Button>
          </Group>
        </Stack>
      </Modal>
    );
  }

  return (
    <Modal opened onClose={onClose} title='Reuniones de esta conversación' size='lg' closeButtonProps={{ 'aria-label': 'Cerrar' }} data-testid='meeting-list-modal'>
      <Stack gap='sm'>
        {error && <Alert color='red'>{error}</Alert>}
        {recordings.length === 0 && <Text size='sm'>No hay reuniones grabadas en esta conversación.</Text>}
        {recordings.length > 0 && (
          <ul className='meeting-list'>
            {recordings.map((r) => {
              const blocked = r.mine ? deleteBlockedReason(r.status) : null;
              const live = r.status === 'recording';
              return (
                <li key={r.id} className='meeting-list__item' data-testid={`meeting-item-${r.id}`}>
                  <Group gap='xs' wrap='nowrap' justify='space-between' align='flex-start'>
                    <Text size='sm' fw={600} style={{ overflowWrap: 'anywhere' }}>
                      {r.title}
                    </Text>
                    <Badge size='sm' variant='light' color={STATUS_COLORS[r.status]} style={{ flex: '0 0 auto' }}>
                      {r.statusLabel}
                    </Badge>
                  </Group>
                  <Text size='xs' className='chat-text-muted'>
                    {formatBogotaDateTime(new Date(r.startedAt))}
                    {r.durationMs !== null ? ` · ${formatElapsed(r.durationMs)}` : ''}
                    {r.dismissed && !live ? ' · Fuera del chat' : ''}
                  </Text>
                  {r.status === 'error' && r.error && (
                    <Text size='xs' c='red'>
                      {r.error}
                    </Text>
                  )}
                  <Group gap={4} mt={4} className='meeting-list__actions'>
                    {r.status === 'ready' && (
                      <Button className='meeting-action' size='compact-sm' variant='subtle' leftSection={<IconFileText size={16} />} onClick={() => onView(r.id)} aria-label={`Ver transcripción: ${r.title}`}>
                        Transcripción
                      </Button>
                    )}
                    {r.status === 'ready' && r.mine && !r.summaryPosted && (
                      <Button className='meeting-action' size='compact-sm' variant='subtle' leftSection={<IconSend size={16} />} disabled={busyId !== null} onClick={() => onSend(r.id)} aria-label={`Enviar al asistente: ${r.title}`}>
                        Enviar al asistente
                      </Button>
                    )}
                    {!live && (
                      <Button
                        className='meeting-action meeting-action--neutral'
                        size='compact-sm'
                        variant='subtle'
                        color='gray'
                        leftSection={r.dismissed ? <IconEye size={16} /> : <IconEyeOff size={16} />}
                        disabled={busyId !== null}
                        onClick={() => onDismiss(r.id, !r.dismissed)}
                        aria-label={`${r.dismissed ? 'Mostrar en el chat' : 'Quitar del chat'}: ${r.title}`}
                      >
                        {r.dismissed ? 'Mostrar en el chat' : 'Quitar del chat'}
                      </Button>
                    )}
                    {r.mine && !blocked && (
                      <Button className='meeting-action' size='compact-sm' variant='subtle' color='red' leftSection={<IconTrash size={16} />} disabled={busyId !== null} onClick={() => setConfirming(r)} aria-label={`Borrar: ${r.title}`}>
                        Borrar
                      </Button>
                    )}
                  </Group>
                  {blocked && (
                    <Text size='xs' className='chat-text-muted'>
                      {blocked}
                    </Text>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <Text size='xs' className='chat-text-muted'>
          Quitar del chat solo cambia lo que usted ve. Borrar aplica para todas las personas y solo puede hacerlo quien grabó la reunión.
        </Text>
      </Stack>
    </Modal>
  );
}
