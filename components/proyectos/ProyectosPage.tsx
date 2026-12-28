'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ActionIcon, Badge, Button, Card, Collapse, Group, SegmentedControl, Stack, Text, TextInput, ThemeIcon } from '@mantine/core';
import { useDebouncedValue, useMediaQuery } from '@mantine/hooks';
import {
  IconAdjustmentsHorizontal,
  IconArrowUpRight,
  IconBrandGithub,
  IconFolderPlus,
  IconFolders,
  IconLayoutGrid,
  IconLink,
  IconMessages,
  IconSearch,
  IconSettings,
  IconTimeline,
  IconUsers,
} from '@tabler/icons-react';
import { apiGet, fechaCorta } from './api';
import ProjectLogo from './ProjectLogo';
import CompanyMark from './CompanyMark';
import NuevoProyectoModal from './NuevoProyectoModal';
import CatalogoReposModal from './permisos/CatalogoReposModal';
import type { OpcionesPermisosDto } from '../../lib/proyectos/permisos-agentes-tipos';
import { AgentesApilados, AvisoArriba, BadgeRol, CONSULTA_ESCRITORIO, Encabezado, EsqueletoTarjetas, type Aviso } from './ui';
import type { ListaProyectosDto, PersonaAvatarDto, ProyectoResumenDto } from '../../lib/proyectos/tipos';
import type { AccesoConfigDto } from '../../lib/proyectos/config-agentes-tipos';
import css from './proyectos.module.css';
import { LineaEstadoAgente } from './EstadoAgente';
import { useEstadosAgentes } from './useEstadosAgentes';
import { markdownToPlainText } from '../../lib/proyectos/markdown-plain';
import { BadgeSilenciado } from './BotonSilenciar';
import { resumenTrabajando, vistaEstadoAgente, type EstadoAgenteProyectoDto } from '../../lib/proyectos/estado-agente';
import { hoyBogota } from '../../lib/proyectos/cronograma-rules';
import { PORTFOLIO_ZOOM_LABELS, PORTFOLIO_ZOOMS, type PortfolioZoom } from '../../lib/proyectos/portfolio-timeline';
import {
  PORTFOLIO_PATH,
  mergePortfolioQuery,
  parsePortfolioState,
  readPortfolioScroll,
  scrollKeyOf,
  serializePortfolioState,
  writeLastListQuery,
  writePortfolioScroll,
  type PortfolioScroll,
} from '../../lib/proyectos/portfolio-state';
import { kpisCollapsed, readKpisPref, writeKpisPref, type KpisPref } from '../../lib/proyectos/portfolio-prefs';
import { EMPTY_PORTFOLIO_FILTER, portfolioKpis, type PortfolioFilter, type PortfolioItem } from '../../lib/proyectos/schedule-rules';
import { filterPortfolioProjects, portfolioItemOf, responsiblesOf, sortPortfolioProjects } from '../../lib/proyectos/portfolio-view';
import { HealthBadge, ProgressLine, StatusBadge } from './portfolio/ScheduleParts';
import { PriorityMenu } from './portfolio/PriorityParts';
import { DEFAULT_PORTFOLIO_SORT, isPortfolioSort, type PortfolioSort } from '../../lib/proyectos/priority-rules';
import type { ProjectScheduleDto } from '../../lib/proyectos/tipos';
import { activeKpi, countActiveFilters, filterForKpi, PortfolioFilters, PortfolioKpiSection, StatusScopeControl, type KpiKey } from './portfolio/PortfolioPanel';
import PortfolioGantt, { type PortfolioRow } from './portfolio/PortfolioGantt';
import PortfolioExportMenu, { usePortfolioExport } from './portfolio/PortfolioExportMenu';
import ProjectsPhoneHeader from './phone/ProjectsPhoneHeader';
import ProjectsFilterSheet from './phone/ProjectsFilterSheet';
import ProjectsAgenda from './phone/ProjectsAgenda';
import { useProjectUnread } from './useProjectUnread';
import { usePhoneScreen } from '../../hooks/usePhoneScreen';
import { AGENDA_SORT } from '../../lib/proyectos/portfolio-agenda';
import { FullscreenButton, TimelineFrame, useTimelineFullscreen } from './cronograma/TimelineFullscreen';
import cssTimeline from './cronograma/cronograma.module.css';

/** Portfolio view remembered in this browser (2026-12-10). Storage can be blocked: always try/catch. */
const VIEW_KEY = 'projects.portfolio.view';
type PortfolioView = 'cards' | 'timeline';

function readStoredView(): PortfolioView {
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'timeline' ? 'timeline' : 'cards';
  } catch {
    return 'cards';
  }
}


