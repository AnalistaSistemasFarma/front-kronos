'use client';

import { useEffect, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { IconCheck, IconThumbDown, IconThumbUp, IconX } from '@tabler/icons-react';
import { StillCelebration } from '../../../../components/ui/StillCelebration';
import styles from './authorization.module.css';

export type ActionHudState =
  | null
  | {
      phase: 'loading';
      tone: 'ok' | 'reject' | 'info';
      title: string;
      subtitle: string;
    }
  | {
      phase: 'done';
      tone: 'ok' | 'reject';
      title: string;
      subtitle: string;
      meta?: string;
      durationMs?: number;
      /** An authorization that throws the emojis of the person. */
      celebrated?: boolean;
    };

const SPARK_CONFIG = [
  { deg: 0, dist: 50, size: 7, delay: 120 },
  { deg: 40, dist: 44, size: 5, delay: 160 },
  { deg: 85, dist: 52, size: 6, delay: 130 },
  { deg: 130, dist: 46, size: 5, delay: 170 },
  { deg: 175, dist: 50, size: 7, delay: 140 },
  { deg: 220, dist: 44, size: 5, delay: 180 },
  { deg: 265, dist: 52, size: 6, delay: 135 },
  { deg: 315, dist: 48, size: 6, delay: 155 },
];

interface Props {
  hud: ActionHudState;
  onDismiss?: () => void;
}

/**
 * Frosted iOS / macOS style pop-up that celebrates an approval or confirms a
 * rejection with an animated thumb (up / down), radial sparks, a small
 * confirmation badge and an auto-close bar.
 */
export default function ActionFeedbackHud({ hud, onDismiss }: Props) {
  useEffect(() => {
    if (!hud || hud.phase !== 'done' || !onDismiss) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hud, onDismiss]);

  if (!hud || typeof document === 'undefined') return null;

  const toneClass =
    hud.tone === 'ok'
      ? styles.hudToneOk
      : hud.tone === 'reject'
        ? styles.hudToneReject
        : styles.hudToneInfo;

  const canDismiss = hud.phase === 'done' && Boolean(onDismiss);
  const durationMs = hud.phase === 'done' ? (hud.durationMs ?? 2100) : 0;

  return createPortal(
    <div
      className={styles.hudBackdrop}
      role='status'
      aria-live='polite'
      onClick={canDismiss ? onDismiss : undefined}
    >
      <div
        className={`${styles.hudCard} ${toneClass}`}
        onClick={(e) => {
          if (canDismiss) onDismiss?.();
          else e.stopPropagation();
        }}
      >
        {hud.phase === 'done' && <span className={styles.hudSheen} aria-hidden />}

        <div className={styles.hudIconStage} aria-hidden>
          {hud.phase === 'done' && (
            <>
              <span className={styles.hudRipple} />
              <span className={styles.hudRippleDelayed} />
            </>
          )}
          {hud.phase === 'done' &&
            hud.tone === 'ok' &&
            SPARK_CONFIG.map((s) => (
              <span
                key={s.deg}
                className={styles.hudSpark}
                style={
                  {
                    '--deg': `${s.deg}deg`,
                    '--dist': `${s.dist}px`,
                    '--size': `${s.size}px`,
                    animationDelay: `${s.delay}ms`,
                  } as CSSProperties
                }
              />
            ))}

          <div className={styles.hudCircleBg}>
            {hud.phase === 'loading' ? (
              <span className={styles.hudSpinnerRing} />
            ) : hud.tone === 'ok' ? (
              <span className={styles.hudThumbUp}>
                <IconThumbUp size={40} stroke={2} />
              </span>
            ) : (
              <span className={styles.hudThumbDown}>
                <IconThumbDown size={40} stroke={2} />
              </span>
            )}
          </div>

          {hud.phase === 'done' && (
            <span className={styles.hudCornerBadge}>
              {hud.tone === 'ok' ? (
                <IconCheck size={14} stroke={3} />
              ) : (
                <IconX size={14} stroke={3} />
              )}
            </span>
          )}
        </div>

        <p className={styles.hudTitle}>{hud.title}</p>
        <p className={styles.hudSubtitle}>{hud.subtitle}</p>
        {hud.phase === 'done' && hud.celebrated ? <StillCelebration action='authorization' /> : null}
        {hud.phase === 'done' && hud.meta ? (
          <span className={styles.hudMetaPill}>{hud.meta}</span>
        ) : null}

        {hud.phase === 'done' && durationMs > 0 ? (
          <div className={styles.hudTimerTrack} aria-hidden>
            <span
              className={styles.hudTimerBar}
              style={{ animationDuration: `${durationMs}ms` }}
            />
          </div>
        ) : null}
      </div>
    </div>,
    document.body
  );
}
