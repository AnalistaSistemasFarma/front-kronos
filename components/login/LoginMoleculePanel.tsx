'use client';

import { useEffect, useRef, type CSSProperties } from 'react';
import s from './LoginMoleculePanel.module.css';

type Point = { x: number; y: number };
type Atom = Point & { r: number; delay: number };
type Bond = { from: Point; to: Point; delay: number; inner: boolean };

/** Chain of `length` atoms that leaves the ring `cell` through its corner number `corner`. */
type Arm = { cell: number; corner: number; length: number };
/** Fused hexagonal rings: `cells` are [column, row] positions of a honeycomb that starts at (x, y). */
type Molecule = Point & { cells: [number, number][]; arms: Arm[]; delay: number };

const BOND = 58;
const INNER_BOND_SCALE = 0.78;

/** Desktop. Placed around the edges: the logo and the tagline sit at the left, halfway down. */
const PAGE_MOLECULES: Molecule[] = [
  {
    x: 560,
    y: 150,
    cells: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    arms: [
      { cell: 0, corner: 5, length: 3 },
      { cell: 1, corner: 1, length: 3 },
      { cell: 2, corner: 3, length: 2 },
    ],
    delay: 0,
  },
  {
    x: 600,
    y: 660,
    cells: [
      [0, 0],
      [0, 1],
    ],
    arms: [
      { cell: 0, corner: 1, length: 3 },
      { cell: 0, corner: 5, length: 2 },
      { cell: 1, corner: 2, length: 2 },
    ],
    delay: 0.35,
  },
  {
    x: 170,
    y: 770,
    cells: [
      [0, 0],
      [1, 0],
    ],
    arms: [
      { cell: 0, corner: 5, length: 2 },
      { cell: 1, corner: 1, length: 3 },
    ],
    delay: 0.5,
  },
  {
    x: 150,
    y: 130,
    cells: [[0, 0]],
    arms: [
      { cell: 0, corner: 1, length: 3 },
      { cell: 0, corner: 4, length: 2 },
    ],
    delay: 0.2,
  },
];

/**
 * Phone band, drawn at twice its size. The free areas are the top and the bottom left: the GSS
 * logo takes the bottom right corner.
 */
const BAND_MOLECULES: Molecule[] = [
  {
    x: 400,
    y: 62,
    cells: [
      [0, 0],
      [1, 0],
    ],
    arms: [
      { cell: 0, corner: 5, length: 2 },
      { cell: 1, corner: 2, length: 2 },
    ],
    delay: 0,
  },
  {
    x: 100,
    y: 54,
    cells: [[0, 0]],
    arms: [
      { cell: 0, corner: 1, length: 2 },
      { cell: 0, corner: 4, length: 2 },
    ],
    delay: 0.2,
  },
  {
    x: 160,
    y: 510,
    cells: [
      [0, 0],
      [1, 0],
    ],
    arms: [
      { cell: 0, corner: 5, length: 2 },
      { cell: 1, corner: 1, length: 3 },
    ],
    delay: 0.5,
  },
];

/** Rounded so the server and the browser write exactly the same markup. */
const round = (n: number) => Math.round(n * 10) / 10;

function step(from: Point, degrees: number, distance: number): Point {
  const angle = (degrees * Math.PI) / 180;
  return { x: round(from.x + Math.cos(angle) * distance), y: round(from.y + Math.sin(angle) * distance) };
}

const cornerAngle = (corner: number) => corner * 60 - 90;
const towards = (from: Point, to: Point, scale: number): Point => ({
  x: round(from.x + (to.x - from.x) * scale),
  y: round(from.y + (to.y - from.y) * scale),
});

