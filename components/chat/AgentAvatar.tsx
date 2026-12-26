'use client';

import { Avatar, Tooltip } from '@mantine/core';
import { IconMessageCircle, IconPencil, IconSearch, IconVolume } from '@tabler/icons-react';
import { AVATAR_STATE_LABEL, avatarStateFromStatus, avatarUrlWithState, type AvatarState } from '../../lib/avatar/agent-states';
import { isNotionAvatarUrl } from '../../lib/avatar/urls';
import { agentGratefulPlay, gratefulAvatarUrl, useAgentGrateful } from '../../lib/chat/agent-grateful';
import { thumbsUpSvg } from '../../lib/avatar/thumbs-up';
import { useAgentSpeaking } from '../../lib/chat/agent-speaking';
import {
  agentAvatarSrc,
  agentColor,
  agentInitials,
  describeAgentStatus,
  type ChatStatusDto,
} from '../../lib/chat/client';

/**
 * Avatar de un agente con sus dos señales:
 *
 *   - CONTADOR de mensajes sin leer, arriba a la derecha.
 *   - PUNTO DE ESTADO (trabajando / disponible). Es lo que evita que el chat
 *     parezca congelado mientras el agente piensa.
 *
 * `avatar_url` viene NULL para todos los agentes sembrados hoy, así que el
 * camino normal es el avatar por INICIAL, con un color estable derivado del
 * `code` para que cada agente se distinga de un vistazo.
 */
export default function AgentAvatar({
  code,
  displayName,
  avatarUrl,
  avatarVersion = null,
  unread = 0,
  status = null,
  size = 34,
  showStatus = true,
  withTooltip = true,
  working = false,
  state: forcedState,
}: {
  code: string;
  displayName: string;
  avatarUrl: string | null;
  /** Photo uploaded from the UI. When present, it wins over `avatarUrl`. */
  avatarVersion?: number | null;
  unread?: number;
  status?: ChatStatusDto | null;
  size?: number;
  showStatus?: boolean;
  withTooltip?: boolean;
  /**
   * El agente está atendiendo un turno CON QUIEN SEA. Pinta un aro alrededor
   * del avatar. Es una señal global, a diferencia del punto de estado, que
   * habla del hilo de quien mira.
   */
  working?: boolean;
  /**
   * Avatar VERSION (2026-12-04): thinking, writing, analyzing, speaking, grateful. When
   * not given it comes from the thread `status` (or `working`), and speaking
   * from the voice note or the voice call (lib/chat/agent-speaking).
   */
  state?: AvatarState;
}) {
  const view = describeAgentStatus(status);
  const speaking = useAgentSpeaking(code);
  // Thanked a moment ago (lib/chat/agent-grateful): ~3 s of the grateful
  // gesture, then back to its state (thinking, if it started working).
  const grateful = useAgentGrateful(code);
  const state: AvatarState =
    forcedState ??
    (speaking ? 'speaking' : grateful ? 'grateful' : view.busy ? avatarStateFromStatus(status) : working ? 'thinking' : 'idle');

  // Notion-style avatar: the drawn version of the state. Uploaded photo: the
  // same photo with an animated badge of the state on top.
  const src = agentAvatarSrc({ code, avatarUrl, avatarVersion });
  const drawn = isNotionAvatarUrl(src);
  // A fresh image per «gracias», so its entry/hold/exit animation restarts.
  const play = state === 'grateful' && drawn ? agentGratefulPlay(code) : null;
  const stateSrc = (play && gratefulAvatarUrl(src, play)) || (src ? avatarUrlWithState(src, state) : undefined);
  const avatar = (
    <Avatar
      src={stateSrc}
      alt={displayName}
      size={size}
      radius='xl'
      color={agentColor(code)}
      variant='filled'
    >
      {agentInitials(displayName)}
    </Avatar>
  );

  /*
   * DOS MARCAS CON POSICIÓN EXPLÍCITA, no `Indicator` anidados.
   *
   * Antes eran dos `Indicator` de Mantine, uno dentro del otro, confiando en
   * que "bottom-end" y "top-end" nunca se pisaran. Nicolás mandó un
   * acercamiento donde el contador quedaba tapado —"el 1 se ve detrás del
   * circulito de estado"— y las esquinas opuestas dejaron de ser garantía.
   *
   * Con un contenedor relativo y dos elementos absolutos el resultado no
   * depende de cómo Mantine resuelva el anidamiento: el punto de estado va
   * ABAJO A LA DERECHA, el contador ARRIBA A LA DERECHA y por encima
   * (`z-index`), y los dos llevan un borde del color del fondo para que se
   * separen del avatar y entre sí.
   */
  const puntoTamano = Math.max(9, Math.round(size * 0.28));
  // El aro sale con la señal GLOBAL (`working`) o, si no la mandan, con el
  // estado del hilo. Así funciona igual en la barra —donde sí hay señal
  // global— y en las pantallas que todavía solo conocen su conversación.
  const conAro = working || view.busy;
  const marcas = (
    <div className='agent-avatar' style={{ width: size, height: size }}>
      {avatar}

      {/* Va DESPUÉS del avatar y sin capturar el puntero: es decoración
          encima, no un elemento con el que se interactúe. */}
      {conAro && <span className='agent-avatar__aro' aria-hidden='true' />}

      {state !== 'idle' && !drawn && (
        <span
          className={`agent-avatar__state agent-avatar__state--${state}`}
          style={{ width: Math.max(12, Math.round(size * 0.46)), height: Math.max(12, Math.round(size * 0.46)) }}
          role='img'
          aria-label={AVATAR_STATE_LABEL[state]}
        >
          {state === 'grateful' ? (
            <span className='agent-avatar__thumb' dangerouslySetInnerHTML={{ __html: THUMB_BADGE }} />
          ) : (
            <StateIcon state={state} size={Math.max(8, Math.round(size * 0.3))} />
          )}
        </span>
      )}

      {showStatus && (
        <span
          className='agent-avatar__estado'
          data-available={!status || status.state === 'idle' || undefined}
          style={{
            width: puntoTamano,
            height: puntoTamano,
            backgroundColor: `var(--mantine-color-${view.color}-filled)`,
          }}
          role='img'
          aria-label={`Estado: ${view.label}`}
        />
      )}

      {unread > 0 && (
        <span
          className='agent-avatar__contador'
          aria-label={`${unread} mensajes sin leer`}
        >
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </div>
  );

  if (!withTooltip) return marcas;

  const tooltip =
    unread > 0
      ? `${displayName} · ${unread} sin leer · ${view.label}`
      : `${displayName} · ${view.label}`;

  return (
    <Tooltip label={tooltip} withArrow position='bottom'>
      <div style={{ display: 'inline-flex' }}>{marcas}</div>
    </Tooltip>
  );
}

/** The line thumbs-up (lib/avatar/thumbs-up.ts): static markup, no user data. */
const THUMB_BADGE = thumbsUpSvg();

function StateIcon({ state, size }: { state: AvatarState; size: number }) {
  if (state === 'writing') return <IconPencil size={size} stroke={2.4} />;
  if (state === 'analyzing') return <IconSearch size={size} stroke={2.4} />;
  if (state === 'speaking') return <IconVolume size={size} stroke={2.4} />;
  return <IconMessageCircle size={size} stroke={2.4} />;
}

