'use client';

import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconArrowDown, IconArrowLeft, IconArrowRight, IconArrowsLeftRight, IconArrowsUpDown, IconArrowUp, IconChevronDown, IconLock, IconMinus, IconPlus } from '@tabler/icons-react';
import { areaKey, arrowed, fitsTogether, NO_AREA, place, placeAround, route, teamKey, type Way } from '../../../lib/agent-talks/org-layout';
import { areKin, bossOf, companyWords, directionWords, isUnder, lineKey, lineOf, liveDirection, partnersOf, roleWords, talkWords, teamOf, type Direction, type OrgAgent } from '../../../lib/agent-talks/org-view';
import type { OrgScreen, Pick } from './OrgPanels';
import { CompanyMark, Face } from './parts';
import css from './orgChart.module.css';

export interface CanvasHandle { reveal: () => void }

const ARROWS = { up: IconArrowUp, down: IconArrowDown, left: IconArrowLeft, right: IconArrowRight };
const OPPOSITE: Record<Way, Way> = { up: 'down', down: 'up', left: 'right', right: 'left' };
/** The arrow points to the agent that answers. `toward`: where the second agent is. */
export function Arrow({ direction, toward = 'down' }: { direction: Direction; toward?: Way }) {
  const flat = toward === 'left' || toward === 'right';
  const Icon = direction === 'none' ? IconLock : direction === 'both' ? (flat ? IconArrowsLeftRight : IconArrowsUpDown) : ARROWS[direction === 'ab' ? toward : OPPOSITE[toward]];
  return <span className={css.chip} data-none={direction === 'none' || undefined}><Icon aria-hidden /></span>;
}
export const Chip = ({ screen, a, b, toward }: { screen: OrgScreen; a: string; b: string; toward?: Way }) => <Arrow direction={liveDirection(screen.data.agents, screen.draft, a, b)} toward={toward} />;

/** "GSS · Operaciones" */
export const placeWords = (agent: OrgAgent) => [companyWords(agent), agent.area].filter(Boolean).join(' · ');
/** The image of the agent, with the logo of its main company under it. */
export function Badge({ agent, size }: { agent: OrgAgent; size: number }) {
  return (
    <span className={css.badge}>
      <Face agent={agent} code={agent.code} name={agent.name} size={size} />
      {!agent.allCompanies && <CompanyMark name={agent.companies[0]} />}
    </span>
  );
}
export const operatorWords = (operator: string | null) => (operator ? `Operador: ${operator}` : 'Sin operador registrado');

const DirectLine = ({ points, atStart = false, atEnd = false }: { points: Array<[number, number]>; atStart?: boolean; atEnd?: boolean }) => {
  const { path, heads } = arrowed(points, atStart, atEnd);
  return <><path d={path} className={css.direct} />{heads.map((d) => <path key={d} d={d} className={css.tip} data-testid='org-tip' />)}</>;
};

const EDGE = 120;
const between = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));

