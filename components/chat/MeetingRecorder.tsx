'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Checkbox, Group, Modal, Progress, ScrollArea, Stack, Text, TextInput } from '@mantine/core';
import {
  IconAlertCircle,
  IconMicrophone,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerStop,
  IconRecordMail,
  IconX,
} from '@tabler/icons-react';
import { formatElapsed, formatTimestamp, type MeetingRecordingDto } from '../../lib/meeting-recorder/rules';
import { LiveRecordings, MeetingListModal, MeetingRecordingsBar } from './MeetingRecordingsBar';
import { readPending, useMeetingRecorder, type PendingRecording } from './useMeetingRecorder';

/**
 * «Grabar reunión» (2026-12-03, approved by Nicolás Rivera, SynerLink prod conv 1 msg 45989).
 * Shown above the composer in direct agent threads and project threads (ChatThread). The audio is
 * transcribed by a self-hosted Whisper worker and the transcript is handed to the thread's agent,
 * which writes the summary, decisions and commitments in the thread.
 */

type Platform = 'mobile' | 'mac' | 'windows' | 'other';

function detectPlatform(): Platform {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return 'mobile';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'mac';
  if (/Windows/i.test(ua)) return 'windows';
  return 'other';
}

function PlatformHelp({ platform }: { platform: Platform }) {
  if (platform === 'mobile') {
    return (
      <Text size='xs' className='chat-text-muted'>
        En el celular solo se graba el micrófono. Deje el celular cerca de quien habla o en altavoz.
      </Text>
    );
  }
  return (
    <Stack gap={2}>
      <Text size='xs' className='chat-text-muted'>
        Para incluir lo que dicen los demás participantes:
      </Text>
      <Text size='xs' className='chat-text-muted'>
        • Teams en el navegador (Windows o Mac): elija la pestaña de Teams y active la opción de compartir el audio de la pestaña.
      </Text>
      <Text size='xs' className='chat-text-muted'>
        • Teams de escritorio en Windows: elija Pantalla completa y active la opción de compartir el audio del sistema.
      </Text>
      {platform === 'mac' && (
        <Text size='xs' className='chat-text-muted'>
          • Teams de escritorio en Mac: el navegador no puede tomar el audio del sistema. Abra la reunión en Teams web o se grabará solo el micrófono.
        </Text>
      )}
    </Stack>
  );
}

function LevelMeter({ level }: { level: number }) {
  return (
    <Box aria-label='Nivel del micrófono' role='meter' aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)} w={90}>
      <Progress value={Math.round(level * 100)} size='sm' color={level > 0.85 ? 'orange' : 'teal'} transitionDuration={80} />
    </Box>
  );
}

function TranscriptModal({ id, onClose }: { id: number; onClose: () => void }) {
  const [detail, setDetail] = useState<MeetingRecordingDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/meeting-recordings/${id}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error ?? 'No se pudo cargar la transcripción.');
        if (alive) setDetail(data.recording as MeetingRecordingDto);
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [id]);
  return (
    <Modal opened onClose={onClose} title={detail ? `Transcripción: ${detail.title}` : 'Transcripción'} size='lg' data-testid='meeting-transcript-modal'>
      {error && <Alert color='red'>{error}</Alert>}
      {!detail && !error && <Text size='sm'>Cargando…</Text>}
      {detail?.transcript && (
        <ScrollArea.Autosize mah='60vh'>
          <Stack gap={4}>
            {detail.transcript.segments.length > 0 ? (
              detail.transcript.segments.map((s, i) => (
                <Text key={i} size='sm'>
                  <Text span c='dimmed' size='xs' ff='monospace'>
                    [{formatTimestamp(s.start)}]
                  </Text>{' '}
                  {s.text}
                </Text>
              ))
            ) : (
              <Text size='sm' style={{ whiteSpace: 'pre-wrap' }}>
                {detail.transcript.text}
              </Text>
            )}
          </Stack>
        </ScrollArea.Autosize>
      )}
      {detail && !detail.transcript && <Text size='sm'>La transcripción todavía no está lista ({detail.statusLabel.toLowerCase()}).</Text>}
    </Modal>
  );
}

