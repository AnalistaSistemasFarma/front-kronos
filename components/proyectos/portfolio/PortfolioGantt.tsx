'use client';

import { useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react';
import { Text, Tooltip } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { diasEntre, fechaCortaIso, marcasGantt, posicionBarra, PX_POR_DIA, rangoGantt, type ZoomGantt } from '../../../lib/proyectos/cronograma-rules';
import { PROJECT_HEALTH_LABELS, PROJECT_STATUS_LABELS, isClosedStatus } from '../../../lib/proyectos/schedule-rules';
import type { ProjectScheduleDto, ProyectoResumenDto } from '../../../lib/proyectos/tipos';
import AgentAvatar from '../../chat/AgentAvatar';
import { CONSULTA_ESCRITORIO, PersonasApiladas, responsiblesOf } from '../ui';
import { scheduleColor } from './ScheduleParts';
import css from '../cronograma/cronograma.module.css';

/**
 * Portfolio timeline (2026-12-10): one bar per project, from its start to its planned end, grouped by
 * company (like the GSS Tech dashboard). The fill is the progress; the color is the health while the
 * project is open (on track / at risk / delayed) and the status once it is closed. A red hatched tail
 * shows the overrun of an open project past its planned end; a dark tick marks the real end. The red
 * line is TODAY. Same geometry and CSS as the task schedule (lib/proyectos/cronograma-rules.ts), it
 * scrolls sideways INSIDE its box and the names column stays fixed.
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
}: {
  rows: PortfolioRow[];
  today: string;
  zoom: ZoomGantt;
  onOpen: (idProject: number) => void;
}) {
  const desktop = useMediaQuery(CONSULTA_ESCRITORIO) ?? true;
  const labelWidth = desktop ? 280 : 150;
  const box = useRef<HTMLDivElement>(null);
  const px = PX_POR_DIA[zoom];

  const range = useMemo(
    () =>
      rangoGantt(
        rows.map((r) => {
          const actual = r.schedule.actualEndDate;
          return { inicio: r.schedule.startDate, fin: actual && actual > r.schedule.plannedEndDate ? actual : r.schedule.plannedEndDate };
        }),
        today,
        zoom
      ),
    [rows, today, zoom]
  );
  const marks = useMemo(() => marcasGantt(range.desde, range.hasta, zoom), [range, zoom]);
  const width = range.dias * px;
  const xToday = diasEntre(range.desde, today) * px + px / 2;

  // On open or zoom change, today stays in view (a third into the box).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.scrollLeft = Math.max(0, xToday - (el.clientWidth - labelWidth) / 3);
  }, [xToday, labelWidth, zoom]);

  const groups = useMemo(() => {
    const m = new Map<string, PortfolioRow[]>();
    for (const r of rows) {
      const k = r.project.company.companyName;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'es'))
      .map(([company, items]) => ({ company, items: items.sort((a, b) => (a.schedule.startDate < b.schedule.startDate ? -1 : a.schedule.startDate > b.schedule.startDate ? 1 : a.project.name.localeCompare(b.project.name, 'es'))) }));
  }, [rows]);

  const height = 48 + groups.reduce((s, g) => s + 32 + g.items.length * 44, 0);
  const year = Number(today.slice(0, 4));

  return (
    <div className={css.gantt} ref={box} data-testid='portafolio-gantt' role='region' aria-label='Línea de tiempo del portafolio de proyectos'>
      <div className={css.lienzo} style={{ width: labelWidth + width, minHeight: height }}>
        <div className={css.fila} style={{ minHeight: 48 }}>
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
          <div className={css.hoyEtiqueta} style={{ left: labelWidth + xToday, top: 50 }} aria-hidden='true'>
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
              <PortfolioBarRow key={r.project.idProject} row={r} desktop={desktop} labelWidth={labelWidth} width={width} from={range.desde} to={range.hasta} px={px} year={year} today={today} onOpen={() => onOpen(r.project.idProject)} />
            ))}
          </div>
        ))}
      </div>
    </div>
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
    `${p.name}. ${PROJECT_STATUS_LABELS[s.status]}${open ? `, ${PROJECT_HEALTH_LABELS[s.health].toLowerCase()}` : ''}. ` +
    `${dates}. Avance ${s.progress} %.` +
    (responsibles.length > 0 ? ` ${responsibles.length === 1 ? 'Responsable' : 'Responsables'}: ${responsibles.map((r) => r.name).join(', ')}.` : '') +
    (s.actualEndDate ? ` Cierre real: ${fechaCortaIso(s.actualEndDate, year)}.` : '') +
    (s.datesSuggested ? ' Fechas sugeridas, sin confirmar.' : '');
  const subtitle = [p.owner?.name, PROJECT_STATUS_LABELS[s.status]].filter(Boolean).join(' · ');

  return (
    <div className={css.fila} data-testid={`portafolio-fila-${p.idProject}`}>
      <div className={css.etiqueta} style={{ width: labelWidth, paddingLeft: 4 }}>
        <button type='button' className={css.etiquetaBoton} onClick={onOpen} aria-label={`Abrir el proyecto: ${description}`}>
          <Text size='sm' fw={600} className={css.truncar} lh={1.25}>
            {p.name}
          </Text>
          <Text size='xs' c='dimmed' className={css.truncar} lh={1.2}>
            {subtitle}
          </Text>
        </button>
        <PersonasApiladas personas={responsibles} size={desktop ? 24 : 20} max={desktop ? 3 : 2} />
      </div>
      <div className={css.pista} style={{ width }}>
        {!outside && (
          <Tooltip label={description} withArrow openDelay={250} multiline maw={300}>
            <button type='button' className={css.zonaBarra} style={{ ...style, left: pos.left, width: pos.width }} onClick={onOpen} aria-label={description} data-testid='portafolio-barra'>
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
          </Tooltip>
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
