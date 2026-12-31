'use client';

import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconArrowDown, IconArrowsLeftRight, IconArrowsUpDown, IconArrowUp, IconChevronDown, IconLock, IconMessage, IconMinus, IconPlus } from '@tabler/icons-react';
import { NO_AREA, areaKey, place, route, teamKey } from '../../../lib/agent-talks/org-layout';
import { bossOf, directionOf, directionWords, isUnder, lineKey, linesOf, teamOf } from '../../../lib/agent-talks/org-view';
import type { OrgScreen } from './OrgPanels';
import { Face } from './parts';
import css from './orgChart.module.css';

export interface CanvasHandle { reveal: (code: string) => void }

/** The arrow points to the agent that answers; `a` sits above `b`. */
export function Chip({ screen, a, b }: { screen: OrgScreen; a: string; b: string }) {
  const direction = directionOf(screen.draft, a, b);
  const Icon = { ab: IconArrowDown, ba: IconArrowUp, both: IconArrowsUpDown, none: IconLock }[direction];
  return <span className={css.chip} data-none={direction === 'none' || undefined}><Icon aria-hidden /></span>;
}

export const lonely = (screen: OrgScreen, code: string) => linesOf(screen.draft, code).length === 0;
export const operatorWords = (operator: string | null) => (operator ? `Operador: ${operator}` : 'Sin operador registrado');

const EDGE = 120;
const between = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));