function buildMolecule({ x, y, cells, arms, delay }: Molecule) {
  const atoms: Atom[] = [];
  const bonds: Bond[] = [];
  const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 1;

  // Fused rings share corners: an atom or a bond that already exists is not drawn twice.
  const addAtom = (point: Point, r: number, at: number) => {
    if (!atoms.some((atom) => near(atom, point))) atoms.push({ ...point, r, delay: round(at) });
  };
  const addBond = (from: Point, to: Point, at: number, inner = false) => {
    const exists = bonds.some(
      (bond) => (near(bond.from, from) && near(bond.to, to)) || (near(bond.from, to) && near(bond.to, from))
    );
    if (!exists) bonds.push({ from, to, delay: round(at), inner });
  };

  const centers = cells.map(([column, row]) => ({
    x: x + Math.sqrt(3) * BOND * (column + row / 2),
    y: y + 1.5 * BOND * row,
  }));

  centers.forEach((center, ring) => {
    const corners = Array.from({ length: 6 }, (_, corner) => step(center, cornerAngle(corner), BOND));
    corners.forEach((corner, i) => {
      const next = corners[(i + 1) % 6];
      const at = delay + ring * 0.2 + i * 0.1;
      addAtom(corner, i % 2 === 0 ? 4.5 : 3.5, at);
      addBond(corner, next, at);
      if (i % 2 === 0) {
        addBond(towards(center, corner, INNER_BOND_SCALE), towards(center, next, INNER_BOND_SCALE), at + 0.3, true);
      }
    });
  });

  for (const arm of arms) {
    let direction = cornerAngle(arm.corner);
    let from = step(centers[arm.cell], direction, BOND);
    for (let i = 0; i < arm.length; i++) {
      const to = step(from, direction, BOND);
      const at = delay + 0.6 + i * 0.15;
      addBond(from, to, at);
      addAtom(to, i === arm.length - 1 ? 7 : 3.5, at + 0.15);
      from = to;
      direction += i % 2 === 0 ? 60 : -60;
    }
  }

  return { atoms, bonds };
}

const LAYOUTS = {
  page: { viewBox: '0 0 800 900', align: 'xMidYMid slice', atomScale: 1, drawings: PAGE_MOLECULES.map(buildMolecule) },
  band: { viewBox: '0 0 780 600', align: 'xMaxYMin slice', atomScale: 1.4, drawings: BAND_MOLECULES.map(buildMolecule) },
};
type Variant = keyof typeof LAYOUTS;

const delayStyle = (delay: number) => ({ '--delay': `${delay}s` }) as CSSProperties;

function Molecules({ variant }: { variant: Variant }) {
  const { viewBox, align, atomScale, drawings } = LAYOUTS[variant];
  return (
    <svg className={s.drawing} viewBox={viewBox} preserveAspectRatio={align} fill='none' stroke='none'>
      {drawings.map(({ atoms, bonds }, i) => (
        <g key={i} className={s.molecule} style={{ animationDelay: `${i * -4}s` }}>
          {bonds.map((bond, j) => (
            <line
              key={`bond-${j}`}
              x1={bond.from.x}
              y1={bond.from.y}
              x2={bond.to.x}
              y2={bond.to.y}
              pathLength={1}
              className={bond.inner ? `${s.bond} ${s.innerBond}` : s.bond}
              style={delayStyle(bond.delay)}
            />
          ))}
          {atoms.map((atom, j) => (
            <circle
              key={`atom-${j}`}
              cx={atom.x}
              cy={atom.y}
              r={round(atom.r * atomScale)}
              className={s.atom}
              style={delayStyle(atom.delay)}
            />
          ))}
        </g>
      ))}
    </svg>
  );
}

type LoginMoleculePanelProps = {
  /** page: desktop side panel, the light follows the mouse. band: phone, the light drifts by itself. */
  variant?: Variant;
  className?: string;
};

/**
 * Brand panel of the login: molecules that draw themselves once and light up in one area. The light
 * is a second copy of the drawing behind a CSS mask, so there is no render loop.
 */
export default function LoginMoleculePanel({ variant = 'page', className }: LoginMoleculePanelProps) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || variant !== 'page') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const rest = () => {
      el.style.removeProperty('--glow-x');
      el.style.removeProperty('--glow-y');
    };
    const onMove = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      // Hidden on phones (display: none): nothing to light.
      if (rect.width === 0) return;
      // Over the form the light goes back to its place, so nothing moves while the person types.
      if (e.clientX > rect.right) {
        rest();
        return;
      }
      el.style.setProperty('--glow-x', `${(((e.clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
      el.style.setProperty('--glow-y', `${(((e.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', rest);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', rest);
    };
  }, [variant]);

  const classes = [s.root, variant === 'band' ? s.band : '', className ?? ''].filter(Boolean).join(' ');

  return (
    <div ref={rootRef} className={classes} aria-hidden>
      <div className={s.halo} />
      <div className={s.base}>
        <Molecules variant={variant} />
      </div>
      <div className={s.lit}>
        <Molecules variant={variant} />
      </div>
    </div>
  );
}
