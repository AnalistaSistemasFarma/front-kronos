'use client';

import { createContext, Fragment, memo, startTransition, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSession } from 'next-auth/react';
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Center,
  Group,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconInfoCircle,
  IconLock,
  IconMessage2,
  IconUpload,
} from '@tabler/icons-react';
import AgentAvatar from './AgentAvatar';
import { hasVoice } from '../../lib/chat/voice-agents';
import { registerConversationAgent } from '../../lib/chat/agent-speaking';
import { markAgentGrateful, prefetchGratefulAvatar } from '../../lib/chat/agent-grateful';
import { isGratitudeMessage } from '../../lib/chat/gratitude';
import { gratitudeBurst } from '../../lib/chat/gratitude-burst';
import { clearLiveAgentStatus, publishLiveAgentStatus } from '../../lib/chat/live-agent-status';
import AgentWorkingPanel, { type WorkingEntry } from './AgentWorkingPanel';
import AgentMetricsBar from './AgentMetricsBar';
import ChatComposer, { type ChatComposerHandle } from './ChatComposer';
import { EsqueletoHilo } from './ChatSkeletons';
import ChatMarkdown from './ChatMarkdown';
import { splitPageContext, withPageContext } from '../../lib/chat/page-context';
import { ChatUiActionsProvider, type ChatUiActions } from './openui/ChatUiActions';
import ChatVoiceNotePlayer from './ChatVoiceNotePlayer';
import { useAccionesCorreo } from '../correo/useAccionesCorreo';
import { useChatConversation, type ChatTarget } from './useChatConversation';
import { useAltoVisible, usuarioInteractuando } from './useAltoVisible';
import { nextFollowing } from '../../lib/chat/bottom-follow';
import {
  agentAvatarSrc,
  describeAgentStatus,
  formatChatTime,
  SIN_RESPUESTA_MS,
  subagentesEnCurso,
  type ChatAgentDto,
  type ChatAgentStatusDto,
  type ChatMessageDto,
  type ChatParticipantDto,
} from '../../lib/chat/client';
import { esImagenAdjunta, formatBytes } from '../../lib/chat/attachments';
import { isVoiceNoteMessage } from '../../lib/chat/voice-note';
import { ChatImageThumb } from './ChatImageViewer';
import IconoAdjunto from './IconoAdjunto';
import ChatFileCard from './ChatFileCard';
import type { AdjuntoVisor } from './ChatAttachmentViewer';
import { NoticeBody, ReportNoticesProvider, SentReports, useLastTalkMessage } from './talks/ReportNotices';

const NO_MESSAGES: ChatMessageDto[] = [];

// The viewer (pdf.js, tables, player) and the secondary modals load only when used.
const ChatAttachmentViewer = dynamic(() => import('./ChatAttachmentViewer'), { ssr: false });
// «Grabar reunión» (2026-12-03): loaded only where it is shown (agent and project threads).
const MeetingRecorder = dynamic(() => import('./MeetingRecorder'), { ssr: false });
const TalkCards = dynamic(() => import('./talks/TalkCards'), { ssr: false });
const TarjetaAccionCorreo = dynamic(() => import('../correo/TarjetaAccionCorreo'), { ssr: false });
const ReenviarModal = dynamic(
  () => import('./CompartirAdjunto').then((m) => m.ReenviarModal),
  { ssr: false }
);

/**
 * Abre el VISOR de un adjunto (2026-10-22). Lo provee el hilo, que conoce todas
 * las imágenes de la conversación para navegar entre ellas; las burbujas
 * (en `memo`) lo leen del contexto sin re-renderizarse.
 */
const AbrirAdjuntoContext = createContext<((adjunto: ChatAttachmentDto) => void) | null>(null);
import {
  efectoZumbido,
  marcarZumbidoMostrado,
  prepararAudioZumbido,
  registrarHiloVisible,
  sacudirHilo,
  zumbidoFresco,
} from '../../lib/chat/nudge-fx';
import { registrarHiloAbierto, soltarHiloAbierto } from '../../lib/chat/message-sound';
import type { ChatAttachmentDto, ChatReplyToDto } from '../../lib/chat/client';
import { BotonReaccionar, BotonReenviar, FilaReacciones, HojaMensaje, esReenviable } from './ChatReactions';
import { avisoMensajeReenviado } from '../../lib/chat/reenviar-mensaje-rules';
import type { MediaParaEnviar } from './useChatConversation';
import StickerAnimado from './StickerAnimado';
import CopiarBoton from './CopiarBoton';
import { DeleteMessageModal, DeletedMessageContent, InlineMessageEditor, MessageMenu } from './ChatMessageActions';
import { messageActions, noticeLabel } from '../../lib/chat/message-edit-rules';
import { AGENT_INITIATED_BADGE } from '../../lib/chat/agent-initiated-rules';
import { groupPositions, type GroupPosition } from '../../lib/chat/message-grouping';
import { brandName } from '../../lib/brand/config';
import { isAgentAppPath } from '../../lib/agent-app/paths';

/**
 * GIF o STICKER de un mensaje (2026-10-20). La imagen sale SIEMPRE de la
 * propia aplicación (sticker en /chat/stickers, de empresa en
 * /api/chat/stickers, GIF por el proxy firmado): el navegador nunca le pide
 * nada a GIPHY. El texto descriptivo del mensaje queda como `alt`.
 */
function MediaDelMensaje({ message }: { message: ChatMessageDto }) {
  const media = message.media;
  if (!media) return null;
  if (media.kind === 'sticker') {
    // Animado (2026-10-20): en bucle mientras se ve, quieto fuera de pantalla
    // y con prefers-reduced-motion (StickerAnimado).
    if (media.animated && media.poster) {
      return (
        <StickerAnimado
          src={media.src}
          poster={media.poster}
          alt={`Sticker: ${media.title}`}
          title={media.title}
          size={128}
          className='chat-sticker'
        />
      );
    }
    return (
      // eslint-disable-next-line @next/next/no-img-element -- imagen local o del propio servidor
      <img
        src={media.src}
        alt={`Sticker: ${media.title}`}
        title={media.title}
        className='chat-sticker'
        width={128}
        height={128}
        loading='lazy'
        draggable={false}
      />
    );
  }
  const ancho = media.width && media.height ? Math.min(240, media.width) : 240;
  const alto = media.width && media.height ? Math.round((ancho * media.height) / media.width) : undefined;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- pasa por el proxy firmado de SynerLink
    <img
      src={media.src}
      alt={`GIF: ${media.title}`}
      title={media.title}
      className='chat-gif'
      width={ancho}
      height={alto}
      loading='lazy'
      draggable={false}
    />
  );
}

/**
 * El hilo de conversación: burbujas con Markdown real, indicador de qué está
 * haciendo el agente y la caja de escritura.
 *
 * VISUAL — de dónde sale y qué NO se copió
 * ----------------------------------------
 * La forma (ScrollArea con viewportRef, autoscroll al final, burbujas
 * `rounded-2xl` alineadas por autor) viene del historial de interacciones de
 * app/(hub)/process/request-general/view-request/page.tsx. Lo que NO se copió
 * son sus colores: allí están en duro (`bg-blue-400`, `bg-gray-100`,
 * `text-gray-800`) y no respetan el modo oscuro — una burbuja gris claro con
 * texto gris oscuro sobre fondo oscuro queda ilegible. Aquí todo sale de los
 * tokens --app-* de app/globals.css.
 */

/**
 * Adjuntos de un mensaje, como fichas que ABREN EL VISOR (2026-10-22).
 *
 * Pedido de Nicolás Rivera: «evitemos la descarga de archivos y tengamos
 * previsualizadores»; y luego: «ya después de abierto, si decidimos si lo
 * descargamos o no». Tocar la ficha (o la miniatura de una imagen) abre
 * SIEMPRE el visor; Descargar quedó DENTRO del visor, no en la burbuja.
 *
 * 2026-12-26: that now holds for images only; every other file is a card with
 * its own view and download buttons (ChatFileCard).
 *
 * La URL sigue siendo /api/chat/attachments/<id> (nunca OneDrive), que
 * revalida el permiso en cada lectura. Mientras el mensaje está en vuelo el id
 * todavía no existe, así que la ficha se muestra sin acción.
 */
function MessageAttachments({ message }: { message: ChatMessageDto }) {
  const abrirEnElHilo = useContext(AbrirAdjuntoContext);
  // Respaldo por si la burbuja se pinta fuera de un hilo: visor con solo este adjunto.
  const [suelto, setSuelto] = useState<AdjuntoVisor | null>(null);
  if (message.attachments.length === 0) return null;
  const abrir = (adjunto: ChatAttachmentDto) => (abrirEnElHilo ? abrirEnElHilo(adjunto) : setSuelto(adjunto));

  return (
    <Stack gap={6} mt={6}>
      {message.attachments.map((attachment) => {
        // Images keep their inline thumbnail; everything else is a card (2026-12-26).
        // An image still on its way has no URL to show, so it is a card too.
        if (!attachment.downloadUrl || !esImagenAdjunta(attachment)) {
          return (
            <ChatFileCard key={attachment.id} file={attachment} failed={message.failed} onOpen={() => abrir(attachment)} />
          );
        }

        const ficha = (
          <button
            type='button'
            onClick={() => abrir(attachment)}
            className='chat-attachment chat-attachment--link'
            title={`Ver ${attachment.fileName}`}
            data-testid='chat-adjunto'
          >
            <IconoAdjunto fileName={attachment.fileName} contentType={attachment.contentType} />
            <Text size='xs' lineClamp={1} className='chat-attachment__name'>
              {attachment.fileName}
            </Text>
            {attachment.sizeBytes !== null && (
              <Text size='xs' className='chat-attachment__size'>
                {formatBytes(attachment.sizeBytes)}
              </Text>
            )}
          </button>
        );

        return (
          <Stack key={attachment.id} gap={4}>
            <ChatImageThumb imagen={attachment} onAbrir={() => abrir(attachment)} />
            {ficha}
          </Stack>
        );
      })}
      {suelto && <ChatAttachmentViewer adjuntos={[suelto]} indice={0} onIndice={() => undefined} onClose={() => setSuelto(null)} />}
    </Stack>
  );
}

/**
 * Envuelto en `memo`: en un hilo activo, `poll()` reprograma cada 1-30 s y
 * actualiza `status` aunque no haya mensajes nuevos. Sin esto, cada burbuja
 * de la conversación entera se re-renderizaba en cada vuelta del sondeo
 * (perceptible como lentitud en celulares con hilos largos), aun cuando el
 * `message` de cada una seguía siendo el mismo objeto.
 */
/** Short haptic tick; outside the component so the React Compiler can optimize MessageBubble. */
function vibrateBriefly(): void {
  try {
    navigator.vibrate?.(10);
  } catch {
    /* no vibration support: nothing to do */
  }
}

/** Messages drawn first when a thread opens (about one screen); the rest follow right after. */
const INITIAL_DRAWN_MESSAGES = 10;