/**
 * Módulo «Proyectos» — la lista (/process/proyectos).
 *
 * Un proyecto es un espacio de trabajo con uno o varios asistentes, sus
 * miembros (dueño, editores y lectores), sus archivos y los correos y
 * solicitudes que se le vinculan. Aquí solo aparecen los proyectos donde la
 * persona es miembro; el servidor no devuelve nada más.
 */

/** idAgent of the agents whose live status says they are working now (fresh, not stale). */
function workingAgents(estados: readonly EstadoAgenteProyectoDto[]): Set<number> {
  return new Set(estados.filter((e) => vistaEstadoAgente(e, e.agent.displayName).trabajando).map((e) => e.agent.idAgent));
}

function TarjetaProyecto({
  p,
  onAbrir,
  estados,
  onScheduleSaved,
  onError,
}: {
  p: ProyectoResumenDto;
  onAbrir: () => void;
  estados: EstadoAgenteProyectoDto[];
  /** Priority changed from the card's menu (2026-12-11). */
  onScheduleSaved: (s: ProjectScheduleDto) => void;
  onError: (message: string) => void;
}) {
  // «Orus está trabajando…» (2026-10-20): quién trabaja ahora en alguna conversación del proyecto.
  const r = resumenTrabajando(estados);
  const vista = r.primero ? { ...vistaEstadoAgente(r.primero, r.primero.agent.displayName), texto: r.texto } : null;
  // Con varias conversaciones, la actividad de una sola confundiría: solo con una.
  if (vista && r.n > 1) vista.actividad = null;
  // The description is Markdown (2026-12-09); the clamped card shows it without the marks.
  const plainDescription = useMemo(() => markdownToPlainText(p.description), [p.description]);
  return (
    // A div with the button role (2026-12-11): the card now holds the priority menu, and a button
    // cannot contain another button. Enter and Space open it, like a button.
    <Card
      withBorder
      radius='lg'
      p='lg'
      role='button'
      tabIndex={0}
      onClick={onAbrir}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onAbrir();
        }
      }}
      aria-label={`Abrir el proyecto ${p.name}`}
      className={css.tarjeta}
      data-testid='proyecto-tarjeta'
      data-trabajando={r.n > 0 ? 'true' : undefined}
    >
      <Group justify='space-between' wrap='nowrap' gap='sm' align='flex-start'>
        <Group gap='sm' wrap='nowrap' align='flex-start' style={{ minWidth: 0, flex: 1 }}>
          <span className={css.cardMonogram} aria-hidden>
            <ProjectLogo idProject={p.idProject} name={p.name} description={p.description} logoVersion={p.logoVersion} className={css.cardMonogramImg} />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <Text fw={700} size='md' lineClamp={2} lh={1.3} style={{ minWidth: 0 }}>
              {p.name}
            </Text>
            <Group gap={6} wrap='wrap' mt={6}>
              <Badge size='xs' variant='light' color='blue' radius='sm' style={{ textTransform: 'none' }} leftSection={<CompanyMark name={p.company.companyName} size={10} />}>
                {p.company.companyName}
              </Badge>
              <Badge size='xs' variant='default' radius='sm' style={{ textTransform: 'none' }}>
                {p.profile.label}
              </Badge>
              {p.muted && <BadgeSilenciado />}
              {p.archived && (
                <Badge size='xs' variant='light' color='yellow' radius='sm'>
                  Archivado
                </Badge>
              )}
            </Group>
          </div>
        </Group>
        <Group gap={6} wrap='nowrap' align='center' style={{ flexShrink: 0 }}>
          <BadgeRol role={p.myRole} />
          <IconArrowUpRight size={16} className={css.cardArrow} aria-hidden />
        </Group>
      </Group>

      {plainDescription && (
        <Text size='sm' c='dimmed' lineClamp={2} lh={1.45}>
          {plainDescription}
        </Text>
      )}

      {p.schedule && (
        <Stack gap={6} data-testid='proyecto-tarjeta-cronograma'>
          <Group gap={6} wrap='wrap' align='center'>
            <PriorityMenu
              idProject={p.idProject}
              priority={p.schedule.priority}
              canEdit={p.canEditSchedule === true}
              onSaved={onScheduleSaved}
              onError={onError}
              hideEmpty
            />
            <StatusBadge status={p.schedule.status} size='xs' />
            <HealthBadge health={p.schedule.health} size='xs' />
          </Group>
          <ProgressLine schedule={p.schedule} size='xs' />
        </Stack>
      )}

      {vista && <LineaEstadoAgente vista={vista} subagentes={r.n > 1 ? 'no' : 'resumen'} testId='proyecto-tarjeta-estado' />}

      <Group justify='space-between' wrap='nowrap' gap='xs' className={css.cardFooter}>
        <AgentesApilados agentes={p.agents} trabajando={workingAgents(estados)} />
        <Group gap={6} wrap='nowrap'>
          <span className={css.cardStatChip} aria-label={`${p.conversationCount} conversaciones`}>
            <IconMessages size={12} /> {p.conversationCount}
          </span>
          <span className={css.cardStatChip} aria-label={`${p.linkCount} vinculados`}>
            <IconLink size={12} /> {p.linkCount}
          </span>
          <span className={css.cardStatChip} aria-label={`${p.memberCount} miembros`}>
            <IconUsers size={12} /> {p.memberCount}
          </span>
          <Text size='xs' c='dimmed' ml={2} style={{ whiteSpace: 'nowrap' }}>
            {fechaCorta(p.updatedAt)}
          </Text>
        </Group>
      </Group>
    </Card>
  );
}

