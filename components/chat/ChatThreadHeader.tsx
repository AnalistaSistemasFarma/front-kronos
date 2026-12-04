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
 * as `--chat-header-offset` on the thread container. The message list uses that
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
  /** Line under the name: activity ("Pensando…") or context; never an idle status. */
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
  const rootRef = useRef<HTMLDivElement>(null);

  // Publish the header height on the thread container (the positioned parent).
  useLayoutEffect(() => {
    const root = rootRef.current;
    const container = root?.parentElement;
    if (!root || !container) return;
    const publish = () => {
      container.style.setProperty('--chat-header-offset', `${Math.ceil(root.offsetHeight)}px`);
    };
    publish();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(publish);
    observer.observe(root);
    return () => {
      observer.disconnect();
      container.style.removeProperty('--chat-header-offset');
    };
  }, []);

  const labels = (
    <>
      <span className='chat-glass-header__name'>{title}</span>
      {subtitle ? <span className='chat-glass-header__status'>{subtitle}</span> : null}
    </>
  );

  // Name only (no line under it): a slimmer, evenly padded pill.
  const pillClass = `chat-glass-header__pill chat-glass${subtitle ? '' : ' chat-glass-header__pill--single'}`;

  return (
    <div
      ref={rootRef}
      className={`chat-glass-header${compact ? ' chat-glass-header--compact' : ''}`}
      data-testid={testId}
    >
      <div className='chat-glass-header__backdrop' aria-hidden />
      <div className='chat-glass-header__row'>
        <div className='chat-glass-header__side chat-glass-header__side--left'>{left}</div>
        {/* The avatar repeats the pill's action for the pointer; the keyboard
            and screen readers use the pill, which carries the label. */}
        <div
          className={`chat-glass-header__avatar${onIdentityClick ? ' chat-glass-header__avatar--action' : ''}`}
          onClick={onIdentityClick}
          aria-hidden={onIdentityClick ? true : undefined}
        >
          {avatar}
        </div>
        <div className='chat-glass-header__side chat-glass-header__side--right'>{right}</div>
        {onIdentityClick ? (
          <UnstyledButton
            className={pillClass}
            onClick={onIdentityClick}
            aria-label={identityLabel}
          >
            {labels}
          </UnstyledButton>
        ) : (
          <div className={pillClass}>{labels}</div>
        )}
      </div>
      {below ? <div className='chat-glass-header__below'>{below}</div> : null}
    </div>
  );
}
