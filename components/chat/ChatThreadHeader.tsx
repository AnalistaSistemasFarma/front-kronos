'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';

/**
 * Floating "glass" header of a chat thread (2026-12-04, Nicolás msgs 46133/46134:
 * the look of a ChatGPT-style mobile app). There is no solid bar: the messages
 * scroll BEHIND it, blurred and faded by a gradient, and on top float a large
 * centered avatar, the name in a translucent pill and round glass buttons on
 * both sides.
 *
 * It is absolutely positioned over the thread, so it publishes its own height
 * as `--chat-tapa-superior` on the thread container. The message list uses that
 * variable as top padding, so the first message is never hidden.
 *
 * Design only: every action is the same node the old header rendered.
 */
export default function ChatThreadHeader({
  avatar,
  title,
  subtitle,
  left,
  right,
  below,
  compact = false,
  onIdentityClick,
  identityLabel,
  testId,
}: {
  /** The face of the thread (agent, person, group icon or project logo). */
  avatar: ReactNode;
  title: ReactNode;
  /** Status line under the name ("Disponible", "Escribiendo…", ...). */
  subtitle?: ReactNode;
  /** Buttons on the left (back). */
  left?: ReactNode;
  /** Buttons on the right (actions, ⋯ menu). */
  right?: ReactNode;
  /** Optional row under the identity (the phone tools row, the meter). */
  below?: ReactNode;
  /** Desktop: smaller avatar and buttons, still centered. */
  compact?: boolean;
  /** When set, the avatar and the pill open the detail (agent threads). */
  onIdentityClick?: () => void;
  identityLabel?: string;
  testId?: string;
}) {
  const raizRef = useRef<HTMLDivElement>(null);

  // Publish the header height on the thread container (the positioned parent).
  useLayoutEffect(() => {
    const raiz = raizRef.current;
    const contenedor = raiz?.parentElement;
    if (!raiz || !contenedor) return;
    const publicar = () => {
      contenedor.style.setProperty('--chat-tapa-superior', `${Math.ceil(raiz.offsetHeight)}px`);
    };
    publicar();
    if (typeof ResizeObserver === 'undefined') return;
    const observador = new ResizeObserver(publicar);
    observador.observe(raiz);
    return () => {
      observador.disconnect();
      contenedor.style.removeProperty('--chat-tapa-superior');
    };
  }, []);

  const textos = (
    <>
      <span className='chat-cabecera__nombre'>{title}</span>
      {subtitle ? <span className='chat-cabecera__estado'>{subtitle}</span> : null}
    </>
  );

  return (
    <div
      ref={raizRef}
      className={`chat-cabecera${compact ? ' chat-cabecera--compacta' : ''}`}
      data-testid={testId}
    >
      <div className='chat-cabecera__fondo' aria-hidden />
      <div className='chat-cabecera__fila'>
        <div className='chat-cabecera__lado chat-cabecera__lado--izquierdo'>{left}</div>
        {/* The avatar repeats the pill's action for the pointer; the keyboard
            and screen readers use the pill, which carries the label. */}
        <div
          className={`chat-cabecera__avatar${onIdentityClick ? ' chat-cabecera__avatar--accion' : ''}`}
          onClick={onIdentityClick}
          aria-hidden={onIdentityClick ? true : undefined}
        >
          {avatar}
        </div>
        <div className='chat-cabecera__lado chat-cabecera__lado--derecho'>{right}</div>
        {onIdentityClick ? (
          <UnstyledButton
            className='chat-cabecera__pildora chat-cabecera__vidrio'
            onClick={onIdentityClick}
            aria-label={identityLabel}
          >
            {textos}
          </UnstyledButton>
        ) : (
          <div className='chat-cabecera__pildora chat-cabecera__vidrio'>{textos}</div>
        )}
      </div>
      {below ? <div className='chat-cabecera__debajo'>{below}</div> : null}
    </div>
  );
}