export default function ProyectosPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const escritorio = useMediaQuery(CONSULTA_ESCRITORIO) ?? true;
  // Phones show the agenda (2026-12-25). Null while hydrating: nothing is painted for either layout yet.
  const phone = usePhoneScreen();
  const [datos, setDatos] = useState<ListaProyectosDto | null>(null);
  const [cargando, setCargando] = useState(true);
  const [aviso, setAviso] = useState<Aviso>(null);
  const [sinModulo, setSinModulo] = useState(false);
  // View state from the URL (2026-12-11): Back from a project and shared links restore it
  // (lib/proyectos/portfolio-state.ts). Read once, on mount; afterwards the screen writes the URL.
  const [initialUrl] = useState(() => parsePortfolioState(searchParams));
  const [estado, setEstado] = useState<'activos' | 'archivados'>(initialUrl.scope === 'archived' ? 'archivados' : 'activos');
  const [busqueda, setBusqueda] = useState(initialUrl.search);
  const [nuevoAbierto, setNuevoAbierto] = useState(false);
  // Portfolio (2026-12-10): cards or timeline, its zoom, the filters and (on the phone) whether they show.
  const [view, setView] = useState<PortfolioView>(initialUrl.view ?? 'cards');
  const [zoom, setZoom] = useState<PortfolioZoom>(initialUrl.zoom);
  const [filter, setFilter] = useState<PortfolioFilter>(initialUrl.filter);
  // "Ordenar por" (2026-12-11): priority by default, kept in the URL like the rest of the view.
  // Null = the person did not choose: the usual order of the screen (planned end on a phone).
  const defaultSort = phone ? AGENDA_SORT : DEFAULT_PORTFOLIO_SORT;
  const [chosenSort, setChosenSort] = useState<PortfolioSort | null>(() => {
    const fromUrl = searchParams.get('sort');
    return isPortfolioSort(fromUrl) ? fromUrl : null;
  });
  const sort = chosenSort ?? defaultSort;
  const setSort = (s: PortfolioSort) => setChosenSort(s === defaultSort ? null : s);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  // Full screen of the portfolio timeline (2026-12-10): zoom, filters and the chart.
  const fs = useTimelineFullscreen();
  // Without a view in the URL, the one remembered in this browser.
  useEffect(() => {
    if (!initialUrl.view) setView(readStoredView());
  }, [initialUrl.view]);

  // State -> URL (replace, no new history entry). The search is written once typing pauses.
  const [searchForUrl] = useDebouncedValue(busqueda, 300);
  const query = useMemo(
    () => serializePortfolioState({ view, zoom, scope: estado === 'archivados' ? 'archived' : 'active', search: searchForUrl, filter, sort }, '', defaultSort),
    [view, zoom, estado, searchForUrl, filter, sort, defaultSort]
  );
  const queryRef = useRef(serializePortfolioState({ ...initialUrl, view: initialUrl.view ?? 'cards' }));
  useEffect(() => {
    queryRef.current = query;
    writeLastListQuery(query);
    try {
      // Same state, keeping the keys that are not the portfolio's (e.g. "nuevo").
      const full = mergePortfolioQuery(query, window.location.search);
      if (full !== window.location.search.replace(/^\?/, '')) window.history.replaceState(window.history.state, '', `${PORTFOLIO_PATH}${full ? `?${full}` : ''}`);
    } catch {
      /* The URL could not be updated: the state lasts this visit. */
    }
  }, [query]);

  // Scroll position (2026-12-11): list (vertical) and timeline (horizontal), in sessionStorage per route.
  const listBox = useRef<HTMLDivElement>(null);
  const [savedScroll] = useState<PortfolioScroll | null>(() => readPortfolioScroll(scrollKeyOf(PORTFOLIO_PATH, queryRef.current)));
  const timelineLeft = useRef<number | null>(savedScroll?.timelineLeft ?? null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveScroll = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    // On a phone the page scrolls, not a box inside it.
    const el = phone ? document.scrollingElement : listBox.current;
    if (!el) return;
    writePortfolioScroll(scrollKeyOf(PORTFOLIO_PATH, queryRef.current), { top: el.scrollTop, timelineLeft: timelineLeft.current });
  }, [phone]);
  const scheduleSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(saveScroll, 200);
  }, [saveScroll]);
  useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
  }, []);
  useEffect(() => {
    if (!phone) return;
    window.addEventListener('scroll', scheduleSave, { passive: true });
    return () => window.removeEventListener('scroll', scheduleSave);
  }, [phone, scheduleSave]);
  // The timeline position is restored on its FIRST mount only (later mounts start around today).
  const [timelineRestore, setTimelineRestore] = useState<number | null>(savedScroll?.timelineLeft ?? null);
  const onTimelineScroll = useCallback(
    (left: number) => {
      timelineLeft.current = left;
      setTimelineRestore(null);
      scheduleSave();
    },
    [scheduleSave]
  );
  /** Opens a project, saving where the list was first. */
  const openProject = (href: string) => {
    saveScroll();
    router.push(href);
  };
  // KPI cards shown or collapsed (2026-12-11): remembered in this browser; by default open on a desktop, collapsed on a phone.
  const [kpisPref, setKpisPref] = useState<KpisPref | null>(null);
  useEffect(() => setKpisPref(readKpisPref()), []);
  const kpisHidden = kpisCollapsed(kpisPref, escritorio);
  const changeKpisCollapsed = (collapsed: boolean) => {
    const pref: KpisPref = collapsed ? 'collapsed' : 'shown';
    setKpisPref(pref);
    writeKpisPref(pref);
  };
  const changeView = (v: PortfolioView) => {
    setView(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* Blocked storage: the choice only lasts this visit. */
    }
  };
  // Catálogo de repositorios (2026-10-20): solo la administración ve el botón.
  const [catalogoAdmin, setCatalogoAdmin] = useState(false);
  const [catalogoAbierto, setCatalogoAbierto] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    void apiGet<OpcionesPermisosDto>('/api/proyectos/permisos-agentes', '', ctrl.signal).then((r) => setCatalogoAdmin(r.ok && r.data.catalogAdmin === true));
    return () => ctrl.abort();
  }, []);
  // Configuración del módulo (2026-10-20): el botón solo se pinta a quien puede configurar.
  const [puedeConfigurar, setPuedeConfigurar] = useState(false);

  useEffect(() => {
    void (async () => {
      const r = await apiGet<AccesoConfigDto>('/api/proyectos/configuracion', '');
      setPuedeConfigurar(r.ok && r.data.companies.length > 0);
    })();
  }, []);

  const cargar = useCallback(async (est: 'activos' | 'archivados') => {
    setCargando(true);
    const r = await apiGet<ListaProyectosDto>(`/api/proyectos${est === 'archivados' ? '?archivados=1' : ''}`, 'No se pudieron cargar los proyectos.');
    setCargando(false);
    if (r.ok) {
      setDatos(r.data);
      setSinModulo(false);
    } else if (r.status === 404 || r.status === 403) {
      setSinModulo(true);
    } else if (r.error) {
      setAviso({ tipo: 'error', texto: r.error });
    }
  }, []);

  // A phone always lists the active projects; the archived ones are a section with its own request.
  const listScope = phone ? 'activos' : estado;
  useEffect(() => {
    if (phone !== null) void cargar(listScope);
  }, [cargar, listScope, phone]);

  const [archived, setArchived] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error'; projects: ProyectoResumenDto[] }>({ status: 'idle', projects: [] });
  const searching = busqueda.trim() !== '';
  // Loaded when the section opens, and when a search starts, so the search covers them too.
  const archivedNeeded = phone === true && !sinModulo && (estado === 'archivados' || searching) && archived.status === 'idle';
  useEffect(() => {
    if (!archivedNeeded) return;
    setArchived({ status: 'loading', projects: [] });
    void apiGet<ListaProyectosDto>('/api/proyectos?archivados=1', '').then((r) =>
      setArchived(r.ok ? { status: 'ready', projects: r.data.projects } : { status: 'error', projects: [] })
    );
  }, [archivedNeeded]);

  // «?nuevo=1» abre de una vez el cuadro de nuevo proyecto (enlace directo).
  useEffect(() => {
    if (searchParams.get('nuevo') === '1') setNuevoAbierto(true);
  }, [searchParams]);

  // Estado en vivo de los agentes (2026-10-20): lo que trajo la lista y lo que entrega el pulso.
  const semillaEstados = useMemo(() => (datos?.projects ?? []).flatMap((p) => p.trabajando ?? []), [datos]);
  const estados = useEstadosAgentes(semillaEstados);
  const estadosPorProyecto = useMemo(() => {
    const m = new Map<number, EstadoAgenteProyectoDto[]>();
    for (const e of estados.values()) m.set(e.idProject, [...(m.get(e.idProject) ?? []), e]);
    return m;
  }, [estados]);

  const today = datos?.projects.find((p) => p.schedule)?.schedule?.today ?? hoyBogota();
  // The portfolio (KPIs, filters, timeline) is for active projects that carry a schedule.
  const portfolio = listScope === 'activos' && (datos?.projects ?? []).some((p) => p.schedule);
  const kpis = useMemo(
    () => portfolioKpis((datos?.projects ?? []).map(portfolioItemOf).filter((x): x is PortfolioItem => x !== null), today),
    [datos, today]
  );
  const companyOptions = useMemo(() => {
    const m = new Map<number, string>();
    for (const p of datos?.projects ?? []) m.set(p.company.idCompany, p.company.companyName);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'es')).map(([id, name]) => ({ value: String(id), label: name }));
  }, [datos]);
  const responsibleOptions = useMemo(() => {
    const m = new Map<string, PersonaAvatarDto>();
    for (const p of datos?.projects ?? []) for (const r of responsiblesOf(p)) if (!m.has(r.id)) m.set(r.id, r);
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [datos]);
  // The list scroll is restored once, when the first data is painted.
  const scrollRestored = useRef(false);
  useLayoutEffect(() => {
    if (scrollRestored.current || !datos) return;
    // The open archived section is part of the height: wait for it.
    if (phone && (archivedNeeded || archived.status === 'loading')) return;
    scrollRestored.current = true;
    const el = phone ? document.scrollingElement : listBox.current;
    if (el && savedScroll && savedScroll.top > 0) el.scrollTop = savedScroll.top;
  }, [datos, savedScroll, phone, archivedNeeded, archived.status]);

  const kpiActive = activeKpi(filter);
  const toggleKpi = (k: KpiKey) => setFilter(kpiActive === k ? EMPTY_PORTFOLIO_FILTER : filterForKpi(k));
  const activeFilters = countActiveFilters(filter);

  const filtrados = useMemo(
    () => sortPortfolioProjects(filterPortfolioProjects(datos?.projects ?? [], filter, busqueda, portfolio), sort),
    [datos, busqueda, portfolio, filter, sort]
  );
  // A priority changed from a card or a timeline row (2026-12-11): the list re-sorts with the answer.
  const applySchedule = useCallback((idProject: number, schedule: ProjectScheduleDto) => {
    setDatos((d) => (d ? { ...d, projects: d.projects.map((p) => (p.idProject === idProject ? { ...p, schedule } : p)) } : d));
  }, []);
  const showError = useCallback((texto: string) => setAviso({ tipo: 'error', texto }), []);
  const timelineRows = useMemo<PortfolioRow[]>(
    () => filtrados.filter((p) => p.schedule).map((p) => ({ project: p, schedule: p.schedule! })),
    [filtrados]
  );
  const showTimeline = portfolio && view === 'timeline';
  const visibleArchived = useMemo(
    () => ({ status: archived.status, projects: sortPortfolioProjects(filterPortfolioProjects(archived.projects, filter, busqueda, portfolio), sort) }),
    [archived, filter, busqueda, portfolio, sort]
  );
  const { unread, markAllRead } = useProjectUnread(phone === true);
  const readAll = async () => {
    if (!(await markAllRead())) showError('No se pudieron marcar los mensajes como leídos. Intente de nuevo.');
  };
  const { busy: exportBusy, download } = usePortfolioExport({ filter, search: busqueda, sort, onError: showError });

  // El asistente es opcional desde el 2026-11-10: basta el permiso del módulo en alguna empresa.
  const puedeCrear = (datos?.companies.length ?? 0) > 0;

  const botonNuevo = (
    <Button
      leftSection={<IconFolderPlus size={18} />}
      onClick={() => setNuevoAbierto(true)}
      disabled={!puedeCrear}
      style={{ flexShrink: 0 }}
      data-testid='proyectos-nuevo'
    >
      {escritorio ? 'Nuevo proyecto' : 'Nuevo'}
    </Button>
  );

  const irAConfigurar = () => router.push('/process/proyectos/configuracion');
  const botonConfigurar = !puedeConfigurar ? null : escritorio ? (
    <Button variant='default' leftSection={<IconSettings size={18} />} onClick={irAConfigurar} style={{ flexShrink: 0 }} data-testid='proyectos-configuracion'>
      Configuración
    </Button>
  ) : (
    <ActionIcon variant='default' size={36} radius='md' onClick={irAConfigurar} aria-label='Configuración de Proyectos' data-testid='proyectos-configuracion'>
      <IconSettings size={18} />
    </ActionIcon>
  );

  return (
    <div className={`${css.pantalla}${phone ? ` ${css.phoneScreen}` : phone === null ? ` ${css.screenPending}` : ''}`}>
      {phone && (
        <ProjectsPhoneHeader
          search={busqueda}
          onSearch={setBusqueda}
          activeFilters={portfolio ? activeFilters : 0}
          onClearFilters={() => setFilter(EMPTY_PORTFOLIO_FILTER)}
          onOpenFilters={() => setFilterSheetOpen(true)}
          view={view}
          onViewChange={changeView}
          exporting={exportBusy !== null}
          onExport={(format) => void download(format)}
          hasPortfolio={portfolio}
          onRepositories={!sinModulo && catalogoAdmin ? () => setCatalogoAbierto(true) : undefined}
          onSettings={puedeConfigurar ? irAConfigurar : undefined}
          onMarkAllRead={unread.total > 0 ? () => void readAll() : undefined}
          canCreate={!sinModulo && puedeCrear}
          onCreate={() => setNuevoAbierto(true)}
        />
      )}
      {!phone && <Encabezado
        titulo='Proyectos'
        derecha={
          botonConfigurar || !sinModulo ? (
            <Group gap='xs' wrap='nowrap' style={{ flexShrink: 0 }}>
              {botonConfigurar}
              {!sinModulo && catalogoAdmin && (
                <Button variant='default' leftSection={<IconBrandGithub size={18} />} onClick={() => setCatalogoAbierto(true)} data-testid='proyectos-repositorios'>
                  {escritorio ? 'Repositorios' : 'Repos'}
                </Button>
              )}
              {!sinModulo && botonNuevo}
            </Group>
          ) : undefined
        }
      />}

      {!phone && <div className={css.barra}>
        <TextInput
          className={css.buscador}
          placeholder='Buscar por nombre, empresa o asistente'
          leftSection={<IconSearch size={16} />}
          value={busqueda}
          onChange={(e) => setBusqueda(e.currentTarget.value)}
          aria-label='Buscar proyectos'
          radius='xl'
        />
        <SegmentedControl
          value={estado}
          onChange={(v) => setEstado(v as 'activos' | 'archivados')}
          data={[
            { value: 'activos', label: 'Activos' },
            { value: 'archivados', label: 'Archivados' },
          ]}
          radius='xl'
          aria-label='Estado de los proyectos'
        />
        {portfolio && (
          <SegmentedControl
            value={view}
            onChange={(v) => changeView(v === 'timeline' ? 'timeline' : 'cards')}
            data={[
              { value: 'cards', label: <Group gap={6} wrap='nowrap'><IconLayoutGrid size={16} />{escritorio && <span>Tarjetas</span>}</Group> },
              { value: 'timeline', label: <Group gap={6} wrap='nowrap'><IconTimeline size={16} />{escritorio && <span>Línea de tiempo</span>}</Group> },
            ]}
            radius='xl'
            aria-label='Vista de los proyectos'
            data-testid='portafolio-vista'
          />
        )}
        {portfolio && (
          <PortfolioExportMenu filter={filter} search={busqueda} sort={sort} compact={!escritorio} onError={(texto) => setAviso({ tipo: 'error', texto })} />
        )}
        {portfolio && !escritorio && (
          <Button
            variant={activeFilters > 0 ? 'light' : 'default'}
            radius='xl'
            leftSection={<IconAdjustmentsHorizontal size={16} />}
            onClick={() => setFiltersOpen((o) => !o)}
            aria-expanded={filtersOpen}
            data-testid='portafolio-ver-filtros'
          >
            Filtros{activeFilters > 0 ? ` (${activeFilters})` : ''}
          </Button>
        )}
      </div>}

      {portfolio && !phone && (
        <>
          <PortfolioKpiSection
            kpis={kpis}
            active={kpiActive}
            onToggle={toggleKpi}
            collapsed={kpisHidden}
            onCollapsedChange={changeKpisCollapsed}
            extra={<StatusScopeControl filter={filter} onChange={setFilter} />}
          />
          {/* In full screen the filters move into the timeline frame (only that element is shown). */}
          {!fs.active && (
            <Collapse in={escritorio || filtersOpen}>
              <PortfolioFilters filter={filter} onChange={setFilter} companies={companyOptions} responsibles={responsibleOptions} sort={sort} onSortChange={setSort} />
            </Collapse>
          )}
        </>
      )}

      {aviso && (
        <div style={{ padding: '0 4px' }}>
          <AvisoArriba aviso={aviso} onClose={() => setAviso(null)} />
        </div>
      )}

      <div className={css.listaScroll} data-testid='proyectos-lista' ref={listBox} onScroll={scheduleSave}>
        {sinModulo ? (
          <Stack align='center' gap={8} py={48} px='md'>
            <ThemeIcon size={48} radius='xl' variant='light' color='gray'>
              <IconFolders size={26} />
            </ThemeIcon>
            <Text fw={600}>Proyectos no está habilitado para usted</Text>
            <Text size='sm' c='dimmed' ta='center' maw={420}>
              Pida a Tecnología el permiso Proyectos en Administración → Usuarios, para la empresa donde va a trabajar.
            </Text>
          </Stack>
        ) : cargando && !datos ? (
          <EsqueletoTarjetas />
        ) : showTimeline && (filtrados.length > 0 || activeFilters > 0) ? (
          <TimelineFrame fs={fs} title='Portafolio de proyectos · línea de tiempo' testId='portafolio-marco'>
            <Group gap='xs' px={4} wrap='wrap' justify='space-between'>
              <Group gap='xs' wrap='wrap'>
                <SegmentedControl value={zoom} onChange={(v) => setZoom(v as PortfolioZoom)} data={PORTFOLIO_ZOOMS.map((z) => ({ value: z, label: PORTFOLIO_ZOOM_LABELS[z] }))} size='xs' data-testid='portafolio-zoom' />
                {fs.active ? (
                  <>
                    <PortfolioExportMenu filter={filter} search={busqueda} sort={sort} compact onError={(texto) => setAviso({ tipo: 'error', texto })} />
                    {!escritorio && (
                      <Button
                        variant={activeFilters > 0 ? 'light' : 'default'}
                        size='xs'
                        leftSection={<IconAdjustmentsHorizontal size={14} />}
                        onClick={() => setFiltersOpen((o) => !o)}
                        aria-expanded={filtersOpen}
                      >
                        Filtros{activeFilters > 0 ? ` (${activeFilters})` : ''}
                      </Button>
                    )}
                  </>
                ) : (
                  <FullscreenButton fs={fs} compact={!escritorio} testId='portafolio-pantalla-completa' />
                )}
              </Group>
              <PortfolioLegend />
            </Group>
            {fs.active && (escritorio || filtersOpen) && (
              <PortfolioFilters filter={filter} onChange={setFilter} companies={companyOptions} responsibles={responsibleOptions} sort={sort} onSortChange={setSort} />
            )}
            <div className={cssTimeline.fullscreenBody}>
              {filtrados.length === 0 ? (
                <Stack align='center' gap={8} py={48} px='md'>
                  <Text fw={600}>Ningún proyecto coincide con los filtros</Text>
                  <Button variant='light' onClick={() => setFilter(EMPTY_PORTFOLIO_FILTER)}>
                    Limpiar filtros
                  </Button>
                </Stack>
              ) : (
                <PortfolioGantt
                  rows={timelineRows}
                  today={today}
                  zoom={zoom}
                  sort={sort}
                  onScheduleSaved={applySchedule}
                  onError={showError}
                  onFitAll={() => setZoom('all')}
                  onOpen={(id) => openProject(`/process/proyectos/${id}?seccion=cronograma`)}
                  restoreScrollLeft={timelineRestore}
                  onScrollLeftChange={onTimelineScroll}
                />
              )}
            </div>
          </TimelineFrame>
        ) : phone && datos ? (
          <ProjectsAgenda
            projects={filtrados}
            archived={visibleArchived}
            archivedOpen={estado === 'archivados'}
            onArchivedToggle={() => setEstado(estado === 'archivados' ? 'activos' : 'archivados')}
            onArchivedRetry={() => setArchived({ status: 'idle', projects: [] })}
            sort={sort}
            today={today}
            searching={searching}
            filtering={portfolio && activeFilters > 0}
            statesByProject={estadosPorProyecto}
            unread={unread}
            onOpen={saveScroll}
            onClearFilters={() => setFilter(EMPTY_PORTFOLIO_FILTER)}
            emptyText={
              <Stack align='center' gap={8} py={40}>
                <Text fw={600}>Todavía no tiene proyectos</Text>
                <Text size='sm' c='dimmed' ta='center'>
                  Un proyecto reúne a las personas, los asistentes, los archivos y los correos y solicitudes de un mismo tema.
                </Text>
                {puedeCrear && (
                  <Button mt='xs' variant='light' leftSection={<IconFolderPlus size={18} />} onClick={() => setNuevoAbierto(true)}>
                    Crear el primero
                  </Button>
                )}
              </Stack>
            }
          />
        ) : filtrados.length === 0 && activeFilters > 0 && portfolio ? (
          <Stack align='center' gap={8} py={48} px='md'>
            <Text fw={600}>Ningún proyecto coincide con los filtros</Text>
            <Button variant='light' onClick={() => setFilter(EMPTY_PORTFOLIO_FILTER)}>
              Limpiar filtros
            </Button>
          </Stack>
        ) : filtrados.length === 0 ? (
          <Stack align='center' gap={8} py={48} px='md'>
            <ThemeIcon size={48} radius='xl' variant='light'>
              <IconFolders size={26} />
            </ThemeIcon>
            <Text fw={600}>{busqueda ? 'Ningún proyecto coincide con la búsqueda' : estado === 'archivados' ? 'No tiene proyectos archivados' : 'Todavía no tiene proyectos'}</Text>
            {!busqueda && estado === 'activos' && (
              <Text size='sm' c='dimmed' ta='center' maw={460}>
                Un proyecto reúne a las personas, los asistentes, los archivos y los correos y solicitudes de un mismo tema, con
                conversaciones que no se mezclan con las demás.
              </Text>
            )}
            {!busqueda && estado === 'activos' && puedeCrear && (
              <Button mt='xs' variant='light' leftSection={<IconFolderPlus size={18} />} onClick={() => setNuevoAbierto(true)}>
                Crear el primero
              </Button>
            )}
          </Stack>
        ) : (
          <div className={css.rejilla} style={cargando ? { opacity: 0.6 } : undefined}>
            {filtrados.map((p) => (
              <TarjetaProyecto
                key={p.idProject}
                p={p}
                estados={estadosPorProyecto.get(p.idProject) ?? []}
                onAbrir={() => openProject(`/process/proyectos/${p.idProject}`)}
                onScheduleSaved={(s) => applySchedule(p.idProject, s)}
                onError={showError}
              />
            ))}
          </div>
        )}
      </div>

      {phone && (
        <ProjectsFilterSheet
          opened={filterSheetOpen}
          onClose={() => setFilterSheetOpen(false)}
          filter={filter}
          onChange={setFilter}
          sort={sort}
          onSortChange={setSort}
          companies={companyOptions}
          responsibles={responsibleOptions}
          matches={filtrados.length}
        />
      )}
      {catalogoAdmin && <CatalogoReposModal opened={catalogoAbierto} onClose={() => setCatalogoAbierto(false)} />}
      {datos && (
        <NuevoProyectoModal
          opened={nuevoAbierto}
          datos={datos}
          onClose={() => setNuevoAbierto(false)}
          onCreado={(id, equipoPedido, logoFailed) => {
            setNuevoAbierto(false);
            router.push(`/process/proyectos/${id}?creado=${equipoPedido ? 'equipo' : '1'}${logoFailed ? '&logo=fallo' : ''}`);
          }}
        />
      )}
    </div>
  );
}

