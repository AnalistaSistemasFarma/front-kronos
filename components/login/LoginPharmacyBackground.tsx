'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { AppTheme } from '../../lib/theme/constants';
import s from './LoginPharmacyBackground.module.css';

/** Faint colors set on the SVG itself, so the shapes are never solid black without the stylesheet. */
const FALLBACK_FILL = 'rgba(126, 200, 239, 0.25)';
const FALLBACK_STROKE = 'rgba(126, 200, 239, 0.15)';

type Node = { x: number; y: number; r: number; delay: number };

/** Red molecular estilizada (alusiva a compuestos farmacéuticos) */
const MOLECULE_NODES: Node[] = [
  { x: 12, y: 22, r: 3.2, delay: 0 },
  { x: 22, y: 14, r: 2.8, delay: 0.4 },
  { x: 34, y: 20, r: 3.5, delay: 0.8 },
  { x: 48, y: 12, r: 2.6, delay: 1.2 },
  { x: 62, y: 18, r: 3.3, delay: 0.2 },
  { x: 78, y: 14, r: 2.9, delay: 0.6 },
  { x: 88, y: 28, r: 3.1, delay: 1 },
  { x: 8, y: 42, r: 2.7, delay: 1.4 },
  { x: 18, y: 52, r: 3.4, delay: 0.3 },
  { x: 32, y: 46, r: 2.5, delay: 0.7 },
  { x: 46, y: 38, r: 4, delay: 0.1 },
  { x: 58, y: 44, r: 3, delay: 0.5 },
  { x: 72, y: 40, r: 2.8, delay: 0.9 },
  { x: 84, y: 48, r: 3.2, delay: 1.3 },
  { x: 26, y: 68, r: 2.6, delay: 0.15 },
  { x: 42, y: 62, r: 3.6, delay: 0.55 },
  { x: 56, y: 70, r: 2.9, delay: 0.95 },
  { x: 70, y: 64, r: 3.1, delay: 1.35 },
  { x: 52, y: 82, r: 2.7, delay: 0.25 },
  { x: 38, y: 88, r: 3, delay: 0.65 },
  { x: 64, y: 86, r: 2.5, delay: 1.05 },
];

const MOLECULE_EDGES: [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 5],
  [5, 6],
  [0, 7],
  [7, 8],
  [8, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [12, 13],
  [8, 14],
  [14, 15],
  [15, 16],
  [16, 17],
  [15, 18],
  [18, 19],
  [16, 20],
  [10, 15],
  [11, 16],
  [4, 12],
  [2, 9],
];

type LoginPharmacyBackgroundProps = {
  theme: AppTheme;
};

export default function LoginPharmacyBackground({ theme }: LoginPharmacyBackgroundProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const isDark = theme === 'dark';

  const handlePointer = useCallback((clientX: number, clientY: number) => {
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (clientX - rect.left) / rect.width;
    const py = (clientY - rect.top) / rect.height;
    el.style.setProperty('--px', String(px));
    el.style.setProperty('--py', String(py));
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;

    const onMove = (e: PointerEvent) => handlePointer(e.clientX, e.clientY);
    const onLeave = () => {
      el.style.setProperty('--px', '0.5');
      el.style.setProperty('--py', '0.5');
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    el.addEventListener('pointerleave', onLeave);

    return () => {
      window.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
    };
  }, [handlePointer]);

  return (
    <div ref={rootRef} className={`${s.root} ${isDark ? s.dark : s.light}`} aria-hidden>
      <div className={s.gradient} />

      <div className={s.parallax}>
        {/* fill / stroke attributes are a fallback: if the stylesheet ever fails, the shapes stay faint, never black */}
        <svg className={s.molecule} viewBox='0 0 100 100' preserveAspectRatio='xMidYMid slice'>
          <g>
            {MOLECULE_EDGES.map(([a, b], i) => {
              const n1 = MOLECULE_NODES[a];
              const n2 = MOLECULE_NODES[b];
              return (
                <line
                  key={`bond-${i}`}
                  x1={n1.x}
                  y1={n1.y}
                  x2={n2.x}
                  y2={n2.y}
                  className={s.bond}
                  stroke={FALLBACK_STROKE}
                  strokeWidth={0.35}
                />
              );
            })}
          </g>
          <g>
            {MOLECULE_NODES.map((node, i) => (
              <circle
                key={`atom-${i}`}
                cx={node.x}
                cy={node.y}
                r={node.r}
                className={s.atom}
                fill={FALLBACK_FILL}
                style={{ animationDelay: `${node.delay}s` }}
              />
            ))}
          </g>
        </svg>

        <div className={s.capsules}>
          <span className={`${s.capsule} ${s.capsule1}`} />
          <span className={`${s.capsule} ${s.capsule2}`} />
          <span className={`${s.capsule} ${s.capsule3}`} />
        </div>

        <div className={`${s.pulse} ${s.pulse1}`} />
        <div className={`${s.pulse} ${s.pulse2}`} />
      </div>
    </div>
  );
}