/** The chart on a computer: it moves with the mouse and the keys, and a card dropped on another one changes the boss. */
export default function OrgCanvas({ screen, closed, selected, onClear, onFold, onDrop, ref }: {
  screen: OrgScreen;
  closed: ReadonlySet<string>;
  selected: Pick | null;
  onClear: () => void;
  onFold: (key: string) => void;
  onDrop: (code: string, boss: string) => void;
  ref?: Ref<CanvasHandle>;
}) {
  const { data, draft, picked, choose, nameOf, agentOf } = screen;
  const codes = useMemo(() => data.agents.map((a) => a.code), [data.agents]);
  const chart = useMemo(() => place(data.agents, draft, closed), [data.agents, draft, closed]);
  // Without a selection the chart shows only the hierarchy. An agent shows its own lines, and a line shows only itself.
  // A pair that is open by default has no line: its cards stand out and say who asks whom.
  const { center, near, pairs } = useMemo(() => {
    if (!selected) return { center: null, near: null, pairs: [] as string[] };
    const [one, others] = selected.kind === 'agent' ? [selected.code, partnersOf(data.agents, draft, selected.code)] : [selected.a, [selected.b]];
    return { center: selected.kind === 'agent' ? one : null, near: new Set([one, ...others]), pairs: others.map((c) => lineKey(draft, one, c)) };
  }, [selected, data.agents, draft]);
  const { placement, lines, apart } = useMemo(() => {
    const direct = pairs.filter((k) => { const [a, b] = k.split('|'); return !areKin(draft, a, b) && (lineOf(draft, a, b) || lineOf(draft, b, a)) && liveDirection(data.agents, draft, a, b) !== 'none'; });
    const drawn = route(chart, draft, codes, direct);
    if (!near || !selected || (drawn.length === direct.length && fitsTogether(chart, near))) return { placement: chart, lines: drawn, apart: false };
    // Too many lines, or too far: the agents go in groups, and the title of each group says who asks whom.
    const one = selected.kind === 'agent' ? selected.code : selected.a;
    const others = [...near].filter((c) => c !== one);
    const name = (code: string) => data.agents.find((a) => a.code === code)?.name ?? code;
    const words = selected.kind === 'line' && directionWords(name(one), name(others[0]), liveDirection(data.agents, draft, one, others[0]));
    const group = (direction: Direction, text: string) => ({ text: words || text, codes: others.filter((c) => liveDirection(data.agents, draft, one, c) === direction) });
    return { placement: placeAround(one, [group('ab', `${name(one)} le pregunta a`), group('ba', `Le preguntan a ${name(one)}`), group('both', 'Se preguntan en los dos sentidos'), group('none', 'No se comunican')]), lines: [], apart: true };
  }, [pairs, near, selected, chart, draft, codes, data.agents]);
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
    const z = between(0.8, Math.min((w - 72) / width, (h - 48) / height), 1);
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

  const focus = useRef<string[]>([]);
  focus.current = near ? [...near] : [];
  /** Shows the whole chart, or every agent of the selection. It moves only when one of them is out of sight. */
  const settle = useCallback(() => {
    const view = frame.current;
    const seats = focus.current.flatMap((c) => { const seat = size.current.seat(c); return seat ? [size.current.boxes[seat]] : []; });
    if (!view || view.clientWidth === 0 || !seats.length || size.current.folds.length + size.current.links.length + size.current.headings.filter((h) => h.area).length === 0) return fit();
    const [left, top] = [Math.min(...seats.map((b) => b.x)) - 24, Math.min(...seats.map((b) => b.y)) - 24];
    const [w, h] = [Math.max(...seats.map((b) => b.x + b.w)) + 24 - left, Math.max(...seats.map((b) => b.y + b.h)) + 24 - top];
    const c = camera.current;
    c.z = between(0.75, Math.min(view.clientWidth / w, view.clientHeight / h), c.z);
    const shift = (start: number, length: number, room: number) => (length > room || start < 0 ? -start : Math.min(0, room - start - length));
    c.x += shift(c.x + left * c.z, w * c.z, view.clientWidth);
    c.y += shift(c.y + top * c.z, h * c.z, view.clientHeight);
    // With a selection that does not fit, its own card stays in sight.
    const own = seats[0];
    c.x += shift(c.x + (own.x - 24) * c.z, (own.w + 48) * c.z, view.clientWidth);
    c.y += shift(c.y + (own.y - 24) * c.z, (own.h + 48) * c.z, view.clientHeight);
    draw();
  }, [fit]);
  useImperativeHandle(ref, () => ({ reveal: settle }), [settle]);

  // A change of size, of folded groups or of selection moves the chart. A change in a line does not.
  const shape = `${codes.length}|${[...closed].sort().join('|')}|${selected ? (selected.kind === 'agent' ? selected.code : `${selected.a}|${selected.b}`) : ''}|${apart}`;
  useLayoutEffect(settle, [settle, shape]);
  useEffect(() => {
    const box = frame.current;
    if (!box) return;
    const watch = new ResizeObserver(() => settle());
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
  }, [settle, zoom]);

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
      '+': () => zoom(1.2), '=': () => zoom(1.2), '-': () => zoom(1 / 1.2), 0: fit, Escape: onClear,
    };
    if (!act[e.key]) return;
    e.preventDefault();
    act[e.key]();
  };

  const far = (a: string, b: string) => (near !== null && !pairs.includes(lineKey(draft, a, b))) || undefined;
  const dot = (a: string, b: string, x: number, y: number, chip: ReactNode) => (
    <UnstyledButton
      key={`${a}|${b}`} className={css.dot} data-far={far(a, b)} style={{ left: x, top: y }} aria-current={picked({ kind: 'line', a, b }) || undefined} aria-label={directionWords(nameOf(a), nameOf(b), liveDirection(data.agents, draft, a, b))}
      onClick={() => choose({ kind: 'line', a, b })} data-testid={`org-dot-${lineKey(draft, a, b)}`}
    >
      {chip}
    </UnstyledButton>
  );
  /** What this card does with the selected agent, or with the other agent of the selected line. */
  const roleOf = (code: string) => {
    if (!selected || !near?.has(code) || code === center) return null;
    const other = selected.kind === 'agent' ? selected.code : selected.a === code ? selected.b : selected.a;
    const direction = liveDirection(data.agents, draft, code, other);
    const words = roleWords(direction, nameOf(other));
    return words && <span className={css.role} data-testid={`org-role-${code}`}><Arrow direction={direction} toward='right' /><span>{words}</span></span>;
  };
  // An agent without a boss and without a team is under the title of its area, so its card does not repeat the area.
  const inTree = (code: string) => bossOf(draft, code) !== null || teamOf(draft, codes, code).length > 0;
  const card = (code: string, move?: string) => (
    <>
      <Badge agent={agentOf(code)} size={48} />
      <span className={css.words}>
        <span className={css.name}>{nameOf(code)}</span>
        <span className={css.sub}>{move ?? (inTree(code) ? placeWords(agentOf(code)) : companyWords(agentOf(code)))}</span>
        {!move && (roleOf(code) ?? <span className={css.talks} data-testid={`org-talks-${code}`}>{talkWords(data.agents, draft, code)}</span>)}
      </span>
    </>
  );
  // The whole line opens its panel. It is for the pointer: the round button does the same for the keys and for a screen reader.
  const wire = (a: string, b: string, path: string, visible: ReactNode) => (
    <g key={`${a}|${b}`} className={css.wire} data-far={far(a, b)} data-hot={picked({ kind: 'line', a, b }) || undefined}>
      {visible}
      <path d={path} className={css.hit} onClick={() => choose({ kind: 'line', a, b })} data-testid={`org-hit-${lineKey(draft, a, b)}`} />
    </g>
  );
  // Several rails share their start. The shortest one goes on top, so each part belongs to the nearest agent.
  const reach = ({ boss, agent }: { boss: string; agent: string }) => {
    const [from, to] = [placement.boxes[boss], placement.boxes[agent]];
    return Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
  };

  // The legend explains only the marks that are on the screen.
  const marks = new Set((near ? pairs.map((k) => k.split('|')).filter(([a, b]) => areKin(draft, a, b) || lineOf(draft, a, b) || lineOf(draft, b, a)) : placement.dots.map((o) => [o.boss, o.agent])).map(([a, b]) => liveDirection(data.agents, draft, a, b)));

  return (
    <div>
      <div
        ref={frame} className={css.canvas} data-panning={panning || undefined} tabIndex={0} role='group' data-testid='org-canvas'
        aria-label='Organigrama. Use las flechas para moverse y las teclas más y menos para acercar o alejar.'
        onPointerDown={press} onKeyDown={keys} onClick={(e) => { if (selected && !(e.target as Element).closest('button, path')) onClear(); }} onDragStart={(e) => e.preventDefault()}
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
            {[...placement.links].sort((p, q) => reach(q) - reach(p)).map((l) => wire(l.boss, l.agent, l.path, <path d={l.path} className={css.rail} />))}
            {lines.map((l) => {
              const direction = liveDirection(data.agents, draft, l.a, l.b);
              return wire(l.a, l.b, l.path, <DirectLine points={l.points} atStart={direction !== 'ab'} atEnd={direction !== 'ba'} />);
            })}
          </svg>
          {placement.headings.map((h) => (h.area ? (
            <div key={h.text} className={css.head} data-far={(near && !data.agents.some((a) => near.has(a.code) && !inTree(a.code) && (a.area || NO_AREA) === h.area)) || undefined} style={{ left: h.x, top: h.y, width: h.w }}>
              <UnstyledButton aria-expanded={!h.closed} onClick={() => onFold(areaKey(h.area!))}>
                <IconChevronDown className={css.turn} size={16} aria-hidden />
                <span>{h.text} <i>{h.count}</i></span>
              </UnstyledButton>
            </div>
          ) : <div key={h.text} className={`${css.head} ${css.zone}`} style={{ left: h.x, top: h.y }}>{h.text} <i>{h.count}</i></div>))}
          {Object.entries(placement.boxes).map(([key, box]) => {
            if (box.kind === 'pack') {
              const members = [...(box.members ?? [])].sort((a, b) => Number(near?.has(b) ?? 0) - Number(near?.has(a) ?? 0));
              const linked = members.filter((c) => near?.has(c)).length;
              const area = key.slice(areaKey('').length);
              return (
                <UnstyledButton key={key} className={css.pack} data-far={(near && !linked) || undefined} style={{ left: box.x, top: box.y }} aria-label={`Mostrar ${area}, ${members.length === 1 ? '1 agente' : `${members.length} agentes`}`} onClick={() => onFold(key)}>
                  {members.slice(0, 4).map((c) => <Face key={c} agent={agentOf(c)} code={c} name={nameOf(c)} size={32} />)}
                  <b>{members.length > 4 ? `y ${members.length - 4} más` : 'Mostrar'}</b>
                </UnstyledButton>
              );
            }
            return (
              <UnstyledButton
                key={key} className={css.card} style={{ left: box.x, top: box.y }} data-card={key} data-testid={`org-card-${key}`} data-fresh={partnersOf(data.agents, draft, key).length === 0 || undefined}
                data-near={(near?.has(key) && key !== center) || undefined} data-far={(near && !near.has(key)) || undefined} data-drop={drag?.over === key || undefined} aria-current={picked({ kind: 'agent', code: key }) || undefined}
                onClick={() => choose({ kind: 'agent', code: key })}
              >
                {card(key)}
              </UnstyledButton>
            );
          })}
          {placement.dots.map((o) => dot(o.boss, o.agent, o.x, o.y, <Chip screen={screen} a={o.boss} b={o.agent} toward={o.flat ? 'right' : 'down'} />))}
          {lines.map((l) => dot(l.a, l.b, l.at[0], l.at[1], <Chip screen={screen} a={l.a} b={l.b} toward={l.toward} />))}
          {placement.folds.map((f) => {
            const shut = closed.has(teamKey(f.code));
            return (
              <UnstyledButton key={f.code} className={css.fold} data-far={(near && !near.has(f.code)) || undefined} style={{ left: f.x, top: f.y }} aria-expanded={!shut} aria-label={`${shut ? 'Mostrar' : 'Ocultar'} el equipo de ${nameOf(f.code)}`} onClick={() => onFold(teamKey(f.code))}>
                <IconChevronDown className={css.turn} size={20} aria-hidden />
                {teamOf(draft, codes, f.code).length} a cargo
              </UnstyledButton>
            );
          })}
          {drag && <div className={`${css.card} ${css.ghost}`} style={{ left: drag.x, top: drag.y }} aria-hidden>{card(drag.code, drag.over && !isUnder(draft, drag.over, drag.code) ? `Nuevo jefe: ${nameOf(drag.over)}` : undefined)}</div>}
        </div>
      </div>
      <div className={css.legend}>
        <div className={css.zoom}>
          <UnstyledButton aria-label='Alejar' onClick={() => zoom(1 / 1.2)}><IconMinus size={20} aria-hidden /></UnstyledButton>
          <UnstyledButton aria-label='Acercar' onClick={() => zoom(1.2)}><IconPlus size={20} aria-hidden /></UnstyledButton>
          <UnstyledButton onClick={fit}>Ajustar</UnstyledButton>
        </div>
        {placement.links.length > 0 && <span><svg viewBox='0 0 34 12' aria-hidden><path d='M0 6h34' className={css.rail} /></svg>Jefe y equipo</span>}
        {lines.length > 0 && <span><svg viewBox='0 0 34 12' aria-hidden><DirectLine points={[[0, 6], [34, 6]]} atEnd /></svg>Línea directa, sin jerarquía</span>}
        {(marks.has('ab') || marks.has('ba')) && <span><Arrow direction='ab' toward='right' />La flecha señala a quien responde</span>}
        {marks.has('both') && <span><Arrow direction='both' toward='right' />Se preguntan</span>}
        {marks.has('none') && <span><Arrow direction='none' />No se comunican</span>}
      </div>
    </div>
  );
}