export default function MeetingRecorder({ conversationId }: { conversationId: number }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [includeMeetingAudio, setIncludeMeetingAudio] = useState(false);
  const [informed, setInformed] = useState(false);
  const [recordings, setRecordings] = useState<MeetingRecordingDto[]>([]);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingRecording | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const platform = useMemo(detectPlatform, []);
  const canShareAudio = platform !== 'mobile' && typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/meeting-recordings?conversationId=${conversationId}`);
      const data = await r.json().catch(() => ({}));
      if (r.status === 503) {
        setUnavailable(data.error ?? 'La grabación de reuniones no está disponible.');
        return;
      }
      if (!r.ok) return;
      setRecordings((data.recordings ?? []) as MeetingRecordingDto[]);
    } catch {
      /* the next poll retries */
    }
  }, [conversationId]);

  const rec = useMeetingRecorder(conversationId, load);
  const active = rec.state !== 'idle';

  // Once recording starts the setup panel is closed: after Detener the thread shows the status list again.
  useEffect(() => {
    if (active) setOpen(false);
  }, [active]);

  useEffect(() => {
    void load();
    setPending(readPending(conversationId));
  }, [conversationId, load]);

  // Poll while something is being recorded elsewhere, in the queue or being transcribed.
  const busy = recordings.some((r) => r.status === 'recording' || r.status === 'pending' || r.status === 'transcribing' || (r.status === 'ready' && r.mine && !r.summaryPosted));
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [busy, load]);

  // A pending recording that the server already closed is not offered again.
  const interrupted = pending && rec.state === 'idle' && recordings.some((r) => r.id === pending.id && r.status === 'recording') ? pending : null;

  /** One action on a meeting; the list is read again either way (another device may have changed it). */
  const act = async (id: number, request: () => Promise<Response[]>, fallback: string): Promise<boolean> => {
    setBusyId(id);
    setListError(null);
    try {
      for (const r of await request()) {
        // 404: it was already deleted; the reload takes it out of the list.
        if (r.ok || r.status === 404) continue;
        const data = await r.json().catch(() => ({}));
        throw new Error(data.error ?? fallback);
      }
      return true;
    } catch (e) {
      setListError(e instanceof TypeError ? 'Sin conexión con SynerLink. Intente de nuevo.' : (e as Error).message);
      return false;
    } finally {
      await load();
      setBusyId(null);
    }
  };
  const sendToAgent = (id: number) =>
    act(id, async () => [await fetch(`/api/meeting-recordings/${id}/summary`, { method: 'POST' })], 'No se pudo enviar al asistente.');
  const setDismissed = (ids: number[], dismissed: boolean) =>
    act(
      ids[0],
      () => Promise.all(ids.map((id) => fetch(`/api/meeting-recordings/${id}/dismissal`, { method: dismissed ? 'PUT' : 'DELETE' }))),
      dismissed ? 'No se pudo quitar del chat.' : 'No se pudo mostrar en el chat.'
    );
  const deleteMeeting = (id: number) => act(id, async () => [await fetch(`/api/meeting-recordings/${id}`, { method: 'DELETE' })], 'No se pudo borrar la reunión.');

  if (unavailable) return null;

  // Recordings live in another tab, device or person. This tab's own one has the red banner below.
  const live = recordings.filter((r) => r.status === 'recording' && r.id !== rec.recordingId);
  const notLive = recordings.filter((r) => r.status !== 'recording');

  return (
    <Box className='meeting-recorder' data-testid='meeting-recorder' mb={6}>
      <LiveRecordings recordings={live} />
      {active && (
        <Alert color='red' variant='filled' radius='md' py={6} mb={6} icon={<IconRecordMail size={16} />} data-testid='meeting-recording-banner' role='status'>
          <Group justify='space-between' gap='xs' wrap='wrap'>
            <Text size='sm' fw={700}>
              Esta reunión se está grabando
            </Text>
            <Text size='xs'>Recuerde informar a los participantes (Ley 1581 de 2012).</Text>
          </Group>
        </Alert>
      )}

      {active ? (
        <Group gap='xs' wrap='wrap' justify='space-between' data-testid='meeting-recorder-controls'>
          <Group gap='xs'>
            <Text size='sm' fw={600} ff='monospace' data-testid='meeting-recorder-timer'>
              {formatElapsed(rec.elapsedMs)}
            </Text>
            <LevelMeter level={rec.level} />
            <Text size='xs' className='chat-text-muted' data-testid='meeting-recorder-uploaded'>
              {rec.uploaded} copias enviadas{rec.queued > 0 ? ` · ${rec.queued} en espera` : ''}
              {rec.meetingAudio ? ' · con audio de la reunión' : ' · solo micrófono'}
            </Text>
          </Group>
          <Group gap={6}>
            {rec.state === 'paused' ? (
              <Button size='compact-sm' variant='light' leftSection={<IconPlayerPlay size={14} />} onClick={rec.resumePaused}>
                Reanudar
              </Button>
            ) : (
              <Button size='compact-sm' variant='light' leftSection={<IconPlayerPause size={14} />} onClick={rec.pause} disabled={rec.state !== 'recording'}>
                Pausar
              </Button>
            )}
            <Button
              size='compact-sm'
              color='red'
              leftSection={<IconPlayerStop size={14} />}
              onClick={() => void rec.stop('user')}
              loading={rec.state === 'stopping' || rec.state === 'starting'}
              data-testid='meeting-recorder-stop'
            >
              Detener
            </Button>
            <Button size='compact-sm' variant='subtle' color='gray' onClick={() => void rec.cancel()} disabled={rec.state === 'stopping'}>
              Descartar
            </Button>
          </Group>
        </Group>
      ) : open ? (
        <Stack gap={6} className='meeting-recorder__panel' data-testid='meeting-recorder-panel'>
          <Group justify='space-between'>
            <Text size='sm' fw={700}>
              Grabar reunión
            </Text>
            <Button size='compact-xs' variant='subtle' color='gray' onClick={() => setOpen(false)} aria-label='Cerrar'>
              <IconX size={14} />
            </Button>
          </Group>
          <TextInput size='xs' placeholder='Nombre de la reunión (opcional)' value={title} onChange={(e) => setTitle(e.currentTarget.value)} maxLength={200} />
          {canShareAudio && (
            <Checkbox
              size='xs'
              checked={includeMeetingAudio}
              onChange={(e) => setIncludeMeetingAudio(e.currentTarget.checked)}
              label='Incluir el audio de la reunión (pestaña o pantalla compartida con audio)'
            />
          )}
          <PlatformHelp platform={platform} />
          <Checkbox
            size='xs'
            checked={informed}
            onChange={(e) => setInformed(e.currentTarget.checked)}
            label='Informé a los participantes que la reunión se graba y se transcribe (Ley 1581 de 2012, tratamiento de datos personales).'
            data-testid='meeting-recorder-informed'
          />
          <Text size='xs' className='chat-text-muted'>
            El audio se guarda en los servidores de la compañía y se transcribe con Whisper sin salir de ellos. Al terminar, la transcripción se le
            entrega al asistente de esta conversación para el resumen, las decisiones y los compromisos. Mantenga esta conversación abierta mientras graba.
          </Text>
          <Group justify='flex-end'>
            <Button
              size='compact-sm'
              color='red'
              leftSection={<IconMicrophone size={14} />}
              disabled={!informed}
              onClick={() => void rec.start({ title, includeMeetingAudio: canShareAudio && includeMeetingAudio })}
              data-testid='meeting-recorder-start'
            >
              Iniciar grabación
            </Button>
          </Group>
        </Stack>
      ) : (
        <div className='meeting-row'>
          <MeetingRecordingsBar
            recordings={notLive}
            busy={busyId !== null}
            onOpenList={() => setListOpen(true)}
            onView={setViewing}
            onDismiss={(ids) => setDismissed(ids, true)}
          />
          <Button
            className='meeting-row__record'
            size='compact-sm'
            variant='light'
            color='red'
            leftSection={<IconRecordMail size={14} />}
            onClick={() => setOpen(true)}
            aria-label='Grabar reunión'
            data-testid='meeting-recorder-open'
          >
            Grabar<span className='meeting-row__record-extra'>&nbsp;reunión</span>
          </Button>
        </div>
      )}

      {interrupted && !active && (
        <Alert color='yellow' radius='md' py={6} mt={6} icon={<IconAlertCircle size={16} />} data-testid='meeting-recorder-interrupted'>
          <Text size='xs' mb={4}>
            La grabación {interrupted.title} se interrumpió. Lo que alcanzó a enviarse está guardado.
          </Text>
          <Group gap={6}>
            <Button size='compact-xs' onClick={() => void rec.resume(interrupted, false)}>
              Continuar grabando
            </Button>
            <Button
              size='compact-xs'
              variant='light'
              onClick={async () => {
                await rec.finishPending(interrupted);
                setPending(null);
              }}
            >
              Terminar y transcribir
            </Button>
          </Group>
        </Alert>
      )}

      {(rec.error || rec.notice || listError) && (
        <Alert
          color={rec.error || listError ? 'red' : 'yellow'}
          radius='md'
          py={6}
          mt={6}
          withCloseButton={Boolean(rec.error || listError)}
          onClose={() => {
            rec.clearError();
            setListError(null);
          }}
          data-testid='meeting-recorder-message'
        >
          <Text size='xs'>{rec.error ?? listError ?? rec.notice}</Text>
        </Alert>
      )}

      {listOpen && viewing === null && (
        <MeetingListModal
          recordings={recordings}
          busyId={busyId}
          error={listError}
          onClose={() => {
            setListOpen(false);
            setListError(null);
          }}
          onView={setViewing}
          onSend={(id) => void sendToAgent(id)}
          onDismiss={(id, dismissed) => void setDismissed([id], dismissed)}
          onDelete={deleteMeeting}
        />
      )}
      {viewing !== null && <TranscriptModal id={viewing} onClose={() => setViewing(null)} />}
    </Box>
  );
}
