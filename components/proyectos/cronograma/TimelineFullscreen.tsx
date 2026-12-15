'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ActionIcon, Button, MantineThemeProvider, Text, Tooltip } from '@mantine/core';
import { IconMaximize, IconMinimize } from '@tabler/icons-react';
import {
  enterFullscreen,
  exitFullscreen,
  nativeFullscreenElement,
  overlayClosesOnKey,
  type FullscreenMode,
} from '../../../lib/proyectos/timeline-fullscreen';
import css from './cronograma.module.css';

/**
 * "Pantalla completa" of the project timelines (2026-12-10): the portfolio timeline and the
 * schedule of one project. The frame wraps the toolbar (zoom, filters) and the chart, so both stay
 * visible in full screen; the chart takes the rest of the viewport with its own scroll and sticky
 * headers. Native Fullscreen API when the browser allows it on a non-video element; otherwise a
 * fixed full-viewport overlay (Safari on iPhone). Logic: lib/proyectos/timeline-fullscreen.ts.
 */
export interface TimelineFullscreenState {
  ref: RefObject<HTMLDivElement | null>;
  mode: FullscreenMode | null;
  active: boolean;
  enter: () => Promise<void>;
  exit: () => Promise<void>;
  toggle: () => Promise<void>;
}

export function useTimelineFullscreen(): TimelineFullscreenState {
  const ref = useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<FullscreenMode | null>(null);

  // Native full screen left by ESC or by the browser: back to normal.
  useEffect(() => {
    const onChange = () => {
      if (!nativeFullscreenElement(document)) setMode((m) => (m === 'native' ? null : m));
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, []);

  // Overlay: ESC closes it and the page behind does not scroll.
  useEffect(() => {
    if (mode !== 'overlay') return;
    const onKey = (e: KeyboardEvent) => {
      if (overlayClosesOnKey(e, document.querySelector('[role="dialog"][aria-modal="true"]') !== null)) setMode(null);
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [mode]);

  const enter = useCallback(async () => {
    const el = ref.current;
    if (!el) return;
    setMode(await enterFullscreen(document, el));
  }, []);
  const exit = useCallback(async () => {
    await exitFullscreen(document);
    setMode(null);
  }, []);
  const toggle = useCallback(() => (mode ? exit() : enter()), [mode, enter, exit]);

  return { ref, mode, active: mode !== null, enter, exit, toggle };
}

/** Toolbar button. Compact = icon only (phone). */
export function FullscreenButton({ fs, compact, testId }: { fs: Pick<TimelineFullscreenState, 'active' | 'toggle'>; compact?: boolean; testId: string }) {
  const label = fs.active ? 'Salir de pantalla completa' : 'Pantalla completa';
  const icon = fs.active ? <IconMinimize size={18} /> : <IconMaximize size={18} />;
  return compact ? (
    <Tooltip label={label} withArrow>
      <ActionIcon variant='default' size={36} radius='md' onClick={() => void fs.toggle()} aria-label={label} aria-pressed={fs.active} data-testid={testId}>
        {icon}
      </ActionIcon>
    </Tooltip>
  ) : (
    <Button variant='default' leftSection={icon} onClick={() => void fs.toggle()} aria-pressed={fs.active} data-testid={testId}>
      {label}
    </Button>
  );
}

/**
 * The container that goes full screen. While active it shows a header with the title and the exit
 * button, and every Mantine portal (tooltips, dropdowns, modals) renders INSIDE it, because the
 * browser only shows the full-screen element.
 */
export function TimelineFrame({
  fs,
  title,
  testId,
  children,
}: {
  fs: Pick<TimelineFullscreenState, 'ref' | 'mode' | 'active' | 'exit'>;
  title: string;
  testId: string;
  children: ReactNode;
}) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => setTarget(fs.active ? fs.ref.current : null), [fs.active, fs.ref]);
  // Always the same provider (only its theme changes), so toggling does not remount the chart.
  const theme = useMemo(() => ({ components: target ? { Portal: { defaultProps: { target } } } : {} }), [target]);
  return (
    <div
      ref={fs.ref}
      className={css.fullscreenFrame}
      data-fullscreen={fs.mode ?? undefined}
      role={fs.active ? 'region' : undefined}
      aria-label={fs.active ? `${title} (pantalla completa)` : undefined}
      data-testid={testId}
    >
      {fs.active && (
        <div className={css.fullscreenHeader}>
          <Text fw={700} truncate style={{ minWidth: 0, flex: 1 }}>
            {title}
          </Text>
          <Button variant='default' size='sm' leftSection={<IconMinimize size={16} />} onClick={() => void fs.exit()} data-testid={`${testId}-salir`}>
            Salir{fs.mode === 'native' ? ' (Esc)' : ''}
          </Button>
        </div>
      )}
      <MantineThemeProvider theme={theme}>{children}</MantineThemeProvider>
    </div>
  );
}