const OLDER_FAILED_TEXT = 'No se pudo cargar. Toque para reintentar.';

const MessageBubble = memo(function MessageBubble({
  message,
  agent,
  currentUserId,
  porAutor = false,
  nueva = false,
  onCitar,
  onIrAlCitado,
  onReaccionar,
  onAbrirHoja,
  onReenviar,
  editing = false,
  onEditMessage,
  onDeleteMessage,
  onSaveEdit,
  onCancelEdit,
  groupPosition = 'single',
}: {
  /** Place inside a run of consecutive messages of the same author (lib/chat/message-grouping.ts). */
  groupPosition?: GroupPosition;
  message: ChatMessageDto;
  /** El agente del hilo directo. En un grupo no hay "uno". */
  agent?: ChatAgentDto;
  /** Quién soy: en un grupo es lo que distingue mis mensajes de los ajenos. */
  currentUserId?: string;
  /**
   * "Lo mío" se decide por el AUTOR y no por el `role`. Verdadero en todo lo
   * que no sea el hilo directo con un agente (grupos, y lo que venga).
   */
  porAutor?: boolean;
  /** Llegó DESPUÉS de abrir el hilo: solo esas se animan (ver ChatThread). */
  nueva?: boolean;
  /** Citar ESTE mensaje. Sin esto, los gestos quedan inertes. */
  onCitar?: (message: ChatMessageDto) => void;
  /** Saltar al mensaje que este cita. */
  onIrAlCitado?: (idMessage: number) => void;
  /** Poner o quitar MI reacción (2026-10-20). Sin esto no hay reacciones. */
  onReaccionar?: (message: ChatMessageDto, emoji: string) => void;
  /** Toque largo en el celular: abre la hoja de acciones del mensaje. */
  onAbrirHoja?: (message: ChatMessageDto) => void;
  /** Reenviar ESTE mensaje a otra conversación (2026-11-17). */
  onReenviar?: (message: ChatMessageDto) => void;
  /** This bubble is being edited inline (2026-12-03). */
  editing?: boolean;
  /** Start editing / ask to delete MY message (2026-12-03). Without them, no ⋯ menu. */
  onEditMessage?: (message: ChatMessageDto) => void;
  onDeleteMessage?: (message: ChatMessageDto) => void;
  /** Save the inline edit: resolves to an error text, or null when saved. */
  onSaveEdit?: (message: ChatMessageDto, text: string) => Promise<string | null>;
  onCancelEdit?: () => void;
}) {
  const isSystem = message.role === 'system';

  /*
   * CÓMO SE CITA, según el aparato.
   *
   * Es lo que hacen los grandes, y por buenas razones:
   *   - En el CELULAR, deslizar el mensaje a la derecha (WhatsApp, Telegram,
   *     Signal). No hay clic derecho y una presión larga pelea con la
   *     selección de texto del sistema.
   *   - En ESCRITORIO, clic derecho (Telegram) — en Slack es una barra al
   *     pasar el mouse, pero eso pide rediseñar la burbuja; el menú del clic
   *     derecho da lo mismo sin tocar el diseño.
   *
   * El umbral son 55 px para que un desplazamiento vertical de la
   * conversación no dispare la cita por accidente, y solo cuenta si el gesto
   * fue MÁS horizontal que vertical.
   */
  const gesto = useRef<{ x: number; y: number } | null>(null);
  const [arrastre, setArrastre] = useState(0);
  const UMBRAL = 55;

  // A deleted message or one being edited takes no gestures (quote, react, long press).
  const inert = Boolean(message.deleted) || editing;
  const puedeCitar = Boolean(onCitar) && !message.pending && !message.failed && message.id > 0 && !inert;
  const real = !message.pending && !message.failed && message.id > 0 && !inert;
  const puedeReaccionar = Boolean(onReaccionar) && real;

  /*
   * TOQUE LARGO (2026-10-20): 450 ms quieto sobre el mensaje abre la hoja de
   * acciones (reaccionar, responder, copiar). Moverse más de 10 px lo cancela:
   * es el desplazamiento de la conversación o el deslizar para citar.
   * Android dispara además `contextmenu` con la presión larga; ese evento se
   * reconoce por el toque reciente y no cita (la hoja ya ofrece Responder).
   */
  const largo = useRef<number | null>(null);
  const ultimoToque = useRef(0);
  /** The current touch already opened the sheet: its release must not press what is now under the finger. */
  const openedSheet = useRef(false);
  const cancelarLargo = () => {
    if (largo.current !== null) {
      window.clearTimeout(largo.current);
      largo.current = null;
    }
  };
  useEffect(() => cancelarLargo, []);

  const alTocar = (event: React.TouchEvent) => {
    ultimoToque.current = Date.now();
    openedSheet.current = false;
    if (!puedeCitar && !(onAbrirHoja && real)) return;
    const toque = event.touches[0];
    gesto.current = { x: toque.clientX, y: toque.clientY };
    cancelarLargo();
    if (onAbrirHoja && real) {
      largo.current = window.setTimeout(() => {
        largo.current = null;
        gesto.current = null;
        setArrastre(0);
        vibrateBriefly();
        openedSheet.current = true;
        onAbrirHoja(message);
      }, 450);
    }
  };

  const alMover = (event: React.TouchEvent) => {
    if (!gesto.current) return;
    const toque = event.touches[0];
    const dx = toque.clientX - gesto.current.x;
    const dy = toque.clientY - gesto.current.y;
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) cancelarLargo();
    if (!puedeCitar) return;
    // Solo a la derecha, y solo si el gesto es horizontal: si no, es la
    // conversación desplazándose y hay que dejarla en paz.
    if (dx <= 0 || Math.abs(dy) > Math.abs(dx)) {
      setArrastre(0);
      return;
    }
    setArrastre(Math.min(dx, UMBRAL + 15));
  };

  const alSoltar = (event: React.TouchEvent) => {
    cancelarLargo();
    // Without this the browser turns the release into a click on the sheet (it forwarded the message by itself).
    if (openedSheet.current && event.cancelable) event.preventDefault();
    openedSheet.current = false;
    if (arrastre >= UMBRAL && puedeCitar) onCitar?.(message);
    gesto.current = null;
    setArrastre(0);
  };

  // ⚠️ FUERA DEL HILO DIRECTO, "mío" NO es lo mismo que role='user'. Con el
  // criterio del hilo directo, los mensajes de las OTRAS personas se pintarían
  // alineados a la derecha como si los hubiera escrito uno. Aquí lo mío es lo
  // que escribí yo, y eso solo lo dice el autor. La pregunta es "¿es el hilo
  // directo con un agente?" y no "¿es un grupo?": cualquier otra clase de
  // conversación con varias personas necesita el criterio del autor.
  const isUser = !porAutor
    ? message.role === 'user'
    : message.author?.kind === 'user' &&
      currentUserId !== undefined &&
      String(message.author.id) === currentUserId;

  // Nombre de quien escribió, para la etiqueta de la burbuja. En el hilo
  // directo es siempre el agente; en un grupo, quien sea (persona o agente).
  const nombreAutor = message.author?.name ?? agent?.displayName ?? 'Asistente';
  const avatarAutor = message.author?.avatarUrl ?? agent?.avatarUrl ?? null;
  // Con el código y la versión de la foto SUBIDA, la burbuja pinta la misma
  // imagen que la cabecera; sin ellos caía a la inicial.
  const codigoAutor =
    message.author?.kind === 'agent'
      ? message.author.code ?? String(message.author.id)
      : agent?.code ?? '';
  const versionAutor = message.author?.kind === 'agent'
    ? message.author.avatarVersion ?? null
    : message.author
      ? null
      : agent?.avatarVersion ?? null;

  // Notice posted for an agent after an edit/delete (2026-12-03): a quiet line, not the raw text.
  if (message.noticeFor !== undefined) {
    return (
      <Center>
        <Box
          id={`msg-${message.id}`}
          className={`chat-bubble chat-bubble--system chat-bubble--aviso-edicion${nueva ? ' chat-bubble--nueva' : ''}`}
          data-testid='chat-aviso-edicion'
        >
          <Text size='xs'>{noticeLabel(message.body)}</Text>
        </Box>
      </Center>
    );
  }

  if (isSystem) {
    return (
      <Center>
        <Box
          id={`msg-${message.id}`}
          className={`chat-bubble chat-bubble--system${nueva ? ' chat-bubble--nueva' : ''}`}
        >
          <ChatMarkdown content={message.body} />
          <MessageAttachments message={message} />
        </Box>
      </Center>
    );
  }

  // ⋯ menu: only MY saved person's messages (the server checks again).
  const actions = messageActions(
    { ...message, hasMedia: Boolean(message.media), isVoiceNote: isVoiceNoteMessage(message) },
    isUser
  );
  const messageMenu =
    !editing && (onEditMessage || onDeleteMessage) && (actions.canEdit || actions.canDelete) ? (
      <MessageMenu
        canEdit={actions.canEdit && Boolean(onEditMessage)}
        canDelete={actions.canDelete && Boolean(onDeleteMessage)}
        onEdit={() => onEditMessage?.(message)}
        onDelete={() => onDeleteMessage?.(message)}
      />
    ) : null;

  const esSticker = message.media?.kind === 'sticker';
  const puedeCopiar = !message.media && message.body.trim().length > 0 && !message.pending;
  const botonReenviar =
    onReenviar && esReenviable(message) ? <BotonReenviar onReenviar={() => onReenviar(message)} /> : null;
  const reaccionarBoton =
    puedeReaccionar || botonReenviar ? (
      <>
        {isUser && botonReenviar}
        {puedeReaccionar && (
          <BotonReaccionar alLado={isUser ? 'left' : 'right'} onElegir={(e) => onReaccionar?.(message, e)} />
        )}
        {!isUser && botonReenviar}
      </>
    ) : null;

  return (
    <Group
      align='flex-end'
      gap='xs'
      justify={isUser ? 'flex-end' : 'flex-start'}
      wrap='nowrap'
      className={`chat-msg chat-msg--group-${groupPosition}`}
    >
      {isUser && messageMenu}
      {isUser && reaccionarBoton}
      {/* In a run of bubbles the avatar goes only on the LAST one; the others keep its space. */}
      {!isUser && (groupPosition === 'first' || groupPosition === 'middle') && (
        <Box className='chat-msg__avatar chat-msg__avatar--hueco' style={{ flexShrink: 0, width: 28 }} aria-hidden />
      )}
      {!isUser && (groupPosition === 'single' || groupPosition === 'last') && (
        <Box className='chat-msg__avatar' style={{ flexShrink: 0 }}>
          <AgentAvatar
            code={codigoAutor}
            displayName={nombreAutor}
            avatarUrl={avatarAutor}
            avatarVersion={versionAutor}
            size={28}
            showStatus={false}
            withTooltip={false}
            // Bubbles stay idle: the state version goes in the header and the
            // activity indicator, not in every message.
            state='idle'
          />
        </Box>
      )}

      <Box
        // El ancla con la que se salta a este mensaje desde una cita.
        id={`msg-${message.id}`}
        className={[
          'chat-bubble',
          isUser ? 'chat-bubble--user' : 'chat-bubble--agent',
          nueva ? 'chat-bubble--nueva' : '',
          message.pending ? 'chat-bubble--pending' : '',
          message.failed ? 'chat-bubble--failed' : '',
          message.media ? `chat-bubble--media chat-bubble--${message.media.kind}` : '',
          message.deleted ? 'chat-bubble--eliminado' : '',
          editing ? 'chat-bubble--editing' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={arrastre > 0 ? { transform: `translateX(${arrastre}px)` } : undefined}
        onTouchStart={alTocar}
        onTouchMove={alMover}
        onTouchEnd={alSoltar}
        onTouchCancel={alSoltar}
        onContextMenu={(event) => {
          // Presión larga en Android: la atiende la hoja (ver arriba).
          if (onAbrirHoja && Date.now() - ultimoToque.current < 1500) {
            event.preventDefault();
            return;
          }
          if (!puedeCitar) return;
          // Se reemplaza el menú del navegador: ofrecer "inspeccionar" sobre
          // un mensaje no le sirve a nadie, y responder sí.
          event.preventDefault();
          onCitar?.(message);
        }}
      >
        {!isUser && (groupPosition === 'single' || groupPosition === 'first') && (
          <Text size='xs' fw={600} className='chat-bubble__author'>
            {nombreAutor}
          </Text>
        )}

        {/* The agent wrote this on its own, not as a reply (2026-11-24). */}
        {!isUser && message.agentInitiated && (
          <Text size='xs' className='chat-bubble__iniciado'>
            {AGENT_INITIATED_BADGE}
          </Text>
        )}

        {/* El mensaje CITADO, dentro de la burbuja y encima del texto. Al
            tocarlo salta al original, que es la otra mitad de la función:
            citar sin poder volver al contexto sirve a medias. */}
        {message.replyTo && (
          <UnstyledButton
            className='chat-cita chat-cita--burbuja'
            onClick={() => onIrAlCitado?.(message.replyTo!.idMessage)}
            aria-label={`Ir al mensaje de ${message.replyTo.author}`}
          >
            <Box className='chat-cita__barra' aria-hidden />
            <Box style={{ minWidth: 0 }}>
              <Text size='xs' fw={600} lineClamp={1}>
                {message.replyTo.author}
              </Text>
              <Text size='xs' className='chat-text-muted' lineClamp={2}>
                {message.replyTo.preview}
              </Text>
            </Box>
          </UnstyledButton>
        )}

        {message.deleted ? (
          <DeletedMessageContent />
        ) : editing ? (
          <>
            <InlineMessageEditor
              initial={message.body}
              onSave={(text) => onSaveEdit?.(message, text) ?? Promise.resolve(null)}
              onCancel={() => onCancelEdit?.()}
            />
            <MessageAttachments message={message} />
          </>
        ) : isVoiceNoteMessage(message) ? (
          // Voice note (2026-11-26): player + transcript instead of the
          // descriptive body and the attachment card.
          <ChatVoiceNotePlayer message={message} />
        ) : (
          <>
            {message.media ? (
              <MediaDelMensaje message={message} />
            ) : (
              message.body.trim().length > 0 && <NoticeBody message={message}><BodyWithPageContext body={message.body} /></NoticeBody>
            )}
            <MessageAttachments message={message} />
          </>
        )}

        <FilaReacciones
          reactions={message.reactions}
          onAlternar={puedeReaccionar ? (e) => onReaccionar?.(message, e) : undefined}
        />

        <Text size='xs' className={`chat-bubble__meta${esSticker ? ' chat-bubble__meta--media' : ''}`}>
          {message.failed
            ? 'No se pudo enviar'
            : message.pending
              ? 'Enviando…'
              : formatChatTime(message.createdAt)}
          {message.editedAt && !message.deleted && !message.pending && (
            <span className='chat-bubble__editado' title={`Editado: ${formatChatTime(message.editedAt)}`} data-testid='chat-mensaje-editado'>
              {' · editado'}
            </span>
          )}
        </Text>

        {/* Actions row under the reply, like Gemini (msg 39133): copy the
            whole answer, react and forward. Copy is local (clipboard). */}
        {!isUser && (puedeCopiar || reaccionarBoton) && (
          <Group gap={2} wrap='nowrap' className='chat-bubble__acciones'>
            {puedeCopiar && (
              <CopiarBoton texto={message.body} etiqueta='Copiar respuesta' className='chat-copiar--mensaje' size={26} />
            )}
            {reaccionarBoton}
          </Group>
        )}
      </Box>
    </Group>
  );
});
MessageBubble.displayName = 'MessageBubble';

/**
 * Aviso de "su mensaje llegó pero nadie ha contestado".
 *
 * POR QUÉ EXISTE (preocupación de Nicolás, 2026-09-08): hoy, cuando un
 * asistente NO PUEDE responder, el chat se ve igual que cuando sí puede. Y las
 * causas son varias: se le agotó la cuota de la sesión —le pasó a Troy, y los
 * usuarios esperaron hasta las 11 sin saberlo—, se le venció la autenticación
 * (Cali y Mark, esta misma mañana), se congeló el proceso, o está apagada la
 * máquina donde corre.
 *
 * En los cuatro casos el usuario ve lo mismo: NADA. Y se queda esperando.
 *
 * Este aviso NO adivina la causa: informa el hecho, que es lo que la persona
 * necesita para dejar de esperar y buscar por otro lado. Se muestra solo cuando
 * el último mensaje del hilo es del usuario y ya pasó el umbral sin respuesta.
 *
 * Va en el FRONT y no en el conector a propósito: el conector está copiado en
 * la máquina de cada bot (quince copias hoy), así que un cambio allá hay que
 * repartirlo quince veces y repetirlo con cada bot nuevo. Aquí es un solo
 * lugar y aplica a todos los agentes, incluidos los que se siembren mañana.
 */
function SinRespuesta({
  agent,
  messages,
  status,
}: {
  agent: ChatAgentDto;
  messages: ChatMessageDto[];
  status: Parameters<typeof describeAgentStatus>[0];
}) {
  // Un tic propio: si el aviso dependiera solo de que lleguen mensajes, en un
  // hilo callado nunca aparecería — que es exactamente el caso que importa.
  const ultimoMensaje = useLastTalkMessage(messages);
  const [, setTic] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTic((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  if (!ultimoMensaje || ultimoMensaje.role !== 'user') return null;

  // Si el agente está trabajando DE VERDAD (estado fresco), no se avisa nada:
  // el indicador ya le está mostrando qué hace.
  const view = describeAgentStatus(status);
  if (view.busy) return null;

  const desde = Date.parse(ultimoMensaje.createdAt);
  if (Number.isNaN(desde)) return null;
  const transcurrido = Date.now() - desde;
  if (transcurrido < SIN_RESPUESTA_MS) return null;

  const minutos = Math.floor(transcurrido / 60_000);
  const cuanto =
    minutos < 60
      ? `${minutos} minutos`
      : `${Math.floor(minutos / 60)} h ${minutos % 60 ? `${minutos % 60} min` : ''}`.trim();

  return (
    <Alert
      color='orange'
      radius='md'
      icon={<IconAlertCircle size={18} />}
      role='status'
      aria-live='polite'
    >
      <Text size='xs'>
        Su mensaje llegó, pero no hemos tenido novedades de <b>{agent.displayName}</b> hace{' '}
        {cuanto}. Si estaba en una tarea larga puede seguir trabajando; también puede que haya
        agotado su cuota de la sesión, que se le haya vencido el acceso o que esté fuera de
        servicio.{view.stale ? ' Su indicador quedó colgado, que apunta a lo segundo.' : ''} Si es
        urgente, avísele a Nicolás Rivera.
      </Text>
    </Alert>
  );
}

/**
 * La caja de SUB-AGENTES EN CURSO, anclada entre la conversación y el
 * compositor.
 *
 * Pedido de Nicolás (2026-09-29): "quiero que esa cajita sea fija hasta que el
 * sub-agente termine, que se quede anclada al chat". Antes vivía DENTRO de la
 * lista de mensajes —se iba con el desplazamiento— y colgaba del indicador del
 * agente principal: en cuanto este contestaba (su estado pasa a 'idle') la
 * caja desaparecía aunque sus sub-agentes siguieran trabajando. Ahora queda
 * fuera del área que se desplaza y depende SOLO de la lista de sub-agentes
 * (ver subagentesEnCurso): se quita cuando esa lista queda vacía.
 */
function SubagentesAnclados({
  enGrupo,
  status,
  statuses,
  idAgentPrincipal,
}: {
  enGrupo: boolean;
  status: Parameters<typeof subagentesEnCurso>[0];
  statuses: ChatAgentStatusDto[];
  /** Project thread: the main agent goes first and without a name; the mentioned ones with theirs. */
  idAgentPrincipal?: number | null;
}) {
  const busyLabel = (st: Parameters<typeof describeAgentStatus>[0]) => {
    const view = describeAgentStatus(st);
    return view.busy ? view.label : null;
  };
  const entries: WorkingEntry[] = [];
  if (!enGrupo) {
    entries.push({ key: 'main', label: busyLabel(status as Parameters<typeof describeAgentStatus>[0]), tasks: subagentesEnCurso(status) });
  }
  // Groups: one block per agent, with its name. Projects: the mentioned agents besides the main one.
  for (const st of statuses) {
    if (!enGrupo && (idAgentPrincipal === null || idAgentPrincipal === undefined || st.idAgent === idAgentPrincipal)) continue;
    entries.push({ key: st.idAgent, name: st.agentName ?? 'Asistente', label: busyLabel(st), tasks: subagentesEnCurso(st) });
  }
  return <AgentWorkingPanel entries={entries} />;
}

/** Clave de localStorage: el aviso de privacidad ya se vio en este equipo. */
const AVISO_PRIVACIDAD_KEY = 'chat-personas-aviso-privacidad-v1';

/**
 * AVISO DE PRIVACIDAD de los mensajes entre personas (decisión D3 de Nicolás,
 * 2026-09-29): la auditoría del chat SÍ ve estos mensajes, así que hay que
 * decirlo de frente la primera vez — Ley 1581 de 2012, tratamiento de datos —.
 *
 * Se recuerda por equipo en `localStorage` (con try/catch: en modo privado o
 * con el almacenamiento bloqueado simplemente se vuelve a mostrar, que es el
 * lado seguro del error).
 */
function AvisoPrivacidadPersonas() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    try {
      setVisible(localStorage.getItem(AVISO_PRIVACIDAD_KEY) !== '1');
    } catch {
      setVisible(true);
    }
  }, []);
  if (!visible) return null;

  const entendido = () => {
    setVisible(false);
    try {
      localStorage.setItem(AVISO_PRIVACIDAD_KEY, '1');
    } catch {}
  };

  return (
    <Alert
      color='blue'
      radius='md'
      mx='sm'
      mt='xs'
      py={8}
      icon={<IconAlertCircle size={16} />}
      role='note'
    >
      <Group gap='xs' wrap='nowrap' align='flex-start' justify='space-between'>
        <Text size='xs'>
          Los mensajes de {brandName()} pueden ser revisados por el área de Sistemas conforme a la
          política de tratamiento de datos.
        </Text>
        <Button size='compact-xs' variant='light' onClick={entendido} style={{ flexShrink: 0 }}>
          Entendido
        </Button>
      </Group>
    </Alert>
  );
}

