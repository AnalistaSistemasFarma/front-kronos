'use client';

import { useId, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Loader, UnstyledButton } from '@mantine/core';
import { IconBellOff, IconChevronDown, IconFlag } from '@tabler/icons-react';
import LogoPensando from '../../chat/LogoPensando';
import { LineaEstadoAgente } from '../EstadoAgente';
import { AGENDA_SORT, buildAgenda, isClosedProject, OVERDUE_PREVIEW, rowDateOf, rowStateOf } from '../../../lib/proyectos/portfolio-agenda';
import { readOverduePref, writeOverduePref, type OverduePref } from '../../../lib/proyectos/portfolio-prefs';
import { resumenTrabajando, vistaEstadoAgente } from '../../../lib/proyectos/estado-agente';
import type { EstadoAgenteProyectoDto } from '../../../lib/proyectos/estado-agente';
import { fechaCortaIso, fechaLargaIso } from '../../../lib/proyectos/cronograma-rules';
import type { PortfolioSort } from '../../../lib/proyectos/priority-rules';
import type { ProyectoResumenDto } from '../../../lib/proyectos/tipos';
import { unreadIn, type UnreadSummary } from '../../../lib/proyectos/unread-summary';
import css from './projectsPhone.module.css';

/** Archived projects come from their own request, made when the section opens or a search starts. */
export interface ArchivedProjects {
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Already filtered and searched. */
  projects: ProyectoResumenDto[];
}

/** Conversations with new messages, like the number of the tab. With an incomplete detail it is a minimum. */
function UnreadBadge({ count, atLeast }: { count: number; atLeast: boolean }) {
  if (count === 0) return null;
  return (
    <span className={css.unread}>
      {count > 99 ? '99+' : `${count}${atLeast ? '+' : ''}`}
      <span className={css.srOnly}> {count === 1 && !atLeast ? 'conversación con mensajes nuevos' : 'conversaciones con mensajes nuevos'}</span>
    </span>
  );
}

function DateMark({ iso, tone, withYear, suggested }: { iso: string | null; tone: 'late' | 'risk' | null; withYear: boolean; suggested: boolean }) {
  if (!iso) {
    return (
      <span className={css.date} aria-hidden>
        <b>—</b>
      </span>
    );
  }
  const [day, month] = fechaCortaIso(iso).split(' ');
  return (
    <span className={css.date} data-tone={tone ?? undefined}>
      <b aria-hidden>{day}</b>
      <span aria-hidden>{month.replace('.', '')}</span>
      {withYear && <span aria-hidden>{iso.slice(0, 4)}</span>}
      {suggested && (
        <span className={css.suggested} aria-hidden>
          sugerida
        </span>
      )}
      <span className={css.srOnly}>
        {suggested && 'Fecha sugerida: '}
        {fechaLargaIso(iso)}
      </span>
    </span>
  );
}

/** The marks stay on the line of the last word, unless that word is too long to keep it whole. */
function NameWithMarks({ name, critical, muted }: { name: string; critical: boolean; muted: boolean }) {
  if (!critical && !muted) return name;
  const cut = name.lastIndexOf(' ') + 1;
  return (
    <>
      {name.slice(0, cut)}
      <span className={name.length - cut <= 16 ? css.keepTogether : undefined}>
        {name.slice(cut)}
        {critical && <IconFlag size={16} stroke={2.2} className={css.critical} role='img' aria-label='Prioridad crítica' />}
        {muted && <IconBellOff size={16} stroke={1.8} className={css.muted} role='img' aria-label='Silenciado' />}
      </span>
    </>
  );
}

function AgendaRow({
  project: p,
  today,
  states,
  unread,
  unreadAtLeast,
  onOpen,
  datesNeedYear,
}: {
  project: ProyectoResumenDto;
  today: string;
  states: EstadoAgenteProyectoDto[];
  unread: number;
  unreadAtLeast: boolean;
  onOpen: () => void;
  /** The group title does not say the year. */
  datesNeedYear: boolean;
}) {
  const state = rowStateOf(p, today);
  const date = rowDateOf(p);
  const working = resumenTrabajando(states);
  const activity = working.primero ? { ...vistaEstadoAgente(working.primero, working.primero.agent.displayName), texto: working.texto } : null;
  if (activity && working.n > 1) activity.actividad = null;
  const closed = isClosedProject(p);
  return (
    <Link
      href={`/process/proyectos/${p.idProject}`}
      prefetch={false}
      onClick={onOpen}
      className={css.row}
      data-testid='proyecto-tarjeta'
      data-trabajando={working.n > 0 ? 'true' : undefined}
    >
      <DateMark iso={date} tone={state?.tone ?? null} withYear={datesNeedYear && date !== null && date.slice(0, 4) !== today.slice(0, 4)} suggested={!closed && p.schedule?.datesSuggested === true} />
      <span className={css.main}>
        <span className={css.name} data-unread={unread > 0 ? 'true' : undefined}>
          <NameWithMarks name={p.name} critical={!closed && p.schedule?.priority === 'critical'} muted={p.muted === true} />
        </span>
        <span className={css.sub}>
          {state && (
            <span className={css.state} data-tone={state.tone ?? undefined}>
              {state.text}
            </span>
          )}
          <span className={css.company}>
            {state && '· '}
            {p.company.companyName}
          </span>
        </span>
        {activity && <LineaEstadoAgente vista={activity} subagentes={working.n > 1 ? 'no' : 'resumen'} testId='proyecto-tarjeta-estado' />}
      </span>
      <span className={css.end}>
        {p.schedule && !closed && (
          <span className={css.progress}>
            <span className={css.srOnly}>Avance </span>
            {p.schedule.progress} %
          </span>
        )}
        <UnreadBadge count={unread} atLeast={unreadAtLeast} />
      </span>
    </Link>
  );
}