/** The chart on a computer: it moves with the mouse and the keys, and a card dropped on another one changes the boss. */
export default function OrgCanvas({ screen, closed, onFold, onDrop, ref }: {
  screen: OrgScreen;
  closed: ReadonlySet<string>;
  onFold: (key: string) => void;
  onDrop: (code: string, boss: string) => void;
  ref?: Ref<CanvasHandle>;
}) {
  const { data, draft, picked, choose, nameOf, agentOf } = screen;
  const codes = useMemo(() => data.agents.map((a) => a.code), [data.agents]);
  const placement = useMemo(() => place(data.agents, draft, closed), [data.agents, draft, closed]);
  const lines = useMemo(() => route(placement, draft, codes), [placement, draft, codes]);
  const frame = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const camera = useRef({ x: 0, y: 0, z: 1 });
  const size = useRef(placement);
  size.current = placement;
  const [drag, setDrag] = useState<{ code: string; x: number; y: number; over: string | null } | null>(null);
  const [panning, setPanning] = useState(false);
  const moved = useRef(false);
  const release = useRef<(() => void) | null>(null);

  const draw = () => {
    const { x, y, z } = camera.current;
    if (world.current) world.current.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
  };
  const fit = useCallback(() => {
    const box = frame.current;
    if (!box || box.clientWidth === 0) return;
    const [w, h] = [box.clientWidth, box.clientHeight];
    const { width, height } = size.current;
    const z = between(0.85, Math.min((w - 72) / width, (h - 48) / height), 1);
    camera.current = { z, x: width * z < w - 40 ? (w - width * z) / 2 : 36, y: height * z < h - 40 ? (h - height * z) / 2 : 24 };
    draw();
  }, []);
  const pan = useCallback((dx: number, dy: number) => {
    const box = frame.current;
    if (!box) return;
    const c = camera.current;
    c.x = Math.min(box.clientWidth - EDGE, Math.max(EDGE - size.current.width * c.z, c.x + dx));
    c.y = Math.min(box.clientHeight - EDGE, Math.max(EDGE - size.current.height * c.z, c.y + dy));
    draw();
  }, []);
  const zoom = useCallback((factor: number, at?: [number, number]) => {
    const box = frame.current;
    if (!box) return;
    const [cx, cy] = at ?? [box.clientWidth / 2, box.clientHeight / 2];
    const c = camera.current;
    const z = between(0.4, c.z * factor, 1.5);
    camera.current = { x: cx - ((cx - c.x) * z) / c.z, y: cy - ((cy - c.y) * z) / c.z, z };
    draw();
  }, []);

  useImperativeHandle(ref, () => ({
    reveal: (code) => {
      const seat = size.current.seat(code);
      const box = seat ? size.current.boxes[seat] : undefined;
      const view = frame.current;
      if (!box || !view) return;
      const { x, y, z } = camera.current;
      const shift = (start: number, length: number, room: number) => (start < 16 ? 16 - start : start + length > room - 16 ? room - 16 - start - length : 0);
      pan(shift(x + box.x * z, box.w * z, view.clientWidth), shift(y + box.y * z, box.h * z, view.clientHeight));
    },
  }), [pan]);

  // A change of size or of folded groups starts again from the whole chart. A new line does not move it.
  const shape = `${codes.length}|${[...closed].sort().join('|')}`;
  useLayoutEffect(fit, [fit, shape]);
  useEffect(() => {
    const box = frame.current;
    if (!box) return;
    const watch = new ResizeObserver(() => fit());
    watch.observe(box);
    // React listens to the wheel without permission to stop the page zoom.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const at = box.getBoundingClientRect();
      zoom(Math.exp(-e.deltaY / 200), [e.clientX - at.left, e.clientY - at.top]);
    };
    box.addEventListener('wheel', wheel, { passive: false });
    return () => { watch.disconnect(); box.removeEventListener('wheel', wheel); release.current?.(); };
  }, [fit, zoom]);

  const press = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const held = (e.target as Element).closest<HTMLElement>('[data-card]')?.dataset.card;
    if (!held && (e.target as Element).closest('button')) return;
    const code = data.canEdit ? held : undefined;
    const box = code ? placement.boxes[code] : undefined;
    const start = { x: e.clientX, y: e.clientY };
    let last = start;
    let over: string | null = null;
    moved.current = false;
    const move = (m: PointerEvent) => {
      if (!moved.current && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 6) return;
      moved.current = true;
      if (code && box) {
        const { z } = camera.current;
        over = document.elementsFromPoint(m.clientX, m.clientY).map((el) => el.closest<HTMLElement>('[data-card]')?.dataset.card).find((c) => c && c !== code) ?? null;
        setDrag({ code, x: box.x + (m.clientX - start.x) / z, y: box.y + (m.clientY - start.y) / z, over });
      } else {
        setPanning(true);
        pan(m.clientX - last.x, m.clientY - last.y);
        last = { x: m.clientX, y: m.clientY };
      }
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('keydown', escape);
      release.current = null;
      setDrag(null);
      setPanning(false);
    };
    const up = () => {
      stop();
      if (code && over && moved.current) onDrop(code, over);
      // The click of this same movement comes right after; the next one is a real click.
      setTimeout(() => { moved.current = false; });
    };
    const escape = (k: globalThis.KeyboardEvent) => { if (k.key === 'Escape') stop(); };
    release.current?.();
    release.current = stop;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('keydown', escape);
  };

  const keys = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    const act: Record<string, () => void> = {
      ArrowLeft: () => pan(60, 0), ArrowRight: () => pan(-60, 0), ArrowUp: () => pan(0, 60), ArrowDown: () => pan(0, -60),
      '+': () => zoom(1.2), '=': () => zoom(1.2), '-': () => zoom(1 / 1.2), 0: fit,
    };
    if (!act[e.key]) return;
    e.preventDefault();
    act[e.key]();
  };

  const selected = data.agents.find((a) => picked({ kind: 'agent', code: a.code }))?.code;
  const near = selected
    ? new Set([selected, bossOf(draft, selected), ...teamOf(draft, codes, selected), ...linesOf(draft, selected).flatMap((k) => k.split('|'))].map((c) => c && placement.seat(c)))
    : null;
  const far = (a: string, b: string) => (selected !== undefined && a !== selected && b !== selected) || undefined;
  const dot = (a: string, b: string, x: number, y: number, chip: ReactNode) => (
    <UnstyledButton
      key={`${a}|${b}`} className={css.dot} data-far={far(a, b)} style={{ left: x, top: y }} aria-current={picked({ kind: 'line', a, b }) || undefined} aria-label={directionWords(nameOf(a), nameOf(b), directionOf(draft, a, b))}
      onClick={() => choose({ kind: 'line', a, b })} data-testid={`org-dot-${lineKey(draft, a, b)}`}
    >
      {chip}
    </UnstyledButton>
  );
  const card = (code: string, sub: string) => (
    <>
      <Face agent={agentOf(code)} code={code} name={nameOf(code)} size={40} />
      <span className={css.words}>
        <span className={css.name}>{nameOf(code)}</span>
        <span className={css.sub}>{sub}</span>
      </span>
    </>
  );
  const subOf = (code: string) => {
    if (lonely(screen, code)) return 'Sin líneas todavía';
    const agent = agentOf(code);
    return bossOf(draft, code) || teamOf(draft, codes, code).length ? agent.area ?? NO_AREA : operatorWords(agent.operator);
  };

  return (
    <div>
      <div
        ref={frame} className={css.canvas} data-panning={panning || undefined} tabIndex={0} role='group' data-testid='org-canvas'
        aria-label='Organigrama. Use las flechas para moverse y las teclas más y menos para acercar o alejar.'
        onPointerDown={press} onKeyDown={keys} onDragStart={(e) => e.preventDefault()}
        onClickCapture={(e) => { if (moved.current) { e.preventDefault(); e.stopPropagation(); moved.current = false; } }}
        // A card that takes the focus outside the window would scroll the frame and not the chart.
        onFocus={(e) => {
          const code = (e.target as HTMLElement).dataset.card;
          e.currentTarget.scrollTo(0, 0);
          if (code && (e.target as HTMLElement).matches(':focus-visible')) {
            const box = (e.target as HTMLElement).getBoundingClientRect();
            const view = e.currentTarget.getBoundingClientRect();
            pan(Math.max(0, view.left + 16 - box.left) - Math.max(0, box.right - view.right + 16), Math.max(0, view.top + 16 - box.top) - Math.max(0, box.bottom - view.bottom + 16));
          }
        }}
      >
        <div ref={world} className={css.world}>
          <svg width={placement.width} height={placement.height} aria-hidden>
            <defs>
              <marker id='org-tip' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='11' markerHeight='11' markerUnits='userSpaceOnUse' orient='auto-start-reverse'>
                <path d='M0 0 10 5 0 10z' className={css.tip} />
              </marker>
            </defs>
            {placement.links.map((l) => <path key={`${l.boss}|${l.agent}`} d={l.path} className={css.rail} />)}
            {lines.map((l) => {
              const direction = directionOf(draft, l.a, l.b);
              return (
                <path
                  key={l.key} d={l.path} className={css.direct} data-far={far(l.a, l.b)} data-hot={picked({ kind: 'line', a: l.a, b: l.b }) || undefined}
                  markerEnd={direction !== 'ba' ? 'url(#org-tip)' : undefined} markerStart={direction !== 'ab' ? 'url(#org-tip)' : undefined}
                />
              );
            })}
          </svg>
          {placement.headings.map((h) => (h.area ? (
            <div key={h.text} className={css.head} style={{ left: h.x, top: h.y, width: h.w }}>
              <UnstyledButton aria-expanded={!h.closed} onClick={() => onFold(areaKey(h.area!))}>
                <IconChevronDown className={css.turn} size={16} aria-hidden />
                <span>{h.text} <i>{h.count}</i></span>
              </UnstyledButton>
            </div>
          ) : <div key={h.text} className={`${css.head} ${css.zone}`} style={{ left: h.x, top: h.y }}>{h.text} <i>{h.count}</i></div>))}
          {Object.entries(placement.boxes).map(([key, box]) => {
            if (box.kind === 'pack') {
              const members = box.members ?? [];
              const area = key.slice(areaKey('').length);
              return (
                <UnstyledButton key={key} className={css.pack} style={{ left: box.x, top: box.y }} aria-label={`Mostrar ${area}, ${members.length === 1 ? '1 agente' : `${members.length} agentes`}`} onClick={() => onFold(key)}>
                  {members.slice(0, 4).map((c) => <Face key={c} agent={agentOf(c)} code={c} name={nameOf(c)} size={28} />)}
                  <b>{members.length > 4 ? `y ${members.length - 4} más` : 'Mostrar'}</b>
                </UnstyledButton>
              );
            }
            return (
              <UnstyledButton
                key={key} className={css.card} style={{ left: box.x, top: box.y }} data-card={key} data-testid={`org-card-${key}`} data-fresh={lonely(screen, key) || undefined}
                data-far={(near && !near.has(key)) || undefined} data-drop={drag?.over === key || undefined} aria-current={picked({ kind: 'agent', code: key }) || undefined}
                onClick={() => choose({ kind: 'agent', code: key })}
              >
                {card(key, subOf(key))}
              </UnstyledButton>
            );
          })}
          {placement.dots.map((o) => dot(o.boss, o.agent, o.x, o.y, <Chip screen={screen} a={o.boss} b={o.agent} />))}
          {lines.map((l) => dot(l.a, l.b, l.at[0], l.at[1], <span className={css.chip}>{directionOf(draft, l.a, l.b) === 'both' ? <IconArrowsLeftRight aria-hidden /> : <IconMessage aria-hidden />}</span>))}
          {placement.folds.map((f) => {
            const shut = closed.has(teamKey(f.code));
            return (
              <UnstyledButton key={f.code} className={css.fold} style={{ left: f.x, top: f.y }} aria-expanded={!shut} aria-label={`${shut ? 'Mostrar' : 'Ocultar'} el equipo de ${nameOf(f.code)}`} onClick={() => onFold(teamKey(f.code))}>
                <IconChevronDown className={css.turn} size={20} aria-hidden />
                {teamOf(draft, codes, f.code).length} a cargo
              </UnstyledButton>
            );
          })}
          {drag && <div className={`${css.card} ${css.ghost}`} style={{ left: drag.x, top: drag.y }} aria-hidden>{card(drag.code, drag.over && !isUnder(draft, drag.over, drag.code) ? `Nuevo jefe: ${nameOf(drag.over)}` : subOf(drag.code))}</div>}
        </div>
      </div>
      <div className={css.legend}>
        <span><svg viewBox='0 0 34 12' aria-hidden><path d='M0 6h34' className={css.rail} /></svg>Jefe y equipo</span>
        <span><svg viewBox='0 0 34 12' aria-hidden><path d='M0 6h25' className={css.direct} /><path d='M24 1l10 5-10 5z' className={css.tip} /></svg>Línea directa, sin jerarquía</span>
        <span>La punta señala a quien responde</span>
        <div className={css.zoom}>
          <UnstyledButton aria-label='Alejar' onClick={() => zoom(1 / 1.2)}><IconMinus size={20} aria-hidden /></UnstyledButton>
          <UnstyledButton aria-label='Acercar' onClick={() => zoom(1.2)}><IconPlus size={20} aria-hidden /></UnstyledButton>
          <UnstyledButton onClick={fit}>Ajustar</UnstyledButton>
        </div>
      </div>
    </div>
  );
}
