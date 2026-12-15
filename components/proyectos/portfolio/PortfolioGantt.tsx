'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Anchor, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { diasEntre, fechaCortaIso, posicionBarra } from '../../../lib/proyectos/cronograma-rules';
import { countOutsideView, initialScrollLeft, portfolioTimelineGeometry, type PortfolioZoom, type TimelineSpan } from '../../../lib/proyectos/portfolio-timeline';
import { PROJECT_HEALTH_LABELS, PROJECT_STATUS_LABELS, isClosedStatus } from '../../../lib/proyectos/schedule-rules';
import type { ProjectScheduleDto, ProyectoResumenDto } from '../../../lib/proyectos/tipos';
import AgentAvatar from '../../chat/AgentAvatar';
import { CONSULTA_ESCRITORIO, StackedPeople } from '../ui';
import { groupPortfolioByCompany, responsiblesOf } from '../../../lib/proyectos/portfolio-view';
import { scheduleColor } from './ScheduleParts';
import css from '../cronograma/cronograma.module.css';
import portfolioCss from './portfolio.module.css';
import { ProjectHoverPreview, ProjectPreviewButton } from './ProjectPreview';
import { PriorityMenu } from './PriorityParts';
import { priorityLabel, type PortfolioSort } from '../../../lib/proyectos/priority-rules';

/**
 * Portfolio timeline (2026-12-10): one bar per project, from its start to its planned end, grouped by
 * company (like the GSS Tech dashboard). The fill is the progress; the color is the health while the
 * project is open (on track / at risk / delayed) and the status once it is closed. A red hatched tail
 * shows the overrun of an open project past its planned end; a dark tick marks the real end. The red
 * line is TODAY. Same geometry and CSS as the task schedule (lib/proyectos/cronograma-rules.ts), it
 * scrolls sideways INSIDE its box and the names column stays fixed.
 *
 * 2026-12-11: two more zooms, "Año" and "Todo" (fits every visible project in the box), see
 * lib/proyectos/portfolio-timeline.ts. On open, when no bar would be visible around today (e.g. only
 * finished projects), the box scrolls to the nearest bar; a hint counts the projects outside the view
 * and offers "Ver todo".
 *
 * 2026-12-11 (afternoon): hovering a row or a bar opens the project preview (ProjectPreview.tsx; on a
 * touch screen, the info button of the row). The horizontal scroll can be restored when coming back
 * from a project (`restoreScrollLeft`) and is reported on scroll (`onScrollLeftChange`).
 */
export interface PortfolioRow {
  project: ProyectoResumenDto;
  schedule: ProjectScheduleDto;
}

