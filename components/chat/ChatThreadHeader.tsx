'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
 *
 * Auto-hide (2026-12-07, Juan): it slides away while the user scrolls UP the
 * thread (older messages) and comes back on scroll down, when the pointer nears
 * the top edge, or while `pinned` (the agent is working, so its ring stays in sight).
 * Only user scrolling counts (wheel, touch, keys, scrollbar drag): the automatic
 * jump to the newest message never hides it.
 */
const SCROLL_THRESHOLD = 8;
const USER_INPUT_WINDOW_MS = 700;
export default function ChatThreadHeader({
  avatar,
  title,
  subtitle,
  left,
  right,
  below,
  compact = false,
  pinned = false,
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
  /** Keep it visible even while scrolling down (e.g. the agent is working). */
  pinned?: boolean;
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

  const [scrolledAway, setScrolledAway] = useState(false);
  const hidden = scrolledAway && !pinned;

  // Watch the thread's scroll viewport. Scroll events do not bubble, so listen in
  // the capture phase on the container: it also catches a viewport mounted later.
  useEffect(() => {
    const root = rootRef.current;
    const container = root?.parentElement;
    if (!root || !container) return;
    let lastTop = 0;
    let lastHeight = 0;
    let lastUserInput = 0;
    const markInput = () => {
      lastUserInput = Date.now();
    };
    // A menu open from the header or keyboard focus inside it keeps it in place.
    const busy = () => root.contains(document.activeElement) || !!root.querySelector('[aria-expanded="true"]');
    const onScroll = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest?.('.chat-thread__scroll') || !target.classList.contains('mantine-ScrollArea-viewport')) return;
      const top = target.scrollTop;
      const delta = top - lastTop;
      lastTop = top;
      // The thread got taller or shorter (a panel over the composer opened or closed): the browser moved
      // the scroll, not the person. Hiding here left a phone without the back button.
      const resized = target.clientHeight !== lastHeight;
      lastHeight = target.clientHeight;
      if (resized) return;
      if (Date.now() - lastUserInput > USER_INPUT_WINDOW_MS || Math.abs(delta) < SCROLL_THRESHOLD) return;
      // Juan (2026-12-07): scrolling UP (reading older messages) hides it;
      // scrolling DOWN (back toward the newest) brings it back.
      if (delta < 0 && !busy()) setScrolledAway(true);
      else if (delta > 0) setScrolledAway(false);
    };
    // Pointer near the top edge brings it back (desktop).
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      if (event.clientY - container.getBoundingClientRect().top < Math.max(56, root.offsetHeight * 0.6)) setScrolledAway(false);
    };
    const opts = { capture: true, passive: true } as const;
    container.addEventListener('scroll', onScroll, opts);
    container.addEventListener('wheel', markInput, opts);
    container.addEventListener('touchmove', markInput, opts);
    container.addEventListener('keydown', markInput, opts);
    container.addEventListener('pointerdown', markInput, opts);
    container.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      container.removeEventListener('scroll', onScroll, opts);
      container.removeEventListener('wheel', markInput, opts);
      container.removeEventListener('touchmove', markInput, opts);
      container.removeEventListener('keydown', markInput, opts);
      container.removeEventListener('pointerdown', markInput, opts);
      container.removeEventListener('pointermove', onPointerMove);
    };
  }, []);

  // The bars under the header (notice, metrics) follow it up.
  useLayoutEffect(() => {
    const container = rootRef.current?.parentElement;
    if (!container) return;
    if (hidden) container.setAttribute('data-chat-header-hidden', 'true');
    else container.removeAttribute('data-chat-header-hidden');
    return () => container.removeAttribute('data-chat-header-hidden');
  }, [hidden]);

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
      data-hidden={hidden ? 'true' : undefined}
      inert={hidden}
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
