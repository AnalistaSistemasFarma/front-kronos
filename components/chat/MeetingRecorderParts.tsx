'use client';

import { useState } from 'react';
import { Alert, Box, Button, Group, Loader, Menu, Modal, Progress, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconMicrophone } from '@tabler/icons-react';
import { formatElapsed } from '../../lib/meeting-recorder/rules';
import { listMicrophones, type MicrophoneOption } from '../../lib/meeting-recorder/recorder-browser';
import type { MeetingRecorderSession, MeetingRecorderSnapshot } from '../../lib/meeting-recorder/recorder-session';
import { useMeetingRecorderMeter } from './useMeetingRecorder';

/** Pieces shared by the panel of the conversation and the floating bar of the meeting recorder. */

export function RecorderMeter({ compact = false }: { compact?: boolean }) {
  const { elapsedMs, level } = useMeetingRecorderMeter();
  const value = Math.round(level * 100);
  return (
    <Group gap='xs' wrap='nowrap' style={{ flex: '0 0 auto' }}>
      <Text size='sm' fw={600} ff='monospace' data-testid='meeting-recorder-timer'>
        {formatElapsed(elapsedMs)}
      </Text>
      <Box aria-label='Nivel del sonido' role='meter' aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} w={compact ? 40 : 90}>
        <Progress value={value} size='sm' color={level > 0.85 ? 'orange' : 'teal'} transitionDuration={80} />
      </Box>
    </Group>
  );
}

function MicrophoneMenu({ session, label }: { session: MeetingRecorderSession; label: string }) {
  const [options, setOptions] = useState<MicrophoneOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Menu
        withinPortal
        zIndex={500}
        position='top-start'
        onOpen={() => {
          setError(null);
          void listMicrophones().then(setOptions);
        }}
      >
        <Menu.Target>
          <Button size='compact-sm' variant='default' leftSection={<IconMicrophone size={14} />} loading={busy} data-testid='meeting-recorder-change-mic'>
            Cambiar micrófono
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Label>Micrófono de esta grabación</Menu.Label>
          {options === null && <Menu.Item disabled leftSection={<Loader size={14} />}>Buscando…</Menu.Item>}
          {options?.length === 0 && <Menu.Item disabled>No se encontraron micrófonos</Menu.Item>}
          {options?.map((o) => (
            <Menu.Item
              key={o.deviceId}
              fw={o.label === label ? 700 : undefined}
              onClick={async () => {
                setBusy(true);
                setError(await session.changeMicrophone(o.deviceId));
                setBusy(false);
              }}
            >
              {o.label}
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
      {error && (
        <Text size='xs' role='alert'>
          {error}
        </Text>
      )}
    </>
  );
}

/** What is going wrong RIGHT NOW with the capture, in order of severity. Null when all is well. */
export function captureWarning(rec: MeetingRecorderSnapshot): { text: string; action: 'retry' | 'change' | null; severe: boolean } | null {
  const microphone = rec.microphoneLabel || 'predeterminado';
  if (rec.status === 'interrupted') {
    return { severe: true, action: 'retry', text: 'La grabación está interrumpida: no se recibe audio del micrófono. Se está intentando recuperar; este lapso no se graba ni se cuenta.' };
  }
  if (rec.status !== 'recording') return null;
  if (rec.microphoneLost) {
    return { severe: true, action: 'retry', text: 'Se perdió el micrófono: por ahora solo se graba el audio de la reunión. Se está intentando recuperar.' };
  }
  if (rec.silent.microphone && rec.silent.meeting) {
    return { severe: true, action: 'change', text: `No se está captando ningún sonido: ni del micrófono (${microphone}) ni de la reunión. Revise que el micrófono no esté silenciado y que haya compartido la pestaña con audio.` };
  }
  if (rec.silent.microphone) {
    return { severe: !rec.meetingAudio, action: 'change', text: `El micrófono no capta sonido (${microphone}). Si hay alguien hablando, revise que no esté silenciado o cambie de micrófono; la grabación no se corta.` };
  }
  if (rec.silent.meeting) {
    return { severe: false, action: null, text: 'El audio de la reunión llega en silencio. Si los demás están hablando, revise que haya compartido la pestaña correcta y con audio. El micrófono sí se está grabando.' };
  }
  return null;
}

export function CaptureWarning({ rec, session }: { rec: MeetingRecorderSnapshot; session: MeetingRecorderSession }) {
  const warning = captureWarning(rec);
  if (!warning) return null;
  return (
    <Alert color={warning.severe ? 'red' : 'yellow'} radius='md' py={6} px='sm' icon={<IconAlertTriangle size={16} />} role='alert' data-testid='meeting-recorder-warning'>
      <Text size='xs' mb={warning.action ? 4 : 0}>
        {warning.text}
      </Text>
      <Group gap={6}>
        {warning.action === 'retry' && (
          <Button size='compact-sm' variant='default' onClick={() => session.retry()}>
            Reintentar ahora
          </Button>
        )}
        {warning.action && <MicrophoneMenu session={session} label={rec.microphoneLabel} />}
      </Group>
    </Alert>
  );
}

export function DiscardRecordingModal({ title, onClose, onConfirm }: { title: string; onClose: () => void; onConfirm: () => void }) {
  return (
    <Modal opened onClose={onClose} title='Descartar grabación' centered zIndex={600} closeButtonProps={{ 'aria-label': 'Cerrar' }} data-testid='meeting-discard-modal'>
      <Stack gap='sm'>
        <Text size='sm'>
          ¿Confirma que desea descartar <b>{title || 'esta grabación'}</b>? El audio se borra y no se podrá recuperar ni transcribir.
        </Text>
        <Group justify='flex-end' gap='xs'>
          <Button variant='default' onClick={onClose} data-autofocus>
            Seguir grabando
          </Button>
          <Button color='red' onClick={onConfirm} data-testid='meeting-discard-confirm'>
            Descartar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