/** Without `onToggle` the group is always open (while searching). */
function CollapsibleGroup({ title, count, signals, open, onToggle, testId, children }: { title: string; count?: string; /** What happens inside, shown while collapsed. */ signals?: ReactNode; open: boolean; onToggle?: () => void; testId: string; children: ReactNode }) {
  const id = useId();
  if (!onToggle) {
    return (
      <section className={css.group} data-testid={testId}>
        <h2 className={css.groupTitle}>
          {title} {count && <span className={css.count}>{count}</span>}
        </h2>
        {children}
      </section>
    );
  }
  return (
    <section className={css.group} data-testid={testId}>
      <h2 className={css.groupHeading}>
        <UnstyledButton className={css.groupToggle} onClick={onToggle} aria-expanded={open} aria-controls={id}>
          <span>{title}</span>
          {count && <span className={css.count}>{count}</span>}
          {!open && signals}
          <IconChevronDown size={20} stroke={1.8} className={css.chevron} aria-hidden />
        </UnstyledButton>
      </h2>
      <div id={id} hidden={!open}>
        {open && children}
      </div>
    </section>
  );
}

/**
 * Projects panel on phones (2026-12-25, agenda chosen by the product owner): overdue projects, a line
 * for today and the next ones by month. Any other order shows a flat list. Closed and archived
 * projects are at the end, collapsed.
 */
