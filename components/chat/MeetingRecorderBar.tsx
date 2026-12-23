'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ActionIcon, Alert, Button, Group, Paper, Stack, Text, Tooltip } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconMessageCircle, IconPlayerPause, IconPlayerPlay, IconPlayerStop, IconTrash, IconX } from '@tabler/icons-react';
import { useMeetingRecorder } from './useMeetingRecorder';
import { CaptureWarning, DiscardRecordingModal, RecorderMeter } from './MeetingRecorderParts';
import { OPEN_CONVERSATION_EVENT } from '../../lib/chat/open-conversation-event';

const STATUS_TITLES = {
  idle: 'Grabación terminada',
  starting: 'Preparando la grabación…',
  recording: 'Grabando',
  interrupted: 'Grabación interrumpida',
  paused: 'Grabación en pausa',
  stopping: 'Guardando la grabación…',
} as const;

/**
 * Floating bar of the app-level meeting recording (2026-12-23): in every SynerLink section while a
 * meeting is being recorded and its conversation is not on screen (there, the panel has the controls).
 */
export default function MeetingRecorderBar() {
  const rec = useMeetingRecorder();
  const router = useRouter();
  const wide = useMediaQuery('(min-width: 640px)') ?? true;
  const [confirming, setConfirming] = useState(false);
  const { session, status } = rec;
  const message = rec.error ?? rec.offline ?? rec.notice;
  if (!session || rec.inlineVisible || (status === 'idle' && !message)) return null;

  const idle = status === 'idle';
  const paused = status === 'paused';
  const goBack = () => {
    // A project page that already has this conversation opens it in place.
    const event = new CustomEvent(OPEN_CONVERSATION_EVENT, { cancelable: true, detail: { conversationId: rec.conversationId } });
    if (window.dispatchEvent(event) && rec.returnHref) router.push(rec.returnHref);
  };
  const buttons = [
    ...(rec.returnHref ? [{ key: 'back', label: 'Volver a la conversación', short: 'Volver', icon: <IconMessageCircle size={18} />, color: 'blue', onClick: goBack, disabled: false }] : []),
    ...(idle
      ? []
      : [
          paused
            ? { key: 'resume', label: 'Reanudar', short: 'Reanudar', icon: <IconPlayerPlay size={18} />, color: 'blue', onClick: () => session.resume(), disabled: false }
            : { key: 'pause', label: 'Pausar', short: 'Pausar', icon: <IconPlayerPause size={18} />, color: 'blue', onClick: () => session.pause(), disabled: status !== 'recording' && status !== 'interrupted' },
          { key: 'stop', label: 'Detener', short: 'Detener', icon: <IconPlayerStop size={18} />, color: 'red', onClick: () => void session.stop(), disabled: status === 'stopping' || status === 'starting' },
          { key: 'discard', label: 'Descartar', short: 'Descartar', icon: <IconTrash size={18} />, color: 'gray', onClick: () => setConfirming(true), disabled: false },
        ]),
  ];

  return (
    <Paper data-testid='meeting-recorder-bar' role='region' aria-label='Grabación de reunión en curso' shadow='md' radius='lg' withBorder px='sm' py={8} className='floating-session-bar'>
      <Stack gap={6}>
        <Group gap='xs' wrap='nowrap' justify='space-between'>
          <Group gap='xs' wrap='nowrap' style={{ minWidth: 0 }}>
            <span
              aria-hidden
              style={{ width: 10, height: 10, borderRadius: '50%', flex: 'none', background: `var(--mantine-color-${status === 'recording' ? 'red' : status === 'interrupted' ? 'orange' : 'gray'}-6)` }}
            />
            <div style={{ minWidth: 0 }}>
              <Text size='sm' fw={600} truncate title={rec.title}>
                {rec.title || 'Reunión'}
              </Text>
              <Text size='xs' className='chat-text-muted' role='status' truncate>
                {STATUS_TITLES[status]}
              </Text>
            </div>
          </Group>
          {!idle && <RecorderMeter compact />}
          {idle && (
            <ActionIcon variant='subtle' radius='xl' color='gray' aria-label='Cerrar aviso' onClick={() => session.dismissMessages()}>
              <IconX size={18} />
            </ActionIcon>
          )}
        </Group>
        <CaptureWarning rec={rec} session={session} />
        {message && (
          <Alert color={rec.error ? 'red' : 'yellow'} radius='md' py={6} px='sm' withCloseButton={!idle && !rec.offline} closeButtonLabel='Cerrar aviso' onClose={() => session.dismissMessages()} data-testid='meeting-recorder-bar-message'>
            <Text size='xs'>{message}</Text>
          </Alert>
        )}
        <Group gap={6} wrap='nowrap' justify='flex-end'>
          {buttons.map((b) =>
            wide ? (
              <Button key={b.key} size='compact-sm' style={{ flex: '0 0 auto' }} variant={b.key === 'stop' ? 'filled' : 'light'} color={b.color} leftSection={b.icon} onClick={b.onClick} disabled={b.disabled} aria-label={b.label}>
                {b.short}
              </Button>
            ) : (
              <Tooltip key={b.key} label={b.label} withArrow>
                <ActionIcon size={44} radius='xl' variant={b.key === 'stop' ? 'filled' : 'light'} color={b.color} onClick={b.onClick} disabled={b.disabled} aria-label={b.label}>
                  {b.icon}
                </ActionIcon>
              </Tooltip>
            )
          )}
        </Group>
      </Stack>
      {confirming && !idle && (
        <DiscardRecordingModal
          title={rec.title}
          onClose={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void session.discard();
          }}
        />
      )}
    </Paper>
  );
}
