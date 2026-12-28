'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Checkbox, Group, Modal, ScrollArea, Stack, Text, TextInput } from '@mantine/core';
import {
  IconAlertCircle,
  IconMicrophone,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerStop,
  IconRecordMail,
  IconX,
} from '@tabler/icons-react';
import { formatTimestamp, type MeetingRecordingDto } from '../../lib/meeting-recorder/rules';
import { LiveRecordings, MeetingListModal, MeetingRecordingsBar } from './MeetingRecordingsBar';
import { isPendingAlive, readPending, type PendingRecording } from '../../lib/meeting-recorder/recorder-session';
import { CaptureWarning, DiscardRecordingModal, RecorderMeter } from './MeetingRecorderParts';
import { useMeetingRecorder } from './useMeetingRecorder';
import { brandText } from '../../lib/brand/config';

/**
 * «Grabar reunión» (2026-12-03, approved by Nicolás Rivera, SynerLink prod conv 1 msg 45989).
 * Shown above the composer in direct agent threads and project threads (ChatThread). The audio is
 * transcribed by a self-hosted Whisper worker and the transcript is handed to the thread's agent,
 * which writes the summary, decisions and commitments in the thread.
 *
 * The recording itself is app-level (2026-12-23, useMeetingRecorder): unmounting this panel (another
 * conversation, another section) never pauses or stops it; <MeetingRecorderBar> takes over the controls.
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

export default function MeetingRecorder({
  conversationId,
  returnHref,
  onScreen = true,
}: {
  conversationId: number;
  /** Link of the floating bar back to this conversation (default: the current address). */
  returnHref?: string;
  /** False while the chat window that contains it is closed but still mounted. */
  onScreen?: boolean;
}) {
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
  const [recorderError, setRecorderError] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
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

  const rec = useMeetingRecorder();
  const { session } = rec;
  const here = rec.conversationId === conversationId;
  const active = here && rec.status !== 'idle';
  // While this panel is really visible it has the controls and the floating bar steps aside.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!box || !session || !onScreen) return;
    let detach: (() => void) | null = null;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries[entries.length - 1].isIntersecting;
      if (visible && !detach) detach = session.attachInline(conversationId);
      else if (!visible && detach) {
        detach();
        detach = null;
      }
    });
    observer.observe(box);
    return () => {
      observer.disconnect();
      detach?.();
    };
  }, [box, session, conversationId, onScreen]);
  const linkBack = () => returnHref ?? window.location.pathname + window.location.search;

  // Once recording starts the setup panel is closed: after Detener the thread shows the status list again.
  useEffect(() => {
    if (active) setOpen(false);
  }, [active]);

  useEffect(() => {
    void load();
    setPending(readPending(window.localStorage, conversationId));
  }, [conversationId, load, rec.revision]);

  // Poll while something is being recorded elsewhere, in the queue or being transcribed.
  const busy = recordings.some((r) => r.status === 'recording' || r.status === 'pending' || r.status === 'transcribing' || (r.status === 'ready' && r.mine && !r.summaryPosted));
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [busy, load]);

  // A pending recording that the server already closed is not offered again.
  // Neither is one that another tab is recording right now.
  const interrupted = pending && !active && !isPendingAlive(pending, clock) && recordings.some((r) => r.id === pending.id && r.status === 'recording') ? pending : null;
  const watchOtherTab = Boolean(pending) && !active;
  useEffect(() => {
    if (!watchOtherTab) return;
    const t = setInterval(() => {
      setClock(Date.now());
      setPending(readPending(window.localStorage, conversationId));
    }, 5_000);
    return () => clearInterval(t);
  }, [watchOtherTab, conversationId]);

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
      setListError(e instanceof TypeError ? brandText('Sin conexión con SynerLink. Intente de nuevo.') : (e as Error).message);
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
  const error = (here ? rec.error : null) ?? recorderError ?? listError;
  const message = error ?? (here ? rec.offline ?? rec.notice : null);

  return (
    <Box ref={setBox} className='meeting-recorder' data-testid='meeting-recorder' mb={6}>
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
            <RecorderMeter />
            <Text size='xs' className='chat-text-muted' data-testid='meeting-recorder-uploaded'>
              {rec.uploaded} copias enviadas{rec.queued > 0 ? ` · ${rec.queued} en espera` : ''}
              {rec.meetingAudio ? ' · con audio de la reunión' : ' · solo micrófono'}
              {rec.microphoneLabel ? ` · ${rec.microphoneLabel}` : ''}
            </Text>
          </Group>
          <Group gap={6}>
            {rec.status === 'paused' ? (
              <Button size='compact-sm' variant='light' leftSection={<IconPlayerPlay size={14} />} onClick={() => session?.resume()}>
                Reanudar
              </Button>
            ) : (
              <Button
                size='compact-sm'
                variant='light'
                leftSection={<IconPlayerPause size={14} />}
                onClick={() => session?.pause()}
                disabled={rec.status !== 'recording' && rec.status !== 'interrupted'}
              >
                Pausar
              </Button>
            )}
            <Button
              size='compact-sm'
              color='red'
              leftSection={<IconPlayerStop size={14} />}
              onClick={() => void session?.stop()}
              loading={rec.status === 'stopping' || rec.status === 'starting'}
              data-testid='meeting-recorder-stop'
            >
              Detener
            </Button>
            <Button size='compact-sm' variant='subtle' color='gray' onClick={() => setDiscarding(true)} data-testid='meeting-recorder-discard'>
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
            entrega al asistente de esta conversación para el resumen, las decisiones y los compromisos. Puede cambiar de conversación o de sección: la grabación continúa hasta que usted la detenga o la descarte.
          </Text>
          <Group justify='flex-end'>
            <Button
              size='compact-sm'
              color='red'
              leftSection={<IconMicrophone size={14} />}
              disabled={!informed}
              onClick={async () => {
                setRecorderError(
                  (await session?.start({ conversationId, title, includeMeetingAudio: canShareAudio && includeMeetingAudio, returnHref: linkBack() })) ?? null
                );
              }}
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
            <Button size='compact-xs' onClick={async () => setRecorderError((await session?.resumePending(interrupted, linkBack())) ?? null)}>
              Continuar grabando
            </Button>
            <Button
              size='compact-xs'
              variant='light'
              onClick={async () => {
                setRecorderError((await session?.finishPending(interrupted)) ?? null);
                setPending(null);
              }}
            >
              Terminar y transcribir
            </Button>
          </Group>
        </Alert>
      )}

      {active && session && (
        <Box mt={6} hidden={rec.status !== 'recording' && rec.status !== 'interrupted'}>
          <CaptureWarning rec={rec} session={session} />
        </Box>
      )}

      {message && (
        <Alert
          color={error ? 'red' : 'yellow'}
          radius='md'
          py={6}
          mt={6}
          withCloseButton={Boolean(error) || !rec.offline}
          closeButtonLabel='Cerrar aviso'
          onClose={() => {
            if (here) session?.dismissMessages();
            setListError(null);
            setRecorderError(null);
          }}
          data-testid='meeting-recorder-message'
        >
          <Text size='xs'>{message}</Text>
        </Alert>
      )}

      {discarding && active && (
        <DiscardRecordingModal
          title={rec.title}
          onClose={() => setDiscarding(false)}
          onConfirm={() => {
            setDiscarding(false);
            void session?.discard();
          }}
        />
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