export default function ProjectsAgenda({
  projects,
  archived,
  archivedOpen,
  onArchivedToggle,
  onArchivedRetry,
  sort,
  today,
  searching,
  filtering,
  statesByProject,
  unread,
  onOpen,
  onClearFilters,
  emptyText,
}: {
  /** Active projects, already filtered, searched and sorted. */
  projects: ProyectoResumenDto[];
  archived: ArchivedProjects;
  archivedOpen: boolean;
  onArchivedToggle: () => void;
  onArchivedRetry: () => void;
  sort: PortfolioSort;
  today: string;
  searching: boolean;
  filtering: boolean;
  statesByProject: ReadonlyMap<number, EstadoAgenteProyectoDto[]>;
  unread: UnreadSummary;
  onOpen: () => void;
  onClearFilters: () => void;
  /** Without any active project: the explanation and the button to create the first one. */
  emptyText: ReactNode;
}) {
  const agenda = useMemo(() => buildAgenda(projects, today), [projects, today]);
  const openProjects = useMemo(() => projects.filter((p) => !isClosedProject(p)), [projects]);
  const [overduePref, setOverduePref] = useState<OverduePref>(() => readOverduePref());
  const changeOverdue = (pref: OverduePref) => {
    setOverduePref(pref);
    writeOverduePref(pref);
  };
  const [closedChoice, setClosedChoice] = useState<boolean | null>(null);

  const byDate = sort === AGENDA_SORT;
  const narrowed = searching || filtering;
  // A search shows every match; a filter that leaves only closed projects opens their section.
  const overdueOpen = searching || overduePref !== 'collapsed';
  const overdueAll = searching || overduePref === 'all' || agenda.overdue.length <= OVERDUE_PREVIEW;
  const closedOpen = searching || (closedChoice ?? (filtering && openProjects.length === 0));
  const finishedThisMonth = agenda.closed.filter((p) => p.schedule?.status === 'finished' && p.schedule.actualEndDate?.slice(0, 7) === today.slice(0, 7)).length;

  const row = (p: ProyectoResumenDto, datesNeedYear = false) => (
    <AgendaRow
      key={p.idProject}
      project={p}
      today={today}
      states={statesByProject.get(p.idProject) ?? []}
      unread={unread.byProject.get(p.idProject) ?? 0}
      unreadAtLeast={unread.hidden > 0}
      onOpen={onOpen}
      datesNeedYear={datesNeedYear}
    />
  );

  /** New messages and working assistants of projects that are not on screen. */
  const signalsOf = (hiddenProjects: ProyectoResumenDto[]) => {
    const working = resumenTrabajando(hiddenProjects.flatMap((p) => statesByProject.get(p.idProject) ?? []));
    return (
      <>
        {working.n > 0 && (
          <span className={css.working} data-testid='agenda-working'>
            <span className='chat-aro' data-variante='thinking' aria-hidden>
              <LogoPensando variante='thinking' size={20} />
            </span>
            <span className={css.srOnly}>{working.texto}</span>
          </span>
        )}
        <UnreadBadge count={unreadIn(hiddenProjects, unread)} atLeast={unread.hidden > 0} />
      </>
    );
  };

  return (
    <div className={css.agenda} data-testid='projects-agenda' data-order={byDate ? 'date' : 'flat'}>
      {unread.hidden > 0 && (
        <p className={css.note} data-testid='agenda-more-unread'>
          {unread.hidden === 1 ? 'Hay 1 conversación más con mensajes nuevos' : `Hay ${unread.hidden} conversaciones más con mensajes nuevos`}
        </p>
      )}

      {!byDate && openProjects.map((p) => row(p, true))}

      {byDate && agenda.overdue.length > 0 && (
        <CollapsibleGroup
          title='Fecha vencida'
          count={String(agenda.overdue.length)}
          signals={signalsOf(agenda.overdue)}
          open={overdueOpen}
          onToggle={searching ? undefined : () => changeOverdue(overdueOpen ? 'collapsed' : 'some')}
          testId='agenda-overdue'
        >
          {(overdueAll ? agenda.overdue : agenda.overdue.slice(0, OVERDUE_PREVIEW)).map((p) => row(p, true))}
          {!searching && agenda.overdue.length > OVERDUE_PREVIEW && (
            <UnstyledButton className={`${css.textButton} ${css.more}`} onClick={() => changeOverdue(overdueAll ? 'some' : 'all')}>
              {overdueAll ? 'Ver menos' : `Ver los ${agenda.overdue.length}`}
              {!overdueAll && signalsOf(agenda.overdue.slice(OVERDUE_PREVIEW))}
            </UnstyledButton>
          )}
        </CollapsibleGroup>
      )}

      {byDate && (agenda.overdue.length > 0 || agenda.months.length > 0) && (
        <div className={css.today} data-testid='agenda-today'>
          <span>Hoy, {fechaLargaIso(today).replace(/ de \d{4}$/, '')}</span>
        </div>
      )}

      {byDate &&
        agenda.months.map((m) => (
          <section key={m.key} className={css.group} data-testid='agenda-month'>
            <h2 className={css.groupTitle}>{m.label}</h2>
            {m.items.map((p) => row(p))}
          </section>
        ))}

      {byDate && agenda.noDate.length > 0 && (
        <section className={css.group} data-testid='agenda-no-date'>
          <h2 className={css.groupTitle}>Sin fecha</h2>
          {agenda.noDate.map((p) => row(p))}
        </section>
      )}

      {openProjects.length === 0 &&
        (narrowed ? (
          <div className={css.empty}>
            <p>{searching ? 'Ningún proyecto abierto coincide con la búsqueda' : 'Ningún proyecto abierto coincide con los filtros'}</p>
            {filtering && (
              <UnstyledButton className={css.textButton} onClick={onClearFilters}>
                Limpiar filtros
              </UnstyledButton>
            )}
          </div>
        ) : agenda.closed.length > 0 ? (
          <div className={css.empty}>
            <p>No tiene proyectos abiertos</p>
          </div>
        ) : (
          emptyText
        ))}

      <div className={css.endGroups}>
        {agenda.closed.length > 0 && (
          <CollapsibleGroup
            title='Finalizados'
            count={finishedThisMonth > 0 ? `${agenda.closed.length} · ${finishedThisMonth} este mes` : String(agenda.closed.length)}
            signals={signalsOf(agenda.closed)}
            open={closedOpen}
            onToggle={searching ? undefined : () => setClosedChoice(!closedOpen)}
            testId='agenda-closed'
          >
            {agenda.closed.map((p) => row(p, true))}
          </CollapsibleGroup>
        )}
        <CollapsibleGroup
          title='Archivados'
          count={archived.status === 'ready' ? String(archived.projects.length) : undefined}
          open={searching || archivedOpen}
          onToggle={searching ? undefined : onArchivedToggle}
          testId='agenda-archived'
        >
          {archived.status === 'ready' && archived.projects.length === 0 && (
            <p className={css.note}>{narrowed ? 'Ningún archivado coincide' : 'No tiene proyectos archivados'}</p>
          )}
          {archived.projects.map((p) => row(p, true))}
        </CollapsibleGroup>
        {archived.status === 'loading' && (
          <p className={css.note} role='status'>
            <Loader size={14} color='currentColor' /> {searching ? 'Buscando en los archivados…' : 'Cargando los archivados…'}
          </p>
        )}
        {archived.status === 'error' && (
          <div className={css.note} role='alert'>
            {searching ? 'La búsqueda no incluye los archivados: no se pudieron cargar.' : 'No se pudieron cargar los archivados.'}{' '}
            <UnstyledButton className={css.textButton} onClick={onArchivedRetry}>
              Reintentar
            </UnstyledButton>
          </div>
        )}
      </div>
    </div>
  );
}