export default function PortfolioGantt({
  rows,
  today,
  zoom,
  onOpen,
  onFitAll,
  restoreScrollLeft,
  onScrollLeftChange,
  sort,
  onScheduleSaved,
  onError,
}: {
  rows: PortfolioRow[];
  today: string;
  zoom: PortfolioZoom;
  /** Order inside each company group (2026-12-11, "Ordenar por"; default priority). */
  sort?: PortfolioSort;
  /** Priority changed from a row's menu (2026-12-11). Without it the row shows the plain badge. */
  onScheduleSaved?: (idProject: number, schedule: ProjectScheduleDto) => void;
  onError?: (message: string) => void;
  onOpen: (idProject: number) => void;
  /** "Ver todo" of the outside-the-view hint (switches the zoom to "all"). */
  onFitAll?: () => void;
  /** Horizontal scroll to restore once, on the first layout (coming back from a project). */
  restoreScrollLeft?: number | null;
  /** Reports the horizontal scroll (once per frame) so the page can remember it. */
  onScrollLeftChange?: (left: number) => void;
}) {
  const desktop = useMediaQuery(CONSULTA_ESCRITORIO) ?? true;
  const labelWidth = desktop ? 280 : 150;
  const box = useRef<HTMLDivElement>(null);

  // Visible width of the bars area (box minus the names column): "all" fits into it, the hint counts with it.
  const [trackWidth, setTrackWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setTrackWidth(Math.max(0, el.clientWidth - labelWidth));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [labelWidth]);

  const spans = useMemo<TimelineSpan[]>(
    () =>
      rows.map((r) => {
        const actual = r.schedule.actualEndDate;
        return { start: r.schedule.startDate, end: actual && actual > r.schedule.plannedEndDate ? actual : r.schedule.plannedEndDate };
      }),
    [rows]
  );
  const geo = useMemo(() => portfolioTimelineGeometry(spans, today, zoom, trackWidth), [spans, today, zoom, trackWidth]);
  const range = { desde: geo.from, hasta: geo.to };
  const px = geo.pxPerDay;
  const marks = { mayores: geo.majors, menores: geo.minors };
  const width = geo.days * px;
  const xToday = diasEntre(range.desde, today) * px + px / 2;

  // Projects outside the visible window, recounted on scroll (once per frame).
  const [outside, setOutside] = useState(0);
  const reportScroll = useRef(onScrollLeftChange);
  reportScroll.current = onScrollLeftChange;
  const recount = useCallback(() => {
    const el = box.current;
    if (!el || trackWidth <= 0) return;
    setOutside(countOutsideView(spans, geo.from, px, el.scrollLeft, trackWidth));
    reportScroll.current?.(el.scrollLeft);
  }, [spans, geo.from, px, trackWidth]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(recount);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [recount]);

  // On open, zoom or filter change: today a third into the box, or the nearest bar when none shows there.
  // Coming back from a project, the remembered position wins once.
  const pendingRestore = useRef<number | null>(restoreScrollLeft ?? null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || trackWidth <= 0) return;
    const restore = pendingRestore.current;
    pendingRestore.current = null;
    el.scrollLeft = restore !== null ? Math.min(restore, Math.max(0, width + labelWidth - el.clientWidth)) : initialScrollLeft(spans, geo.from, px, today, trackWidth, width);
    recount();
  }, [spans, geo.from, px, today, trackWidth, width, labelWidth, recount]);

  const groups = useMemo(() => groupPortfolioByCompany(rows.map((r) => r.project), sort), [rows, sort]);

  const height = 48 + groups.reduce((s, g) => s + 32 + g.items.length * 44, 0);
  const year = Number(today.slice(0, 4));

  return (
    <>
      {outside > 0 && zoom !== 'all' && (
        <div className={portfolioCss.outsideHint} data-testid='portafolio-fuera-de-vista' role='status'>
          <span>{outside === 1 ? 'Hay 1 proyecto fuera de la vista' : `Hay ${outside} proyectos fuera de la vista`}</span>
          {onFitAll && (
            <Anchor component='button' type='button' size='xs' onClick={onFitAll} data-testid='portafolio-ver-todo'>
              Ver todo
            </Anchor>
          )}
        </div>
      )}
    <div className={css.gantt} ref={box} data-testid='portafolio-gantt' role='region' aria-label='Línea de tiempo del portafolio de proyectos'>
      <div className={css.lienzo} style={{ width: labelWidth + width, minHeight: height }}>
        <div className={`${css.fila} ${css.headerRow}`} style={{ minHeight: 48 }}>
          <div className={css.etiqueta} style={{ width: labelWidth }}>
            <Text size='xs' fw={600} c='dimmed'>
              Proyecto
            </Text>
          </div>
          <div className={css.pista} style={{ width }}>
            <div className={css.cabecera}>
              {marks.mayores.map((m) => (
                <div key={m.fecha} className={`${css.marca} ${css.marcaMayor}`} style={{ left: m.left, width: m.width }}>
                  {m.etiqueta}
                </div>
              ))}
            </div>
            <div className={css.cabecera} style={{ borderBottom: 0 }}>
              {marks.menores.map((m) => (
                <div key={m.fecha} className={css.marca} style={{ left: m.left, width: m.width, justifyContent: zoom === 'semana' ? 'center' : undefined, padding: zoom === 'semana' ? 0 : undefined }}>
                  {m.etiqueta}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div style={{ position: 'absolute', left: labelWidth, top: 48, bottom: 0, width, pointerEvents: 'none' }} aria-hidden='true'>
          {marks.menores.map((m) => (
            <div key={m.fecha} className={css.rejilla} style={{ left: m.left }} />
          ))}
          {xToday >= 0 && xToday <= width && <div className={css.hoy} style={{ left: xToday - 1 }} data-testid='portafolio-hoy' />}
        </div>
        {xToday >= 0 && xToday <= width && (
          <div className={css.hoyEtiqueta} style={{ left: labelWidth + Math.min(Math.max(xToday, 18), width - 18), top: 50 }} aria-hidden='true'>
            Hoy
          </div>
        )}

        {groups.map((g) => (
          <div key={g.company} role='rowgroup' aria-label={g.company}>
            <div className={`${css.fila} ${css.filaGrupo}`}>
              <div className={css.etiqueta} style={{ width: labelWidth }}>
                <Text size='xs' fw={700} className={css.truncar}>
                  {g.company} · {g.items.length}
                </Text>
              </div>
              <div className={css.pista} style={{ width }} />
            </div>
            {g.items.map((r) => (
              <PortfolioBarRow
                key={r.project.idProject}
                row={r}
                desktop={desktop}
                labelWidth={labelWidth}
                width={width}
                from={range.desde}
                to={range.hasta}
                px={px}
                year={year}
                today={today}
                onOpen={() => onOpen(r.project.idProject)}
                onScheduleSaved={onScheduleSaved ? (s) => onScheduleSaved(r.project.idProject, s) : undefined}
                onError={onError}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
    </>
  );
}

function PortfolioBarRow({
  row,
  desktop,
  labelWidth,
  width,
  from,
  to,
  px,
  year,
  today,
  onOpen,
  onScheduleSaved,
  onError,
}: {
  row: PortfolioRow;
  desktop: boolean;
  labelWidth: number;
  width: number;
  from: string;
  to: string;
  px: number;
  year: number;
  today: string;
  onOpen: () => void;
  onScheduleSaved?: (schedule: ProjectScheduleDto) => void;
  onError?: (message: string) => void;
}) {
  const { project: p, schedule: s } = row;
  const color = scheduleColor(s);
  const style = {
    '--color-fondo': `var(--mantine-color-${color}-light)`,
    '--color-solido': `var(--mantine-color-${color}-filled)`,
    '--color-borde': s.health === 'delayed' ? `var(--mantine-color-${color}-filled)` : 'transparent',
  } as CSSProperties;
  const outside = s.plannedEndDate < from || s.startDate > to;
  const pos = posicionBarra(s.startDate, s.plannedEndDate, from, px);
  const open = !isClosedStatus(s.status);
  const overrunEnd = open && today > s.plannedEndDate ? today : null;
  const overrun = overrunEnd ? posicionBarra(s.plannedEndDate, overrunEnd, from, px) : null;
  const responsibles = responsiblesOf(p);
  const lead = responsibles[0] ?? null;
  const dates = `${fechaCortaIso(s.startDate, year)} → ${fechaCortaIso(s.plannedEndDate, year)}`;
  const description =
    `${p.name}. Prioridad: ${priorityLabel(s.priority).toLowerCase()}. ${PROJECT_STATUS_LABELS[s.status]}${open ? `, ${PROJECT_HEALTH_LABELS[s.health].toLowerCase()}` : ''}. ` +
    `${dates}. Avance ${s.progress} %.` +
    (responsibles.length > 0 ? ` ${responsibles.length === 1 ? 'Responsable' : 'Responsables'}: ${responsibles.map((r) => r.name).join(', ')}.` : '') +
    (s.actualEndDate ? ` Cierre real: ${fechaCortaIso(s.actualEndDate, year)}.` : '') +
    (s.datesSuggested ? ' Fechas sugeridas, sin confirmar.' : '');
  const subtitle = [p.owner?.name, PROJECT_STATUS_LABELS[s.status]].filter(Boolean).join(' · ');

  return (
    <div className={css.fila} data-testid={`portafolio-fila-${p.idProject}`}>
      <div className={css.etiqueta} style={{ width: labelWidth, paddingLeft: 4 }}>
        <ProjectHoverPreview project={p}>
          <button type='button' className={css.etiquetaBoton} onClick={onOpen} aria-label={`Abrir el proyecto: ${description}`}>
            <Text size='sm' fw={600} className={css.truncar} lh={1.25}>
              {p.name}
            </Text>
            <Text size='xs' c='dimmed' className={css.truncar} lh={1.2}>
              {subtitle}
            </Text>
          </button>
        </ProjectHoverPreview>
        <PriorityMenu
          idProject={p.idProject}
          priority={s.priority}
          canEdit={p.canEditSchedule === true && onScheduleSaved !== undefined}
          onSaved={(saved) => onScheduleSaved?.(saved)}
          onError={onError}
          // Desktop: the colored badge when there is a priority; a dot (to set one) when there is none.
          // Phone: always the dot (the names column is 150 px wide).
          compact={!desktop || !s.priority}
          withIcon={false}
          hideEmpty
        />
        <StackedPeople people={responsibles} size={desktop ? 24 : 20} max={desktop ? 3 : 1} />
        <ProjectPreviewButton project={p} />
      </div>
      <div className={css.pista} style={{ width }}>
        {!outside && (
          <ProjectHoverPreview project={p}>
            <button type='button' className={css.zonaBarra} style={{ ...style, left: pos.left, width: Math.max(4, pos.width) }} onClick={onOpen} aria-label={description} data-testid='portafolio-barra'>
              <span className={`${css.barraItem} ${s.status === 'cancelled' ? css.rayada : ''}`} style={s.datesSuggested ? { borderStyle: 'dashed', borderColor: 'var(--mantine-color-dimmed)' } : undefined}>
                <span className={css.relleno} style={{ width: `${s.progress}%` }} />
                {(lead && pos.width >= 26) || pos.width >= 70 ? (
                  <span style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 2, height: '100%', paddingLeft: lead && pos.width >= 26 ? 2 : 0, minWidth: 0 }}>
                    {lead && pos.width >= 26 && (
                      <span aria-hidden='true' style={{ display: 'inline-flex', flexShrink: 0 }} data-testid='portafolio-barra-avatar'>
                        <AgentAvatar code={lead.id} displayName={lead.name} avatarUrl={lead.avatarUrl} size={16} showStatus={false} withTooltip={false} />
                      </span>
                    )}
                    {pos.width >= 70 && (
                      <span className={css.barraTexto} style={{ minWidth: 0, flex: 1 }}>
                        {s.progress} % · {p.name}
                      </span>
                    )}
                  </span>
                ) : null}
              </span>
            </button>
          </ProjectHoverPreview>
        )}
        {overrun && overrunEnd && overrunEnd >= from && (
          <span
            aria-hidden='true'
            data-testid='portafolio-atraso'
            style={{
              position: 'absolute',
              top: '50%',
              transform: 'translateY(-50%)',
              left: overrun.left + px,
              width: Math.max(0, overrun.width - px),
              height: 10,
              borderRadius: 4,
              background: 'repeating-linear-gradient(45deg, var(--mantine-color-red-filled) 0 4px, transparent 4px 8px)',
              opacity: 0.7,
              pointerEvents: 'none',
            }}
          />
        )}
        {s.actualEndDate && s.actualEndDate >= from && s.actualEndDate <= to && (
          <span
            aria-hidden='true'
            data-testid='portafolio-cierre-real'
            title={`Cierre real: ${fechaCortaIso(s.actualEndDate, year)}`}
            style={{
              position: 'absolute',
              top: 8,
              bottom: 8,
              left: diasEntre(from, s.actualEndDate) * px + px - 2,
              width: 3,
              borderRadius: 2,
              background: 'var(--mantine-color-text)',
              zIndex: 2,
              pointerEvents: 'none',
            }}
          />
        )}
      </div>
    </div>
  );
}