/** Legend of the portfolio timeline: health colors while open, status colors once closed. */
function PortfolioLegend() {
  const items: { label: string; color: string; hatched?: boolean }[] = [
    { label: 'Al día', color: 'teal' },
    { label: 'En riesgo', color: 'orange' },
    { label: 'Atrasado', color: 'red' },
    { label: 'Finalizado', color: 'green' },
    { label: 'Cancelado', color: 'dark' },
  ];
  return (
    <Group gap={12} wrap='wrap' aria-label='Colores de la línea de tiempo' data-testid='portafolio-leyenda'>
      {items.map((i) => (
        <Group key={i.label} gap={4} wrap='nowrap'>
          <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: `var(--mantine-color-${i.color}-filled)` }} />
          <Text size='xs' c='dimmed'>
            {i.label}
          </Text>
        </Group>
      ))}
      <Group gap={4} wrap='nowrap'>
        <span style={{ display: 'inline-block', width: 14, height: 8, borderRadius: 2, background: 'repeating-linear-gradient(45deg, var(--mantine-color-red-filled) 0 3px, transparent 3px 6px)' }} />
        <Text size='xs' c='dimmed'>
          Atraso sobre el fin planeado
        </Text>
      </Group>
      <Group gap={4} wrap='nowrap'>
        <span style={{ display: 'inline-block', width: 3, height: 12, borderRadius: 2, background: 'var(--mantine-color-text)' }} />
        <Text size='xs' c='dimmed'>
          Cierre real
        </Text>
      </Group>
      <Group gap={4} wrap='nowrap'>
        <span style={{ display: 'inline-block', width: 2, height: 12, background: 'var(--mantine-color-red-filled)' }} />
        <Text size='xs' c='dimmed'>
          Hoy
        </Text>
      </Group>
    </Group>
  );
}