/** Message text without its page-context line (lib/chat/page-context.ts), plus a small note. */
function BodyWithPageContext({ body }: { body: string }) {
  const { text, pageId } = splitPageContext(body);
  if (pageId === null) return <ChatMarkdown content={body} />;
  return (
    <>
      {text.trim().length > 0 && <ChatMarkdown content={text} />}
      <div className='chat-page-context-note'>Sobre el tablero #{pageId}</div>
    </>
  );
}

/** A scroll this close to a gesture of the person belongs to that gesture. */
const GESTURE_MS = 700;

export default function ChatThread({
  agent,
  group,
  person,
  project,
  currentUserId,
  active = true,
  height,
  idConversacion,
  ocultarMetricas = false,
  outgoingContext = null,
}: {
  /**
   * Context line appended to every text message sent from this thread (lib/chat/page-context.ts),
   * e.g. the dashboard being edited from the docked chat of "Mis tableros".
   */
  outgoingContext?: string | null;
  /**
   * Celular (2026-11-14): la franja de métricas del asistente queda guardada
   * tras el botón «Herramientas» de la cabecera, para que el hilo tenga más
   * espacio. Con `true` no se pinta.
   */
  ocultarMetricas?: boolean;
  /** Hilo DIRECTO: el agente con el que se habla. */
  agent?: ChatAgentDto;
  /**
   * Id del hilo directo si la bandeja ya lo conoce: permite pedir el
   * histórico en paralelo con la apertura (ver useChatConversation).
   */
  idConversacion?: number | null;
  /**
   * GRUPO: el hilo ya existe y se abre por su id. `agentes` son los asistentes
   * del grupo, para el autocompletado del `@`.
   */
  group?: {
    idConversation: number;
    title: string;
    participants?: ChatParticipantDto[] | null;
  };
  /**
   * HILO ENTRE PERSONAS: ya existe y se abre por su id. `name` es la otra
   * persona, para el texto del compositor y del hilo vacío.
   */
  person?: {
    idConversation: number;
    name: string;
    /** Yo silencié los zumbidos de este hilo: llegan sin sacudida ni sonido. */
    nudgesMuted?: boolean;
  };
  /**
   * PROYECTO (hilo de agente, F1): la conversación ya existe y se abre por su
   * id. Va JUNTO con `agent` (el agente del proyecto). Sin menciones: todo lo
   * que se escriba aquí lo atiende ese agente con el contexto del proyecto.
   */
  project?: {
    idConversation: number;
    name: string;
    /**
     * Módulo «Proyectos»: si viene, la conversación es de SOLO LECTURA para
     * quien mira (lector, o asistente retirado) y en lugar de la caja de
     * escribir se muestra este motivo. El servidor también rechaza el envío.
     */
    readOnly?: string | null;
    /**
     * The person does not have this thread's agent assigned (2026-11-29): they
     * use it only in this project conversation. This notice is shown above the
     * composer.
     */
    agentNote?: string | null;
    /**
     * Multiagente (2026-10-29): OTROS asistentes del proyecto que la persona
     * puede mencionar con @ en este hilo. Lo mencionado lo atiende ese
     * asistente con el historial del hilo; el servidor vuelve a validar.
     */
    mencionables?: { valor: string; nombre: string; avatarUrl: string | null }[];
  };
  /** Quién soy. En un grupo es lo que distingue mis mensajes de los ajenos. */
  currentUserId?: string;
  /** El hilo está a la vista (marca leído y arranca el sondeo). */
  active?: boolean;
  /** Alto del área de mensajes. Sin valor, ocupa el espacio disponible. */
  height?: string | number;
}) {
  const enGrupo = Boolean(group);
  const enPersonas = !group && Boolean(person);
  const enProyecto = !group && !person && Boolean(project);
  // Hilo directo = una persona con UN agente. Es lo único donde `role='user'`
  // significa "lo escribí yo".
  const esHiloDirecto = !group && !person && !project && Boolean(agent);

  const target: ChatTarget | null = group
    ? { kind: 'group', idConversation: group.idConversation }
    : person
      ? { kind: 'people', idConversation: person.idConversation }
      : project
        ? { kind: 'project', idConversation: project.idConversation }
        : agent
        ? { kind: 'agent', idAgent: agent.idAgent, idConversation: idConversacion ?? null }
        : null;

  /*
   * ZUMBIDO RECIBIDO con el hilo abierto: sacudida del contenedor + sonido +
   * vibración. Todo por referencias y clases CSS, sin estado: ni el hilo ni
   * las burbujas en `memo` se re-renderizan por un zumbido.
   */
  const raizRef = useRef<HTMLDivElement>(null);
  const silenciadoRef = useRef(Boolean(person?.nudgesMuted));
  silenciadoRef.current = Boolean(person?.nudgesMuted);
  const alZumbido = useCallback((mensaje: ChatMessageDto) => {
    // Una sola vez por zumbido (también llega por el pulso global), y solo si
    // es reciente y no está silenciado.
    if (!marcarZumbidoMostrado(mensaje.id)) return;
    if (silenciadoRef.current || !zumbidoFresco(mensaje.createdAt)) return;
    sacudirHilo(raizRef.current);
    efectoZumbido();
  }, []);

  const idHiloPersonas = person?.idConversation ?? null;
  useEffect(() => {
    if (idHiloPersonas === null || !active) return;
    prepararAudioZumbido();
    registrarHiloVisible(idHiloPersonas);
    return () => registrarHiloVisible(null);
  }, [idHiloPersonas, active]);

  const thread = useChatConversation(target, active, {
    miId: currentUserId,
    onZumbido: enPersonas ? alZumbido : undefined,
  });

  // VISOR DE ADJUNTOS (2026-10-22): una imagen abre el visor con TODAS las
  // imágenes cargadas del hilo, en orden, para pasar de una a otra; cualquier
  // otro archivo se abre solo. Se lee de una ref para que la función sea
  // estable y las burbujas en `memo` no se vuelvan a pintar.
  const mensajesParaVisor = useRef(thread.messages);
  mensajesParaVisor.current = thread.messages;
  const [visorAdjuntos, setVisorAdjuntos] = useState<{ lista: AdjuntoVisor[]; indice: number } | null>(null);
  const abrirAdjunto = useCallback((adjunto: ChatAttachmentDto) => {
    if (esImagenAdjunta(adjunto)) {
      const lista = mensajesParaVisor.current.flatMap((m) => m.attachments).filter((a) => a.downloadUrl && esImagenAdjunta(a));
      const indice = lista.findIndex((a) => a.id === adjunto.id);
      if (indice >= 0) {
        setVisorAdjuntos({ lista, indice });
        return;
      }
    }
    setVisorAdjuntos({ lista: [adjunto], indice: 0 });
  }, []);

  // «Consultar a un agente» (Correo, 2026-10-16): las propuestas del agente sobre un hilo de correo
  // compartido se pintan como TARJETA de confirmación en lugar de su mensaje. Solo en hilos directos.
  const ultimoMensaje = thread.messages[thread.messages.length - 1];
  const accionesCorreo = useAccionesCorreo(
    esHiloDirecto ? thread.conversation?.id ?? null : null,
    `${thread.messages.length}:${ultimoMensaje?.id ?? 0}`
  );

  // Sonido de mensaje nuevo: este hilo está a la vista, así que lo que llegue
  // aquí no suena mientras la ventana tenga el foco (ver message-sound.ts).
  const idHiloAbierto = thread.conversation?.id ?? null;
  // The header reads the LIVE status of this direct thread (2026-12-05): the
  // conversation list refreshes too slowly for the avatar to follow the agent.
  const liveAgentId = esHiloDirecto ? agent?.idAgent ?? null : null;
  useEffect(() => {
    if (liveAgentId === null) return;
    publishLiveAgentStatus(liveAgentId, thread.status ?? null);
  }, [liveAgentId, thread.status]);
  useEffect(() => {
    if (liveAgentId === null) return;
    return () => clearLiveAgentStatus(liveAgentId);
  }, [liveAgentId]);

  // Voice call: this direct thread tells the avatar which assistant speaks in it (2026-12-04).
  useEffect(() => {
    if (esHiloDirecto && idHiloAbierto && agent?.code) registerConversationAgent(idHiloAbierto, agent.code);
  }, [esHiloDirecto, idHiloAbierto, agent?.code]);
  useEffect(() => {
    if (idHiloAbierto === null || !active) return;
    prepararAudioZumbido();
    registrarHiloAbierto(idHiloAbierto);
    return () => soltarHiloAbierto(idHiloAbierto);
  }, [idHiloAbierto, active]);

  /* ─────────────────────────── Citar y responder ───────────────────────── */

  const [cita, setCita] = useState<ChatReplyToDto | null>(null);

  /**
   * Pone un mensaje como cita y deja el cursor listo para escribir.
   *
   * El extracto se arma AQUÍ y no se pide al servidor: el mensaje ya está en
   * pantalla, así que pedirlo otra vez sería un viaje para nada. El servidor
   * vuelve a resolverlo cuando devuelve el mensaje creado, y esa es la versión
   * que queda.
   */
  // El nombre del agente se lee de una referencia: con `agent` como
  // dependencia, cada ficha nueva del agente que trae la bandeja (misma
  // persona, objeto nuevo) cambiaba `citar` y re-renderizaba TODAS las
  // burbujas en `memo`.
  const nombreAgenteRef = useRef(agent?.displayName);
  nombreAgenteRef.current = agent?.displayName;
  const citar = useCallback((message: ChatMessageDto) => {
    const autor =
      message.author?.name ??
      (message.role === 'agent' ? (nombreAgenteRef.current ?? 'Asistente') : 'Usted');
    const plano = message.body.replace(/\s+/g, ' ').trim();
    setCita({
      idMessage: message.id,
      author: autor,
      preview: plano.length > 140 ? `${plano.slice(0, 139)}…` : plano || '(adjunto)',
    });
    composerRef.current?.focus();
  }, []);

  /**
   * Salta al mensaje citado y lo resalta un momento.
   *
   * Si no está montado —quedó en una página anterior del historial— no se
   * hace nada: traerlo pediría cargar hacia atrás hasta encontrarlo, y eso es
   * una función aparte que vale la pena hacer bien y no de paso.
   */
  const irAlMensaje = useCallback((idMessage: number) => {
    const nodo = document.getElementById(`msg-${idMessage}`);
    if (!nodo) return;
    nodo.scrollIntoView({ behavior: 'smooth', block: 'center' });
    nodo.classList.add('chat-bubble--resaltada');
    window.setTimeout(() => nodo.classList.remove('chat-bubble--resaltada'), 1600);
  }, []);

  // Asistentes del grupo, para el autocompletado del `@`. Se toman de la
  // ficha que devuelve el servidor cuando está disponible: si se tomaran solo
  // de las props, agregar un asistente al grupo no se reflejaría hasta
  // recargar la página.
  // Clave del hilo abierto: cambia al pasar de un agente a otro o de un grupo
  // a otro, y es lo que reinicia los efectos de desplazamiento.
  const claveHilo = group
    ? `grupo:${group.idConversation}`
    : person
      ? `persona:${person.idConversation}`
      : project
        ? `proyecto:${project.idConversation}`
        : `agente:${agent?.idAgent ?? 0}`;

  // Progressive history (2026-12-05, performance plan T6): when a thread opens, only the last
  // messages (the ones that fit on screen) are drawn first; the rest follow in a low-priority
  // transition right after the first paint. Drawing all of them at once (Markdown, tables,
  // code) was the remaining long task when opening a thread.
  const [allMessagesDrawn, setAllMessagesDrawn] = useState(false);
  const [progressiveKey, setProgressiveKey] = useState(claveHilo);
  if (progressiveKey !== claveHilo) {
    setProgressiveKey(claveHilo);
    setAllMessagesDrawn(false);
  }
  const hasHiddenMessages = !allMessagesDrawn && thread.messages.length > INITIAL_DRAWN_MESSAGES;
  useEffect(() => {
    if (!hasHiddenMessages) return;
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => startTransition(() => setAllMessagesDrawn(true)), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [hasHiddenMessages]);
  const drawnMessages = hasHiddenMessages
    ? thread.messages.slice(-INITIAL_DRAWN_MESSAGES)
    : thread.messages;
  // Runs of consecutive bubbles of the same author (2026-12-04): agents narrate with short messages.
  const positions = useMemo(
    () =>
      groupPositions(drawnMessages, {
        isBreak: (i) => drawnMessages[i].role === 'agent' && accionesCorreo.porMensaje.has(drawnMessages[i].id),
      }),
    [drawnMessages, accionesCorreo.porMensaje]
  );

  // Clave del BORRADOR del compositor: persona + hilo. Sin saber quién es la
  // persona (sesión cargando) o sin hilo, no se guarda borrador.
  const { data: sesionBorrador } = useSession();
  const miIdBorrador = currentUserId ?? sesionBorrador?.user?.id ?? null;
  const claveBorrador =
    miIdBorrador && (group || person || project || agent) ? `${miIdBorrador}:${claveHilo}` : null;

  const participantes = thread.conversation?.participants ?? group?.participants;
  // Memorizado: es prop del compositor (en `memo`) y un arreglo nuevo en cada
  // render lo obligaría a re-renderizarse en cada vuelta del sondeo.
  const mencionablesProyecto = project?.mencionables;
  const menciones = useMemo(
    () =>
      mencionablesProyecto && mencionablesProyecto.length > 0
        ? mencionablesProyecto
        : (participantes ?? [])
        .filter((p) => p.kind === 'agent')
        .map((p) => ({
          // Se sugiere el handle sin arroba cuando existe (es el nombre que
          // el servidor reconoce sin ambigüedad) y el nombre visible si no.
          valor: (p.handle ?? p.name).replace(/^@/, ''),
          nombre: p.name,
          avatarUrl: p.avatarUrl,
        })),
    [participantes, mencionablesProyecto]
  );

  // Mantiene `--alto-visible` al día: es lo que permite que el compositor no
  // quede debajo del teclado en el celular (ver el propio hook).
  //
  // Y cuando ese alto cambia —o sea, cuando sale o se guarda el teclado— el
  // hilo vuelve al fondo: al encogerse el contenedor, los últimos mensajes se
  // salen de la vista y había que desplazar para ver lo que uno acababa de
  // escribir. Solo se hace si el usuario YA estaba abajo: si subió a leer algo
  // viejo, el teclado no debe arrancarle la lectura.
  useAltoVisible(
    useCallback(() => {
      const viewport = viewportRef.current;
      if (!viewport || !stickToBottomRef.current || usuarioInteractuando()) return;
      // En el mismo cuadro el navegador todavía no reacomodó el layout con el
      // alto nuevo; se espera al siguiente. No encadenar animaciones smooth
      // mientras el teclado cambia el viewport en cada cuadro.
      //
      // DOBLE rAF (2026-09-21): un solo cuadro no siempre basta en iOS. La
      // animación nativa de cierre/apertura del teclado sigue moviendo el
      // `visualViewport` (y por tanto `--alto-visible`) un cuadro más después
      // de este evento; si se lee `scrollHeight` en el primer rAF, a veces
      // todavía refleja el alto viejo y el scroll queda "subido" respecto al
      // fondo real. Esperar un segundo cuadro le da tiempo al reflow de
      // asentarse antes de fijar la posición. Nicolás lo reportó como "la
      // conversación se sube más de lo que debía".
      //
      // SÍNCRONO PRIMERO (2026-09-23, "salto feo al abrir el teclado"): el
      // doble rAF dejaba ver dos cuadros con el contenedor ya encogido y el
      // scroll viejo — los últimos mensajes tapados y luego el brinco. El
      // hook ya escribió `--alto-visible`; leer `scrollHeight` aquí fuerza el
      // reflow con el alto nuevo, así que se fija el fondo en ESTE cuadro,
      // antes de pintar. El doble rAF se conserva como red de seguridad para
      // el caso de #374: si ya estaba en el fondo, no mueve nada.
      viewport.scrollTop = viewport.scrollHeight;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!stickToBottomRef.current || usuarioInteractuando()) return;
          viewport.scrollTop = viewport.scrollHeight;
        });
      });
    }, [])
  );
  const viewportRef = useRef<HTMLDivElement>(null);
  const [stickToBottom, setStickToBottom] = useState(true);
  // Espejo en referencia: el aviso del teclado se registra una sola vez y
  // necesita leer el valor VIGENTE, no el del primer render.
  // Written together with every setStickToBottom, never copied from the state on
  // render: a render that has not applied a pending update yet would turn the
  // anchor back on right after the person scrolled up.
  const stickToBottomRef = useRef(true);
  // Turn pinned at the top after sending (see ajustarTurno): active flag and
  // how many own messages were on screen when it was sent.
  const turnoActivoRef = useRef(false);
  const turnoDesdeRef = useRef(0);
  const lastCountRef = useRef(0);

  // Qué mensajes ya estaban cuando se abrió la conversación. Solo se animan
  // los que llegan DESPUÉS: si se animara todo, al entrar a un hilo largo la
  // pantalla entera se sacudiría, que es justo lo contrario de lo que se
  // busca. Se llena una sola vez, con el primer lote que llega.
  const yaEstaban = useRef<Set<string | number> | null>(null);
  // Al cambiar de hilo (el componente NO se remonta) todo vuelve a empezar:
  // pegado al fondo, sin interacción del usuario y sin mensajes "vistos". Si no,
  // un hilo heredaba el `stickToBottom = false` del anterior y quedaba subido.
  const hiloPrevioRef = useRef(claveHilo);
  const usuarioMovioRef = useRef(false);
  // Last scroll position seen, and the gesture that may be moving the thread
  // now (see nextFollowing): only the person scrolling up stops the anchor.
  const lastTopRef = useRef(0);
  const lastGestureRef = useRef(0);
  const pointerHeldRef = useRef(false);
  // ¿Se alcanzó a pintar el esqueleto en este hilo? (ver `conFundido`).
  const esqueletoVistoRef = useRef(false);
  if (hiloPrevioRef.current !== claveHilo) {
    hiloPrevioRef.current = claveHilo;
    esqueletoVistoRef.current = false;
    yaEstaban.current = null;
    usuarioMovioRef.current = false;
    lastTopRef.current = 0;
    lastGestureRef.current = 0;
    lastCountRef.current = 0;
    stickToBottomRef.current = true;
    turnoActivoRef.current = false;
    if (!stickToBottom) setStickToBottom(true);
  }
  // PARPADEO AL CAMBIAR DE HILO (2026-10-17, «a veces vuelve»): en el render
  // en que cambia `claveHilo`, `thread.messages` todavía son los del hilo
  // ANTERIOR (el hook los reinicia en un efecto, después). Si "lo que ya
  // estaba" se tomaba de ahí, TODO el historial del hilo nuevo quedaba como
  // «nuevo» y entraba con la animación desde opacidad 0: la conversación entera
  // titilaba. Solo se cuenta lo que ya es de este hilo.
  if (yaEstaban.current === null && !thread.stale && thread.messages.length > 0) {
    yaEstaban.current = new Set(thread.messages.map((m) => m.id));
  }

  /*
   * TURN AT THE TOP (Nicolás, msg 39065, like Gemini): after sending, the new
   * message is pinned near the top of the conversation and the reply appears
   * below it, with empty space underneath. A spacer at the end of the list
   * makes "the bottom" be exactly that position, so every existing
   * stick-to-bottom path (new messages, keyboard, activity indicator) keeps
   * the turn at the top. The spacer shrinks as the reply grows; once the
   * reply no longer fits, the turn ends and the list stops following the
   * bottom, so a long reply grows without yanking the view.
   */
  const espaciadorRef = useRef<HTMLDivElement>(null);

  // Height of the bars above the list, published for the glass header layout.
  const barsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bars = barsRef.current;
    const root = raizRef.current;
    if (!bars || !root) return;
    const publish = () => root.style.setProperty('--chat-bars-height', `${Math.ceil(bars.offsetHeight)}px`);
    publish();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(publish);
    observer.observe(bars);
    return () => observer.disconnect();
  }, []);
  // Pinning the sent turn at the top (like Gemini) is desktop-only and only for
  // agent/project/group chats: on mobile and in 1-to-1 personal chats pushing
  // the message to the top leaves a huge empty gap and makes the chat jump up.
  const shouldPinTurn = useCallback(() => {
    if (enPersonas) return false;
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 767px)').matches) {
      return false;
    }
    return true;
  }, [enPersonas]);

  const ajustarTurno = useCallback(() => {
    const viewport = viewportRef.current;
    const contenido = contenidoRef.current;
    const espaciador = espaciadorRef.current;
    if (!viewport || !contenido || !espaciador) return;
    const poner = (px: number) => {
      const valor = `${Math.max(0, Math.round(px))}px`;
      if (espaciador.style.height !== valor) espaciador.style.height = valor;
    };
    if (!turnoActivoRef.current || !shouldPinTurn()) return poner(0);
    const propios = contenido.querySelectorAll('.chat-bubble--user');
    // Until the message just sent is on screen there is no turn to pin yet.
    if (propios.length <= turnoDesdeRef.current) return;
    const fila = (propios[propios.length - 1]?.closest('.chat-msg') ?? null) as HTMLElement | null;
    if (!fila) return poner(0);
    // Everything in scroll coordinates: where the turn starts and how tall
    // the list is without the spacer.
    const inicioTurno = fila.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
    const altoSinEspaciador = viewport.scrollHeight - espaciador.offsetHeight;
    // 8 px under the header, like Gemini. With the floating glass header the
    // list runs behind it, so the part it covers does not count.
    const viewportStyle = getComputedStyle(viewport);
    const covered =
      (parseFloat(viewportStyle.getPropertyValue('--chat-header-offset')) || 0) +
      (parseFloat(viewportStyle.getPropertyValue('--chat-bars-height')) || 0);
    const falta = viewport.clientHeight - (altoSinEspaciador - inicioTurno) - 8 - covered;
    let hayRespuesta = false;
    for (let n = fila.nextElementSibling; n && !hayRespuesta; n = n.nextElementSibling) {
      hayRespuesta = Boolean(n.querySelector('.chat-bubble--agent'));
    }
    // Only a REPLY that no longer fits ends the turn; a viewport made small
    // for a moment (keyboard, sticker sheet) does not.
    if (falta <= 0 && hayRespuesta && espaciador.offsetHeight === 0) {
      // The reply already fills the screen: stop following the bottom.
      turnoActivoRef.current = false;
      stickToBottomRef.current = false;
      setStickToBottom(false);
    }
    poner(falta);
  }, [shouldPinTurn]);
  useLayoutEffect(() => {
    ajustarTurno();
  }, [thread.messages, thread.status, ajustarTurno]);

  // Autoscroll al final SOLO si el usuario ya estaba abajo: si subió a leer
  // algo, un mensaje nuevo no debe arrancarle la vista.
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    // Mismo motivo: la cuenta del hilo anterior no es el "primer lote" del
    // nuevo (si no, el hilo nuevo bajaba con animación en vez de abrir abajo).
    if (!viewport || thread.stale) return;
    const primerLote = lastCountRef.current === 0;
    const grew = thread.messages.length > lastCountRef.current;
    lastCountRef.current = thread.messages.length;
    if (!grew || !stickToBottom) return;
    // El primer lote (abrir el hilo) va al fondo SIN animación: un `smooth`
    // desde arriba emite eventos de scroll intermedios que apagaban el
    // `stickToBottom`, y lo que crecía después (imágenes, Markdown, el
    // indicador) dejaba la conversación subida.
    if (primerLote) {
      viewport.scrollTop = viewport.scrollHeight;
      return;
    }
    // Sin `smooth`: el ResizeObserver de más abajo re-ancla el fondo dos
    // cuadros después y cortaba la animación a medias — se veía como un
    // tirón cada vez que llegaba un mensaje (2026-10-22). La burbuja ya trae
    // su propia animación de entrada.
    viewport.scrollTop = viewport.scrollHeight;
  }, [thread.messages, thread.stale, stickToBottom]);

  // Al abrir el hilo, al fondo sin animación. useLayoutEffect (no useEffect):
  // fija el scroll ANTES de que el navegador pinte, para no dejar ver el
  // salto de "arriba" a "abajo" (más notorio en mobile).
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || thread.loading) return;
    viewport.scrollTop = viewport.scrollHeight;
  }, [thread.loading, claveHilo, thread.conversation?.id]);

  // La caja anclada de sub-agentes vive FUERA del área que se desplaza: al
  // aparecer o crecer, encoge el área de mensajes y taparía los últimos. Si el
  // usuario estaba abajo, se lo deja abajo en el mismo cuadro.
  const firmaSubagentes = enGrupo
    ? thread.statuses.map((s) => subagentesEnCurso(s).length).join(',')
    : String(subagentesEnCurso(thread.status).length);
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !stickToBottomRef.current || usuarioInteractuando()) return;
    viewport.scrollTop = viewport.scrollHeight;
  }, [firmaSubagentes]);

  /**
   * PEGADO AL FONDO de verdad, mientras el usuario esté abajo.
   *
   * El efecto de arriba solo reacciona a que CAMBIE LA CANTIDAD de mensajes, y
   * eso no alcanza: lo último de la conversación es el indicador de actividad,
   * que aparece DESPUÉS de enviar y además crece solo (cambia el texto, se le
   * suma la tabla de sub-tareas). Nicolás lo reportó así: "cuando envío un
   * mensaje no baja hasta abajo correctamente, se ve cortado" — y en su
   * captura el indicador quedaba partido por la mitad.
   *
   * Un observador de tamaño sobre el contenido cubre TODOS los casos, no solo
   * ese: el indicador que crece, una imagen del Markdown que termina de
   * cargar, las fichas de adjuntos, el mensaje que se reacomoda al cambiar el
   * ancho.
   *
   * El ajuste es INSTANTÁNEO a propósito. Con `smooth` el observador y la
   * animación se pelean por la posición y el resultado es peor que el
   * problema. La entrada de las burbujas sigue animada, que es de donde viene
   * la sensación de fluidez.
   *
   * No hay bucle: desplazarse no cambia el tamaño del contenido.
   */
  const contenidoRef = useRef<HTMLDivElement>(null);
  // LA LISTA YA NO SE REMONTA (2026-09-29, video de Nicolás en el iPhone: "al
  // abrir el hilo se ve en blanco y, estando adentro, los mensajes desaparecen
  // un instante y vuelven"). Antes la lista llevaba `key` con "¿hay mensajes?"
  // y cada montaje repetía un fundido desde opacidad 0 de 150 ms: cualquier
  // cosa que la remontara —abrir el hilo, volver a él desde la caché, el
  // hilo pasando por vacío— dejaba la conversación en blanco ese rato
  // mientras el encabezado y el compositor seguían quietos. Ahora el nodo es
  // el mismo toda la vida del hilo y el fundido solo se usa cuando de verdad
  // se alcanzó a ver el esqueleto (ver `conFundido` más abajo).

  // ESQUELETO CON RETRASO: si el hilo llega en menos de 300 ms no se pinta
  // nada intermedio. Mostrar un esqueleto medio segundo para reemplazarlo
  // enseguida es justo el "refresco feo" que se veía al abrir el chat.
  const esperandoPrimerLote = thread.loading && thread.messages.length === 0;
  const [mostrarEsqueleto, setMostrarEsqueleto] = useState(false);
  useEffect(() => {
    if (!esperandoPrimerLote) {
      setMostrarEsqueleto(false);
      return;
    }
    const reloj = window.setTimeout(() => setMostrarEsqueleto(true), 300);
    return () => window.clearTimeout(reloj);
  }, [esperandoPrimerLote]);
  // El fundido de entrada solo tiene sentido si se vio el esqueleto: suaviza
  // el cambio esqueleto → mensajes. Con caché, o si el hilo llegó antes de los
  // 300 ms, los mensajes se pintan de una, sin pasar por opacidad 0.
  if (mostrarEsqueleto) esqueletoVistoRef.current = true;
  const conFundido = esqueletoVistoRef.current && thread.messages.length > 0;

  useEffect(() => {
    const contenido = contenidoRef.current;
    const viewport = viewportRef.current;
    if (!contenido || !viewport || typeof ResizeObserver === 'undefined') return;

    let raf1 = 0;
    let raf2 = 0;
    const cancelPendingScroll = () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      raf1 = 0;
      raf2 = 0;
    };

    // Growth that arrives during a gesture is not lost: the anchor waits for the
    // gesture to end. Without this the thread stayed above the new messages.
    let retry = 0;
    const anchorAfterGesture = () => {
      window.clearTimeout(retry);
      retry = window.setTimeout(() => {
        if (!stickToBottomRef.current) return;
        if (usuarioInteractuando()) return anchorAfterGesture();
        viewport.scrollTop = viewport.scrollHeight;
      }, 120);
    };

    const observador = new ResizeObserver(() => {
      ajustarTurno();
      if (!stickToBottomRef.current) return;
      // Nunca re-anclar con el dedo puesto o en plena inercia: eso era lo que
      // "subía" (o bajaba) el hilo en contra del gesto.
      if (usuarioInteractuando()) return anchorAfterGesture();
      // Coalesce pending rAFs so rapid layout changes on mobile do not stack
      // redundant scrollHeight reads.
      cancelPendingScroll();
      raf1 = requestAnimationFrame(() => {
        raf1 = 0;
        raf2 = requestAnimationFrame(() => {
          raf2 = 0;
          if (!stickToBottomRef.current) return;
          if (usuarioInteractuando()) return anchorAfterGesture();
          viewport.scrollTop = viewport.scrollHeight;
        });
      });
    });
    observador.observe(contenido);
    // The viewport changes size with the keyboard: the turn's spacer too.
    observador.observe(viewport);
    return () => {
      cancelPendingScroll();
      window.clearTimeout(retry);
      observador.disconnect();
    };
  }, [claveHilo, ajustarTurno]);

  // ── Arrastrar y soltar archivos sobre la conversación ────────────────────
  // El área de soltar es TODO el hilo (mensajes + compositor), no solo la caja
  // de texto: es donde la gente suelta por instinto. Los archivos se entregan
  // al compositor por su ref, así la validación y el tope por mensaje siguen
  // viviendo en un solo lugar.
  const composerRef = useRef<ChatComposerHandle>(null);
  const [dragging, setDragging] = useState(false);
  // Contador de entradas/salidas: sin él, pasar el cursor por encima de un
  // hijo dispara dragleave del padre y el aviso parpadea.
  const dragDepth = useRef(0);

  const composerDisabled = thread.loading || thread.conversation === null || Boolean(esHiloDirecto && agent?.retired);

  // Props del compositor ESTABLES (va en `memo`): sin esto se recreaban en cada
  // render del hilo, o sea en cada vuelta del sondeo.
  const enviarHilo = thread.send;
  // Gratitude (2026-12-05, msgs 47371/47381): thanking an assistant shows a
  // thumbs-up on its avatar for ~3 s and a brief, formal 🎉 from the composer
  // (also from the empty «greeting» screen, which uses the same composer).
  const composerBoxRef = useRef<HTMLDivElement>(null);
  const gratefulAgentCode = !group && !person ? agent?.code ?? null : null;
  // Prefetch the grateful drawing when the composer mounts (and after each
  // gesture, for the next one), so the thumbs-up enters without delay.
  const gratefulAvatarSrc = gratefulAgentCode
    ? agentAvatarSrc({ code: gratefulAgentCode, avatarUrl: agent?.avatarUrl ?? null, avatarVersion: agent?.avatarVersion ?? null })
    : null;
  useEffect(() => {
    if (gratefulAgentCode) prefetchGratefulAvatar(gratefulAgentCode, gratefulAvatarSrc);
  }, [gratefulAgentCode, gratefulAvatarSrc]);
  const burstKey = idHiloAbierto ?? claveHilo;
  const alEnviar = useCallback(
    async (body: string, files: File[], options?: { voiceDurationMs?: number }) => {
      if (gratefulAgentCode && isGratitudeMessage(body)) {
        markAgentGrateful(gratefulAgentCode);
        prefetchGratefulAvatar(gratefulAgentCode, gratefulAvatarSrc);
        const box = composerBoxRef.current;
        const sendButton = box?.querySelector('.chat-composer__send') ?? box;
        const rect = sendButton?.getBoundingClientRect();
        // boxTop: top of the composer box, so the thumbs-up alternative sits above its border.
        const boxTop = box?.querySelector('.chat-composer')?.getBoundingClientRect().top;
        const origin = rect
          ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, boxTop }
          : { x: window.innerWidth / 2, y: window.innerHeight - 60 };
        gratitudeBurst(burstKey, origin);
      }
      // Al ENVIAR se vuelve al fondo aunque el usuario hubiera subido a
      // leer: quiere ver lo que acaba de escribir y la respuesta. Se
      // olvida la interacción previa para que el scroll animado hacia el
      // mensaje optimista no vuelva a soltar el anclaje a mitad de camino.
      usuarioMovioRef.current = false;
      stickToBottomRef.current = true;
      const pinTurn = shouldPinTurn();
      turnoActivoRef.current = pinTurn;
      turnoDesdeRef.current = pinTurn
        ? (contenidoRef.current?.querySelectorAll('.chat-bubble--user').length ?? 0)
        : 0;
      setStickToBottom(true);
      const vp = viewportRef.current;
      if (vp) vp.scrollTop = vp.scrollHeight;
      const bodyWithContext = options?.voiceDurationMs === undefined ? withPageContext(body, outgoingContext) : body;
      const enviado = await enviarHilo(bodyWithContext, files, cita, options);
      // La cita se limpia solo si el mensaje SALIÓ: si falló, el usuario
      // reintenta y la cita tiene que seguir puesta.
      if (enviado) setCita(null);
      return Boolean(enviado);
    },
    [enviarHilo, cita, shouldPinTurn, gratefulAgentCode, gratefulAvatarSrc, burstKey, outgoingContext]
  );
  const quitarCita = useCallback(() => setCita(null), []);

  /* ───────────── Reacciones, GIF y stickers (2026-10-20) ───────────── */

  // En un proyecto de solo lectura no se reacciona (el servidor también lo niega).
  const readOnlyNotice = enProyecto
    ? project?.readOnly || null
    : esHiloDirecto && agent?.retired
      ? 'Este asistente se retiró. Puede leer la conversación, pero no escribir en ella.'
      : null;
  const soloLectura = Boolean(readOnlyNotice);
  // OpenUI approval buttons post a normal reply through the same send path as
  // the composer (2026-12-10 pilot). Read-only threads get no actions.
  const chatUiActions = useMemo<ChatUiActions | null>(
    () => (soloLectura ? null : { sendReply: (text: string) => alEnviar(text, []) }),
    [soloLectura, alEnviar]
  );
  const reaccionarHilo = thread.react;
  const reaccionar = useCallback(
    (message: ChatMessageDto, emoji: string) => void reaccionarHilo(message.id, emoji),
    [reaccionarHilo]
  );
  // La hoja del celular guarda el ID y lee el mensaje vivo del hilo: así ve
  // las reacciones que lleguen mientras está abierta.
  const [idHoja, setIdHoja] = useState<number | null>(null);
  const abrirHoja = useCallback((message: ChatMessageDto) => setIdHoja(message.id), []);
  const mensajeHoja = idHoja === null ? null : (thread.messages.find((m) => m.id === idHoja) ?? null);

  // EDIT / DELETE my message (2026-12-03). Only one bubble is edited at a time.
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<ChatMessageDto | null>(null);
  const [editNotice, setEditNotice] = useState<{ color: 'green' | 'red'; text: string } | null>(null);
  const threadEdit = thread.editMessage;
  const threadDelete = thread.deleteMessage;
  const startEdit = useCallback((message: ChatMessageDto) => setEditingId(message.id), []);
  const cancelEdit = useCallback(() => setEditingId(null), []);
  const askDelete = useCallback((message: ChatMessageDto) => setDeleting(message), []);
  const saveEdit = useCallback(
    async (message: ChatMessageDto, text: string) => {
      const error = await threadEdit(message.id, text);
      if (!error) {
        setEditingId(null);
        setEditNotice({ color: 'green', text: 'Mensaje editado.' });
      }
      return error;
    },
    [threadEdit]
  );
  const confirmDelete = useCallback(async () => {
    if (!deleting) return null;
    const error = await threadDelete(deleting.id);
    if (!error) {
      setDeleting(null);
      setEditNotice({ color: 'green', text: 'Mensaje eliminado.' });
    }
    return error;
  }, [deleting, threadDelete]);
  useEffect(() => {
    if (!editNotice) return;
    const t = window.setTimeout(() => setEditNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [editNotice]);
  // The phone sheet offers the same actions, for MY messages only (same rule as the bubble).
  const sheetActions = mensajeHoja
    ? messageActions(
        { ...mensajeHoja, hasMedia: Boolean(mensajeHoja.media), isVoiceNote: isVoiceNoteMessage(mensajeHoja) },
        esHiloDirecto
          ? mensajeHoja.role === 'user'
          : mensajeHoja.author?.kind === 'user' && currentUserId !== undefined && String(mensajeHoja.author.id) === currentUserId
      )
    : { canEdit: false, canDelete: false };

  // REENVIAR un mensaje a una persona, un grupo o un proyecto (2026-11-17).
  const [reenviando, setReenviando] = useState<ChatMessageDto | null>(null);
  const [avisoReenvio, setAvisoReenvio] = useState<string | null>(null);
  const reenviar = useCallback((message: ChatMessageDto) => setReenviando(message), []);
  useEffect(() => {
    if (!avisoReenvio) return;
    const t = window.setTimeout(() => setAvisoReenvio(null), 4000);
    return () => window.clearTimeout(t);
  }, [avisoReenvio]);

  // El panel Emoji | Stickers | GIF vive en el compositor (botón al lado del
  // clip, 2026-10-20); aquí solo se envía.
  const enviarMediaHilo = thread.sendMedia;
  const enviarMedia = useCallback(
    async (media: MediaParaEnviar) => {
      usuarioMovioRef.current = false;
      stickToBottomRef.current = true;
      const pinTurn = shouldPinTurn();
      turnoActivoRef.current = pinTurn;
      turnoDesdeRef.current = pinTurn
        ? (contenidoRef.current?.querySelectorAll('.chat-bubble--user').length ?? 0)
        : 0;
      setStickToBottom(true);
      const enviado = await enviarMediaHilo(media, cita);
      if (enviado) setCita(null);
    },
    [enviarMediaHilo, cita, shouldPinTurn]
  );
  const enviarMediaCompositor = useCallback((media: MediaParaEnviar) => void enviarMedia(media), [enviarMedia]);

  /** Solo reaccionamos si lo que se arrastra son ARCHIVOS (no texto ni enlaces). */
  const dragTraeArchivos = (event: React.DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files');

  const onDragEnter = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      if (composerDisabled || !dragTraeArchivos(event)) return;
      event.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    },
    [composerDisabled]
  );

  const onDragOver = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      if (composerDisabled || !dragTraeArchivos(event)) return;
      // Sin este preventDefault el navegador ABRE el archivo en una pestaña
      // en vez de dejarnos soltarlo.
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    },
    [composerDisabled]
  );

  const onDragLeave = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!dragTraeArchivos(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }, []);

  /**
   * Pegar con el foco en cualquier parte de la conversación, no solo en la
   * caja de texto: uno toma la captura, hace clic en el chat y pega.
   *
   * Si el pegado ya lo atendió el compositor (el foco estaba en la caja), ese
   * manejador llamó a `preventDefault` y aquí no se hace nada: si no, la misma
   * imagen entraría dos veces.
   */
  const onPaste = useCallback(
    (event: React.ClipboardEvent<HTMLDivElement>) => {
      if (composerDisabled || event.defaultPrevented) return;
      const pegados = Array.from(event.clipboardData?.files ?? []);
      if (pegados.length === 0) return;
      event.preventDefault();
      composerRef.current?.addFiles(pegados);
    },
    [composerDisabled]
  );

  const onDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      dragDepth.current = 0;
      setDragging(false);
      if (composerDisabled || !dragTraeArchivos(event)) return;
      event.preventDefault();
      const soltados = Array.from(event.dataTransfer.files ?? []);
      if (soltados.length === 0) return;
      composerRef.current?.addFiles(soltados);
    },
    [composerDisabled]
  );

  const onScrollPositionChange = ({ y }: { x: number; y: number }) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const distanceToBottom = viewport.scrollHeight - viewport.clientHeight - y;
    const previousTop = lastTopRef.current;
    lastTopRef.current = y;
    // Mientras el usuario no haya tocado el scroll de este hilo, se sigue
    // pegado al fondo: los eventos de scroll que produce el propio reacomodo
    // (contenido que crece, teclado, ajustes programáticos) no cuentan como
    // "el usuario subió a leer".
    const byPerson =
      usuarioMovioRef.current &&
      (pointerHeldRef.current || usuarioInteractuando() || Date.now() - lastGestureRef.current < GESTURE_MS);
    // A long smooth scroll or a trackpad glide stays part of the same gesture.
    if (byPerson && y < previousTop) lastGestureRef.current = Date.now();
    const following = nextFollowing({
      following: stickToBottomRef.current,
      previousTop,
      top: y,
      distanceToBottom,
      byPerson,
    });
    // The ref changes in this same event: a re-anchor already queued in a rAF
    // runs before React renders, and it used to undo the scroll of the person.
    stickToBottomRef.current = following;
    setStickToBottom(following);
  };
  const marcarInteraccion = () => {
    usuarioMovioRef.current = true;
    lastGestureRef.current = Date.now();
  };
  // The scroll bar can be held still for a long time before it moves.
  const holdPointer = () => {
    marcarInteraccion();
    pointerHeldRef.current = true;
    const release = () => {
      pointerHeldRef.current = false;
      lastGestureRef.current = Date.now();
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
  };

  return (
    <AbrirAdjuntoContext.Provider value={abrirAdjunto}>
    <Box
      ref={raizRef}
      // Agent chats (direct and projects) use the Gemini message style:
      // own message in a neutral pill, the reply as plain text (msg 39133).
      className={`chat-thread${dragging ? ' chat-thread--dragging' : ''}${!enGrupo && !enPersonas ? ' chat-thread--agente' : ''}`}
      style={height ? { height } : undefined}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onPaste={onPaste}
    >
      {dragging && (
        <Box className='chat-thread__dropzone' aria-hidden>
          <Stack align='center' gap={4}>
            <IconUpload size={26} />
            <Text size='sm' fw={600}>
              Suelte los archivos aquí
            </Text>
            <Text size='xs' className='chat-text-muted'>
              Se adjuntan al mensaje; usted decide cuándo enviarlo.
            </Text>
          </Stack>
        </Box>
      )}
      {/* Under the glass header these bars float right below it (see
          .chat-thread__bars); their height goes to --chat-bars-height. */}
      <div ref={barsRef} className='chat-thread__bars'>
        {enPersonas && <AvisoPrivacidadPersonas />}
        {esHiloDirecto && !ocultarMetricas && <AgentMetricsBar metrics={thread.metrics} />}
      </div>
      <ScrollArea
        className='chat-thread__scroll'
        viewportRef={viewportRef}
        onScrollPositionChange={onScrollPositionChange}
        onWheel={marcarInteraccion}
        onTouchMove={marcarInteraccion}
        onKeyDown={marcarInteraccion}
        onPointerDown={holdPointer}
        offsetScrollbars
      >
        <Stack
          gap='sm'
          p='sm'
          ref={contenidoRef}
          className={`chat-thread__contenido${conFundido ? ' chat-thread__contenido--entra' : ''}`}
        >
          {thread.hasOlder && (
            <Center>
              <Button
                size='xs'
                variant='subtle'
                loading={thread.loadingOlder}
                leftSection={thread.olderFailed ? <IconAlertCircle size={16} /> : undefined}
                onClick={() => void thread.loadOlder()}
              >
                {thread.olderFailed ? OLDER_FAILED_TEXT : 'Ver mensajes anteriores'}
              </Button>
              {/* Always mounted: screen readers only announce changes inside a live region. */}
              <span className='sr-only' role='status' aria-live='polite'>
                {thread.olderFailed ? OLDER_FAILED_TEXT : ''}
              </span>
            </Center>
          )}

          {esperandoPrimerLote && mostrarEsqueleto && <EsqueletoHilo />}

          {!thread.loading && thread.messages.length === 0 && !thread.error && (
            <Center py='xl'>
              <Stack align='center' gap={6}>
                <IconMessage2 size={28} className='chat-empty__icon' />
                <Text size='sm' fw={600}>
                  Todavía no han hablado
                </Text>
                <Text size='xs' ta='center' className='chat-text-muted' maw={320}>
                  {enGrupo
                    ? 'Escriba para empezar. Los asistentes de este grupo responden solo cuando se los menciona con @.'
                    : enPersonas
                      ? `Escríbale a ${person?.name ?? 'esta persona'}. Solo ustedes dos ven esta conversación, además de la auditoría del área de Sistemas.`
                      : enProyecto
                        ? `Escríbale a ${agent?.displayName ?? 'el asistente'}. En este hilo trabaja solo con las instrucciones y los archivos de ${project?.name ?? 'el proyecto'}, aparte de sus demás conversaciones. Los miembros del proyecto ven todo lo que se escriba aquí.`
                        : agent?.description ||
                      `Escríbale a ${agent?.displayName ?? 'el asistente'} para empezar la conversación.`}
                </Text>
              </Stack>
            </Center>
          )}

          <ReportNoticesProvider enabled={thread.reportNotices} idConversation={esHiloDirecto ? idHiloAbierto ?? null : null} messages={esHiloDirecto ? drawnMessages : NO_MESSAGES}>
          <ChatUiActionsProvider value={chatUiActions}>
          {drawnMessages.map((message, index) => {
            const accion = message.role === 'agent' ? accionesCorreo.porMensaje.get(message.id) : undefined;
            if (accion) {
              return (
                <Group key={message.id} id={`msg-${message.id}`} align='flex-start' gap='xs' wrap='nowrap'>
                  <Box style={{ flexShrink: 0 }}>
                    <AgentAvatar code={agent?.code ?? ''} displayName={agent?.displayName ?? accion.agente} avatarUrl={agent?.avatarUrl ?? null} size={28} showStatus={false} withTooltip={false} />
                  </Box>
                  <TarjetaAccionCorreo accion={accion} onCambio={() => void accionesCorreo.refrescar()} />
                </Group>
              );
            }
            return (
              <Fragment key={message.id}>
                <MessageBubble
                  message={message}
                  agent={agent}
                  currentUserId={currentUserId}
                  porAutor={!esHiloDirecto}
                  groupPosition={positions[index]}
                  nueva={yaEstaban.current ? !yaEstaban.current.has(message.id) : false}
                  onCitar={citar}
                  onIrAlCitado={irAlMensaje}
                  onReaccionar={soloLectura ? undefined : reaccionar}
                  onAbrirHoja={abrirHoja}
                  onReenviar={idHiloAbierto ? reenviar : undefined}
                  editing={editingId === message.id}
                  onEditMessage={soloLectura ? undefined : startEdit}
                  onDeleteMessage={soloLectura ? undefined : askDelete}
                  onSaveEdit={saveEdit}
                  onCancelEdit={cancelEdit}
                />
                {message.role === 'user' && <SentReports idMessage={message.id} />}
              </Fragment>
            );
          })}
          </ChatUiActionsProvider>

          {/* What the agent is doing lives ONLY in the working panel above the composer
              (2026-12-04, Nicolás msg 47334): the thread keeps just the chat bubbles. */}

          {/* El aviso de "nadie ha contestado" NO va en los grupos: allí un
              mensaje sin menciones no espera respuesta de nadie, así que el
              aviso sería una falsa alarma en el caso más común. */}
          {esHiloDirecto && agent && (
            <SinRespuesta
              agent={agent}
              messages={thread.messages}
              status={thread.status}
            />
          )}
          </ReportNoticesProvider>
          {/* Empty space under the last turn (see ajustarTurno). The negative
              margin cancels the Stack gap so it costs nothing when empty. */}
          <div
            ref={espaciadorRef}
            className='chat-thread__espaciador-turno'
            aria-hidden
            style={{ height: 0, marginTop: 'calc(-1 * var(--stack-gap, 12px))', flexShrink: 0 }}
          />
        </Stack>
      </ScrollArea>

      {!enPersonas && (
        <SubagentesAnclados
          enGrupo={enGrupo}
          status={thread.status}
          statuses={thread.statuses}
          idAgentPrincipal={enProyecto && agent ? agent.idAgent : null}
        />
      )}

      {thread.error && (
        <Alert
          icon={<IconAlertCircle size={16} />}
          color='red'
          radius='md'
          mx='sm'
          mb='xs'
          py={6}
        >
          <Text size='xs'>{thread.error}</Text>
        </Alert>
      )}

      {/* Questions of other agents that this person must authorize. */}
      {esHiloDirecto && agent && active && <TalkCards key={agent.code} agentCode={agent.code} />}

      {readOnlyNotice ? (
        <Box className='chat-thread__composer'>
          <Alert icon={<IconLock size={16} />} color='gray' radius='md' py={8} data-testid='chat-solo-lectura'>
            <Text size='xs'>{readOnlyNotice}</Text>
          </Alert>
        </Box>
      ) : (
      <Box className='chat-thread__composer' ref={composerBoxRef}>
        {enProyecto && project?.agentNote ? (
          <Alert icon={<IconInfoCircle size={16} />} color='yellow' radius='md' py={6} mb={6} data-testid='chat-sin-asistente'>
            <Text size='xs'>{project.agentNote}</Text>
          </Alert>
        ) : null}
        {(esHiloDirecto || enProyecto) && idHiloAbierto !== null ? (
          <MeetingRecorder
            key={idHiloAbierto}
            conversationId={idHiloAbierto}
            onScreen={active}
            returnHref={esHiloDirecto && agent?.code && !isAgentAppPath(window.location.pathname) ? `/process/chat?agent=${encodeURIComponent(agent.code)}` : undefined}
          />
        ) : null}
        <ChatComposer
          voiceConversationId={!enProyecto && hasVoice(agent?.code) ? thread.conversation?.id : undefined}
          ref={composerRef}
          onSend={alEnviar}
          cita={cita}
          onQuitarCita={quitarCita}
          draftKey={claveBorrador}
          sending={thread.sending}
          disabled={composerDisabled}
          placeholder={
            enGrupo
              ? `Escriba en ${group?.title ?? 'el grupo'}…  (mencione con @)`
              : enPersonas
                ? `Escríbale a ${person?.name ?? 'esta persona'}…`
                : enProyecto
                  ? project?.agentNote
                    ? `Escríbale a ${agent?.displayName ?? 'el asistente'} (solo en esta conversación)… (con @ menciona a una persona)`
                    : project?.mencionables && project.mencionables.length > 0
                    ? `Escríbale a ${agent?.displayName ?? 'el asistente'}… (con @ menciona a otro asistente o a una persona del proyecto)`
                    : `Escríbale a ${agent?.displayName ?? 'el asistente'} en ${project?.name ?? 'el proyecto'}…`
                  : `Escríbale a ${agent?.displayName ?? 'el asistente'}…`
          }
          menciones={menciones}
          onEnviarMedia={soloLectura ? undefined : enviarMediaCompositor}
        />
      </Box>
      )}

      <HojaMensaje
        mensaje={mensajeHoja}
        onCerrar={() => setIdHoja(null)}
        onReaccionar={reaccionar}
        onCitar={soloLectura ? undefined : citar}
        onReenviar={idHiloAbierto ? reenviar : undefined}
        puedeReaccionar={!soloLectura}
        onEditMessage={!soloLectura && sheetActions.canEdit ? startEdit : undefined}
        onDeleteMessage={!soloLectura && sheetActions.canDelete ? askDelete : undefined}
      />
      <DeleteMessageModal
        opened={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
      />
      {editNotice && (
        <Alert
          color={editNotice.color}
          variant='filled'
          role='status'
          withCloseButton
          onClose={() => setEditNotice(null)}
          className='chat-aviso-reenvio'
          data-testid='chat-aviso-edicion-resultado'
        >
          {editNotice.text}
        </Alert>
      )}
      {reenviando && idHiloAbierto && (
        <ReenviarModal
          titulo='Reenviar mensaje'
          url={`/api/chat/conversations/${idHiloAbierto}/messages/${reenviando.id}/reenviar`}
          onClose={() => setReenviando(null)}
          onListo={(elegido) => {
            setReenviando(null);
            setAvisoReenvio(avisoMensajeReenviado(elegido));
          }}
        />
      )}
      {avisoReenvio && (
        <Alert
          color='green'
          variant='filled'
          role='status'
          withCloseButton
          onClose={() => setAvisoReenvio(null)}
          className='chat-aviso-reenvio'
          data-testid='chat-aviso-reenvio'
        >
          {avisoReenvio}
        </Alert>
      )}
      {visorAdjuntos && (
        <ChatAttachmentViewer
          adjuntos={visorAdjuntos.lista}
          indice={visorAdjuntos.indice}
          onIndice={(indice) => setVisorAdjuntos((v) => (v ? { ...v, indice } : v))}
          onClose={() => setVisorAdjuntos(null)}
        />
      )}
    </Box>
    </AbrirAdjuntoContext.Provider>
  );
}
