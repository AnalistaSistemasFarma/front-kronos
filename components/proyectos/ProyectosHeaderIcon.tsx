'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  ActionIcon,
  Badge,
  Box,
  Drawer,
  Group,
  Indicator,
  Loader,
  Popover,
  ScrollArea,
  Text,
  ThemeIcon,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconArrowUpRight, IconCheck, IconChevronRight, IconFolders, IconMessages, IconRobot, IconUser, IconUsers } from '@tabler/icons-react';
import bubbleStyles from './projectsBubble.module.css';
import { apiGet } from './api';
import PhoneTab from '../layout/PhoneTab';
import { PHONE_TAB_ORDER } from '../../lib/navigation/phoneTabBar';
import { BREAK_LONG_WORDS } from '../../lib/ui/popoverWidth';
import ProjectLogo from './ProjectLogo';
import CompanyMark from './CompanyMark';
import ProjectLaunchOverlay, { type ProjectLaunch } from './ProjectLaunchOverlay';
import { PROJECT_READY_EVENT, prefetchProjectDetail } from './projectPrefetch';
import { PROJECT_LOGO_CHANGED_EVENT } from './ProjectLogoField';
import type { ListaProyectosDto, ProyectoResumenDto } from '../../lib/proyectos/tipos';
import { chatFetch } from '../../lib/chat/client';
import {
  EVENTO_ACTIVIDAD_PROYECTOS,
  EVENTO_PROYECTO_LEIDO,
  ICONO_PROYECTOS_ANTIRREBOTE_MS,
  ICONO_PROYECTOS_RETRASO_MS,
  ICONO_PROYECTOS_TTL_MS,
  PROYECTOS_HREF,
  ariaIconoProyectos,
  borrarEstado,
  debeMostrarIconoProyectos,
  estadoDesdeRespuesta,
  estadoVencido,
  etiquetaNoLeidos,
  guardarEstado,
  horaCorta,
  leerEstadoGuardado,
  sinConversacion,
  urlConversacion,
  type EstadoIconoProyectos,
  type ItemNoLeidoDto,
} from '../../lib/proyectos/iconoHeader';
import AgentAvatar from '../chat/AgentAvatar';
import { LineaEstadoAgente } from './EstadoAgente';
import { useEstadosAgentes } from './useEstadosAgentes';
import {
  textoSubagentes,
  vistaEstadoAgente,
  type EstadoAgenteProyectoDto,
} from '../../lib/proyectos/estado-agente';

/**
 * Acceso directo al módulo «Proyectos» en la cabecera, junto al Correo y la
 * campana (2026-10-19, Nicolás Rivera). Mismo aspecto que ellos: ActionIcon
 * «subtle» gris, icono Tabler de 18 px (la carpeta del menú de Procesos),
 * tooltip y contador rojo con las conversaciones que tienen mensajes nuevos.
 *
 * Al tocarlo abre el panel con esas conversaciones (proyecto, conversación y
 * asistente, quién escribió, un fragmento y la hora) con las mismas clases de la
 * campana; en el celular el panel sale como hoja inferior. Solo aparece si el
 * servidor confirma el permiso del módulo (lib/proyectos/iconoHeader.ts).
 */

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

// Compartido entre montajes (la cabecera se vuelve a montar al cambiar de layout).
let memoria: EstadoIconoProyectos | null = null;
let enVuelo: Promise<EstadoIconoProyectos | null> | null = null;

async function consultar(email: string): Promise<EstadoIconoProyectos | null> {
  if (enVuelo) return enVuelo;
  enVuelo = (async () => {
    try {
      const res = await chatFetch('/api/proyectos/no-leidos');
      // 429 / 5xx: no se cambia lo que ya se sabía (fallo silencioso).
      if (res.status === 429 || res.status >= 500) return null;
      const body = res.status === 200 ? await res.json().catch(() => null) : null;
      const e = estadoDesdeRespuesta(email, res.status, body, Date.now());
      memoria = e;
      guardarEstado(storage(), e);
      return e;
    } catch {
      return null;
    } finally {
      enVuelo = null;
    }
  })();
  return enVuelo;
}

type Panel = { cargando: boolean; error: boolean; items: ItemNoLeidoDto[] };

// Agentes trabajando (2026-10-20): lo último que trajo el panel, compartido entre montajes.
let memoriaTrabajando: EstadoAgenteProyectoDto[] = [];
// Cached recent projects for instant hover-bubble rendering across route changes. Older than
// RECENT_TTL_MS it is still shown right away, and refreshed in the background.
let cachedProjectsForEmail: { email: string; projects: ProyectoResumenDto[]; at: number } | null = null;
const RECENT_TTL_MS = 60_000;
// Minimum gap between unread-detail reloads when the bubble opens on hover.
const PANEL_RELOAD_MS = 10_000;

export default function ProyectosHeaderIcon({ tabSlot = null }: { /** Phone bottom bar: draw a tab there instead of the icon. */ tabSlot?: HTMLElement | null }) {
  const { data: session, status } = useSession();
  const email = session?.user?.email ?? null;
  const pathname = usePathname();
  const router = useRouter();
  const celular = useMediaQuery('(max-width: 48em)') ?? false;
  const [estado, setEstado] = useState<EstadoIconoProyectos | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [bubbleOpen, setBubbleOpen] = useState(false);
  const [hoveredProjectId, setHoveredProjectId] = useState<number | null>(null);
  const [recentProjects, setRecentProjects] = useState<ProyectoResumenDto[]>(() =>
    email && cachedProjectsForEmail?.email.toLowerCase() === email.toLowerCase() ? cachedProjectsForEmail.projects : []
  );
  const [loadingRecent, setLoadingRecent] = useState(false);
  const [panel, setPanel] = useState<Panel>({ cargando: false, error: false, items: [] });
  const [marcando, setMarcando] = useState(false);
  // «Orus está trabajando…» (2026-10-20): semilla del panel + lo que entrega el pulso del chat.
  const [semillaTrabajando, setSemillaTrabajando] = useState<EstadoAgenteProyectoDto[]>(() => memoriaTrabajando);
  const estadosAgentes = useEstadosAgentes(semillaTrabajando);
  const trabajando = [...estadosAgentes.values()]
    .filter((e) => vistaEstadoAgente(e, e.agent.displayName).trabajando)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const emailRef = useRef(email);
  emailRef.current = email;
  const abiertoRef = useRef(abierto);
  abiertoRef.current = abierto;
  // Quick-access bubble open (hover): it also shows the unread details, so it counts as «open».
  const bubbleOpenRef = useRef(bubbleOpen);
  bubbleOpenRef.current = bubbleOpen;
  // Last time the unread details were requested (any trigger), to throttle reloads on hover.
  const panelRequestedAtRef = useRef(0);
  const bubbleCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aplicar = useCallback(
    (e: EstadoIconoProyectos | null, paraEmail: string) => {
      if (e && emailRef.current === paraEmail) setEstado(e);
    },
    []
  );

  const cargarPanel = useCallback(async () => {
    const paraEmail = emailRef.current;
    if (!paraEmail) return;
    panelRequestedAtRef.current = Date.now();
    setPanel((p) => ({ ...p, cargando: true, error: false }));
    try {
      const res = await chatFetch('/api/proyectos/no-leidos?detalle=1');
      const body = res.ok ? await res.json().catch(() => null) : null;
      if (emailRef.current !== paraEmail) return;
      if (!body) {
        setPanel((p) => ({ ...p, cargando: false, error: true }));
        return;
      }
      const e = estadoDesdeRespuesta(paraEmail, res.status, body, Date.now());
      memoria = e;
      guardarEstado(storage(), e);
      setEstado(e);
      setPanel({ cargando: false, error: false, items: Array.isArray(body.items) ? (body.items as ItemNoLeidoDto[]) : [] });
      if (Array.isArray(body.trabajando)) {
        memoriaTrabajando = body.trabajando as EstadoAgenteProyectoDto[];
        setSemillaTrabajando(memoriaTrabajando);
      }
    } catch {
      setPanel((p) => ({ ...p, cargando: false, error: true }));
    }
  }, []);

  // Estado guardado (instantáneo) y primera consulta diferida.
  useEffect(() => {
    if (status !== 'authenticated' || !email) {
      if (status === 'unauthenticated') {
        memoria = null;
        borrarEstado(storage());
      }
      setEstado(null);
      return;
    }
    const guardado = memoria ?? leerEstadoGuardado(storage());
    if (guardado && guardado.email.toLowerCase() === email.toLowerCase()) setEstado(guardado);
    if (!estadoVencido(guardado, email, Date.now())) return;
    let cancelado = false;
    const t = setTimeout(() => {
      void consultar(email).then((e) => {
        if (!cancelado) aplicar(e, email);
      });
    }, ICONO_PROYECTOS_RETRASO_MS);
    return () => {
      cancelado = true;
      clearTimeout(t);
    };
  }, [status, email, aplicar]);

  // Refresco de respaldo: al volver a la pestaña, al navegar y cada TTL, solo si la caché venció.
  useEffect(() => {
    if (status !== 'authenticated' || !email) return;
    const refrescar = () => {
      if (document.visibilityState !== 'visible') return;
      if (!estadoVencido(memoria, email, Date.now())) return;
      void consultar(email).then((e) => aplicar(e, email));
    };
    document.addEventListener('visibilitychange', refrescar);
    const intervalo = setInterval(refrescar, ICONO_PROYECTOS_TTL_MS);
    return () => {
      document.removeEventListener('visibilitychange', refrescar);
      clearInterval(intervalo);
    };
  }, [status, email, aplicar]);

  useEffect(() => {
    if (status !== 'authenticated' || !email || !memoria) return;
    if (!estadoVencido(memoria, email, Date.now())) return;
    void consultar(email).then((e) => aplicar(e, email));
  }, [pathname, status, email, aplicar]);

  // Avisos al instante: el pulso del chat (mensaje nuevo en un proyecto) y la lectura de una conversación.
  useEffect(() => {
    if (status !== 'authenticated' || !email) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const alAviso = () => {
      // Sin el módulo (403 ya confirmado) no hay nada que contar.
      if (memoria && !memoria.visible) return;
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        t = null;
        // Details only when someone is looking (panel or bubble open). Closed: just the count,
        // the light query, for every person on every screen. Opening the bubble reloads the
        // details, so its preview is never stale.
        if (abiertoRef.current || bubbleOpenRef.current) void cargarPanel();
        else void consultar(email).then((e) => aplicar(e, email));
      }, ICONO_PROYECTOS_ANTIRREBOTE_MS);
    };
    window.addEventListener(EVENTO_ACTIVIDAD_PROYECTOS, alAviso);
    window.addEventListener(EVENTO_PROYECTO_LEIDO, alAviso);
    return () => {
      if (t) clearTimeout(t);
      window.removeEventListener(EVENTO_ACTIVIDAD_PROYECTOS, alAviso);
      window.removeEventListener(EVENTO_PROYECTO_LEIDO, alAviso);
    };
  }, [status, email, aplicar, cargarPanel]);

  useEffect(() => {
    setAbierto(false);
    setBubbleOpen(false);
  }, [pathname]);

  useEffect(() => {
    return () => {
      if (bubbleCloseTimerRef.current) clearTimeout(bubbleCloseTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onLogoChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<{ idProject?: number; logoVersion?: string | null }>).detail;
      if (!detail || typeof detail.idProject !== 'number') return;
      const { idProject, logoVersion = null } = detail;
      const updateList = (list: ProyectoResumenDto[]) =>
        list.map((p) => (p.idProject === idProject ? { ...p, logoVersion } : p));
      if (cachedProjectsForEmail) {
        cachedProjectsForEmail = {
          ...cachedProjectsForEmail,
          projects: updateList(cachedProjectsForEmail.projects),
        };
      }
      setRecentProjects((prev) => updateList(prev));
    };
    window.addEventListener(PROJECT_LOGO_CHANGED_EVENT, onLogoChanged);
    return () => window.removeEventListener(PROJECT_LOGO_CHANGED_EVENT, onLogoChanged);
  }, []);

  // «Opening the app» animation when a project is opened from the bubble (2026-12-03).
  const [launch, setLaunch] = useState<ProjectLaunch | null>(null);
  const launchRef = useRef(launch);
  launchRef.current = launch;
  const launchTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const prefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const endLaunch = useCallback(() => {
    setLaunch((current) => (current && !current.leaving ? { ...current, leaving: true } : current));
    launchTimersRef.current.push(setTimeout(() => setLaunch(null), 320));
  }, []);

  useEffect(() => {
    const onReady = (ev: Event) => {
      const id = (ev as CustomEvent<{ idProject?: number }>).detail?.idProject;
      if (launchRef.current && launchRef.current.idProject === id) endLaunch();
    };
    window.addEventListener(PROJECT_READY_EVENT, onReady);
    const timers = launchTimersRef.current;
    return () => {
      window.removeEventListener(PROJECT_READY_EVENT, onReady);
      timers.forEach((t) => clearTimeout(t));
      if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current);
    };
  }, [endLaunch]);

  /** Hover: the route code right away, the project data after a short rest (not while sweeping across). */
  const warmProject = useCallback(
    (idProject: number) => {
      router.prefetch(`/process/proyectos/${idProject}`);
      if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = setTimeout(() => {
        prefetchTimerRef.current = null;
        prefetchProjectDetail(idProject);
      }, 150);
    },
    [router]
  );

  const coolProject = useCallback(() => {
    if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current);
    prefetchTimerRef.current = null;
  }, []);

  const loadRecentProjects = useCallback(async () => {
    const forEmail = emailRef.current;
    if (!forEmail) return;
    const cached =
      cachedProjectsForEmail && cachedProjectsForEmail.email.toLowerCase() === forEmail.toLowerCase() ? cachedProjectsForEmail : null;
    if (cached) {
      setRecentProjects(cached.projects);
      if (Date.now() - cached.at < RECENT_TTL_MS) return;
    }
    if (!cached) setLoadingRecent(true);
    try {
      const res = await apiGet<ListaProyectosDto>('/api/proyectos');
      if (emailRef.current !== forEmail) return;
      if (res.ok && Array.isArray(res.data.projects)) {
        cachedProjectsForEmail = { email: forEmail, projects: res.data.projects, at: Date.now() };
        setRecentProjects(res.data.projects);
      }
    } finally {
      if (emailRef.current === forEmail) setLoadingRecent(false);
    }
  }, []);

  if (!debeMostrarIconoProyectos(email, estado)) return null;

  const noLeidos = estado?.noLeidos ?? null;
  const etiqueta = etiquetaNoLeidos(noLeidos);

  const activo = pathname?.startsWith(PROYECTOS_HREF) ?? false;

  if (tabSlot) {
    return (
      <PhoneTab
        slot={tabSlot}
        order={PHONE_TAB_ORDER.projects}
        href={PROYECTOS_HREF}
        icon={IconFolders}
        label='Proyectos'
        badge={etiqueta}
        active={activo}
        ariaLabel={ariaIconoProyectos(noLeidos)}
        testId='header-proyectos'
      />
    );
  }

  const openBubble = () => {
    if (celular || abierto) return;
    if (bubbleCloseTimerRef.current) {
      clearTimeout(bubbleCloseTimerRef.current);
      bubbleCloseTimerRef.current = null;
    }
    setBubbleOpen(true);
    void loadRecentProjects();
    // Opening refreshes the unread details so the preview is current, at most once every
    // PANEL_RELOAD_MS: moving the mouse in and out does not fire a request each time.
    if (Date.now() - panelRequestedAtRef.current >= PANEL_RELOAD_MS) void cargarPanel();
  };

  const scheduleCloseBubble = () => {
    if (bubbleCloseTimerRef.current) clearTimeout(bubbleCloseTimerRef.current);
    bubbleCloseTimerRef.current = setTimeout(() => {
      bubbleCloseTimerRef.current = null;
      setBubbleOpen(false);
      setHoveredProjectId(null);
    }, 180);
  };

  const alternar = () => {
    const abrir = !abierto;
    setBubbleOpen(false);
    setAbierto(abrir);
    if (abrir) {
      void cargarPanel();
    }
  };

  const abrirConversacion = (item: ItemNoLeidoDto) => {
    const r = sinConversacion(memoria ?? estado, panel.items, item.idConversation);
    if (r.estado) {
      memoria = r.estado;
      guardarEstado(storage(), r.estado);
      setEstado(r.estado);
    }
    setPanel((p) => ({ ...p, items: r.items }));
    setAbierto(false);
    router.push(urlConversacion(item.idProject, item.idConversation));
  };

  const abrirTrabajando = (e: EstadoAgenteProyectoDto) => {
    setAbierto(false);
    router.push(urlConversacion(e.idProject, e.idConversation));
  };

  const marcarTodo = async () => {
    if (marcando) return;
    setMarcando(true);
    try {
      const res = await chatFetch('/api/proyectos/no-leidos', { method: 'POST', body: JSON.stringify({ accion: 'leer-todo' }) });
      if (res.ok) await cargarPanel();
    } finally {
      setMarcando(false);
    }
  };

  const textoTrabajando =
    trabajando.length === 0 ? '' : trabajando.length === 1 ? `${trabajando[0].agent.displayName} está trabajando` : `${trabajando.length} asistentes trabajando`;
  const boton = (
    <Indicator label={etiqueta ?? undefined} size={16} disabled={!etiqueta} color='red' offset={4}>
      <Indicator
        position='bottom-end'
        size={8}
        offset={6}
        color='blue'
        processing
        disabled={trabajando.length === 0}
        withBorder
        data-testid='header-proyectos-trabajando'
      >
      <Tooltip label={textoTrabajando ? `Proyectos · ${textoTrabajando}` : 'Proyectos'} withArrow disabled={abierto || bubbleOpen}>
        <ActionIcon
          variant='subtle'
          color='gray'
          onClick={alternar}
          aria-label={textoTrabajando ? `${ariaIconoProyectos(noLeidos)}. ${textoTrabajando}` : ariaIconoProyectos(noLeidos)}
          aria-haspopup='dialog'
          aria-expanded={abierto}
          aria-current={activo ? 'page' : undefined}
          data-testid='header-proyectos'
        >
          <IconFolders size={18} />
        </ActionIcon>
      </Tooltip>
      </Indicator>
    </Indicator>
  );

  const contenido = (
    <>
      <div className='notification-bell-header border-b border-[var(--app-border)]'>
        <Group justify='space-between' wrap='nowrap' gap='xs' px='md' py='sm'>
          <Text size='sm' fw={600} className='notification-bell-text' style={{ flexShrink: 0 }}>
            Mensajes nuevos
          </Text>
          {panel.items.length > 0 && (
            <UnstyledButton onClick={() => void marcarTodo()} disabled={marcando} data-testid='proyectos-leer-todo'>
              <Group gap={4}>
                {marcando ? <Loader size={12} /> : <IconCheck size={14} className='notification-bell-accent' />}
                <Text size='xs' className='notification-bell-accent' fw={600}>
                  Marcar todo como leído
                </Text>
              </Group>
            </UnstyledButton>
          )}
        </Group>
      </div>

      <ScrollArea.Autosize style={BREAK_LONG_WORDS} mah={celular ? '60dvh' : 420}>
        {trabajando.length > 0 && (
          <div data-testid='proyectos-trabajando'>
            <Text size='xs' fw={600} px='md' pt='sm' pb={4} className='notification-bell-text-muted'>
              Trabajando ahora
            </Text>
            <ul className='list-none m-0 p-0'>
              {trabajando.map((e) => (
                <FilaTrabajando key={e.idConversation} estado={e} onAbrir={abrirTrabajando} />
              ))}
            </ul>
          </div>
        )}
        {panel.cargando && panel.items.length === 0 ? (
          <Group justify='center' py='xl'>
            <Loader size='sm' />
          </Group>
        ) : panel.error && panel.items.length === 0 ? (
          <Text size='sm' ta='center' py='xl' c='red'>
            No se pudieron cargar los mensajes nuevos.{' '}
            <UnstyledButton onClick={() => void cargarPanel()} className='notification-bell-accent' fw={600} fz='sm'>
              Reintentar
            </UnstyledButton>
          </Text>
        ) : panel.items.length === 0 ? (
          <Text size='sm' ta='center' py={trabajando.length > 0 ? 'md' : 'xl'} className='notification-bell-text-muted'>
            No tiene mensajes nuevos en sus proyectos
          </Text>
        ) : (
          <ul className='list-none m-0 p-0' data-testid='proyectos-no-leidos'>
            {panel.items.map((item) => (
              <FilaNoLeido key={item.idConversation} item={item} onAbrir={abrirConversacion} />
            ))}
          </ul>
        )}
      </ScrollArea.Autosize>

      <Group justify='center' px='md' py='sm' className='notification-bell-footer border-t border-[var(--app-border)]'>
        <Text
          component={Link}
          href={PROYECTOS_HREF}
          prefetch={false}
          size='sm'
          fw={600}
          className='notification-bell-accent'
          onClick={() => setAbierto(false)}
        >
          Ver todos los proyectos
        </Text>
      </Group>
    </>
  );

  if (celular) {
    return (
      <>
        {boton}
        <Drawer
          opened={abierto}
          onClose={() => setAbierto(false)}
          position='bottom'
          size='auto'
          radius='lg'
          padding={0}
          withCloseButton={false}
          classNames={{ content: 'notification-bell-dropdown proyectos-hoja', body: 'proyectos-hoja__cuerpo' }}
          aria-label='Mensajes nuevos en Proyectos'
        >
          <div className='proyectos-hoja__asa' aria-hidden />
          {contenido}
        </Drawer>
      </>
    );
  }

  const unreadByProject = new Map<number, number>();
  const latestUnreadByProject = new Map<number, ItemNoLeidoDto>();
  for (const item of panel.items) {
    unreadByProject.set(item.idProject, (unreadByProject.get(item.idProject) ?? 0) + item.noLeidos);
    if (!latestUnreadByProject.has(item.idProject)) {
      latestUnreadByProject.set(item.idProject, item);
    }
  }
  const workingByProject = new Map<number, EstadoAgenteProyectoDto>();
  for (const e of trabajando) {
    if (!workingByProject.has(e.idProject)) workingByProject.set(e.idProject, e);
  }
  const workingProjectIds = new Set(trabajando.map((e) => e.idProject));
  const bubbleProjects = recentProjects.slice(0, 6);
  const hoveredProject =
    hoveredProjectId !== null ? (bubbleProjects.find((p) => p.idProject === hoveredProjectId) ?? null) : null;
  const hoveredUnread = hoveredProject ? (latestUnreadByProject.get(hoveredProject.idProject) ?? null) : null;
  const hoveredWorking = hoveredProject ? (workingByProject.get(hoveredProject.idProject) ?? null) : null;
  const hoveredWorkingView = hoveredWorking
    ? vistaEstadoAgente(hoveredWorking, hoveredWorking.agent.displayName)
    : null;

  return (
    <>
    <div
      className={bubbleStyles.wrapper}
      data-bubble-open={bubbleOpen && !abierto ? 'true' : 'false'}
      onMouseEnter={openBubble}
      onMouseLeave={scheduleCloseBubble}
    >
      <Popover opened={abierto} onChange={setAbierto} position='bottom-end' width={400} withArrow shadow='md'>
        <Popover.Target>
          <span className={bubbleStyles.triggerWrap}>{boton}</span>
        </Popover.Target>
        <Popover.Dropdown p={0} className='notification-bell-dropdown' aria-label='Mensajes nuevos en Proyectos'>
          {contenido}
        </Popover.Dropdown>
      </Popover>

      <div
        className={bubbleStyles.bubble}
        data-open={bubbleOpen && !abierto ? 'true' : 'false'}
        role='region'
        aria-label='Acceso rápido a Proyectos'
        onMouseLeave={() => setHoveredProjectId(null)}
      >
        <div className={bubbleStyles.itemsRow}>
          {bubbleProjects.map((project, idx) => {
            const unread = unreadByProject.get(project.idProject) ?? 0;
            const isWorking = workingProjectIds.has(project.idProject);
            const href = `/process/proyectos/${project.idProject}`;
            // The project the person is in right now (2026-12-04): a small dot under it, like a dock.
            const isCurrent = pathname === href || (pathname?.startsWith(`${href}/`) ?? false);
            return (
              <button
                key={project.idProject}
                type='button'
                className={`${bubbleStyles.bubbleItem} ${isWorking ? `${bubbleStyles.bubbleItemWorking} ${bubbleStyles.glowRing}` : ''}`}
                style={{ '--item-index': idx } as CSSProperties}
                onMouseEnter={() => {
                  setHoveredProjectId(project.idProject);
                  warmProject(project.idProject);
                }}
                onMouseLeave={coolProject}
                onFocus={() => {
                  setHoveredProjectId(project.idProject);
                  warmProject(project.idProject);
                }}
                aria-current={isCurrent ? 'page' : undefined}
                onClick={(ev) => {
                  setBubbleOpen(false);
                  setHoveredProjectId(null);
                  coolProject();
                  // Already on this project: nothing to open (and no «ready» signal would come).
                  if (pathname === href) return;
                  prefetchProjectDetail(project.idProject);
                  const rect = ev.currentTarget.getBoundingClientRect();
                  launchTimersRef.current.forEach((t) => clearTimeout(t));
                  launchTimersRef.current = [setTimeout(endLaunch, 8000)]; // never stuck if the page does not answer
                  setLaunch({
                    idProject: project.idProject,
                    name: project.name,
                    description: project.description,
                    logoVersion: project.logoVersion ?? null,
                    x: rect.left + rect.width / 2,
                    y: rect.top + rect.height / 2,
                  });
                  router.push(href);
                }}
                aria-label={isWorking ? `Abrir proyecto ${project.name} (trabajando ahora)` : `Abrir proyecto ${project.name}`}
              >
                <ProjectLogo
                  idProject={project.idProject}
                  name={project.name}
                  description={project.description}
                  logoVersion={project.logoVersion}
                  iconSize={18}
                  className={bubbleStyles.itemLogo}
                  initialsClassName={bubbleStyles.itemInitials}
                />
                {unread > 0 && (
                  <span className={bubbleStyles.unreadBadge}>{unread > 99 ? '99+' : unread}</span>
                )}
                {isWorking && <span className={bubbleStyles.workingDot} aria-hidden />}
                {isCurrent && <span className={bubbleStyles.currentDot} aria-hidden />}
              </button>
            );
          })}

          {bubbleProjects.length === 0 && loadingRecent ? (
            <span className={bubbleStyles.statusPill}>
              <Loader size={12} />
              Cargando…
            </span>
          ) : bubbleProjects.length === 0 ? (
            <span className={bubbleStyles.statusPill}>Sin proyectos recientes</span>
          ) : null}
        </div>

        {workingProjectIds.size > 0 && (
          <span className={bubbleStyles.workingChip} role='status'>
            <span className={bubbleStyles.workingChipDot} aria-hidden />
            {workingProjectIds.size === 1 ? '1 trabajando' : `${workingProjectIds.size} trabajando`}
          </span>
        )}

        <span className={bubbleStyles.divider} aria-hidden />

        <Link
          href={PROYECTOS_HREF}
          prefetch={false}
          className={`${bubbleStyles.allLink} ${bubbleStyles.glowRing}`}
          onMouseEnter={() => setHoveredProjectId(null)}
          onClick={() => {
            setBubbleOpen(false);
            setHoveredProjectId(null);
          }}
        >
          <span>Proyectos</span>
          <IconArrowUpRight size={14} />
        </Link>

        {bubbleOpen && !abierto && hoveredProject && (
          <div className={bubbleStyles.previewCard} role='status' aria-live='polite'>
            <div className={bubbleStyles.previewHeader}>
              <span className={bubbleStyles.previewLogoBox}>
                <ProjectLogo
                  idProject={hoveredProject.idProject}
                  name={hoveredProject.name}
                  description={hoveredProject.description}
                  logoVersion={hoveredProject.logoVersion}
                  iconSize={18}
                  className={bubbleStyles.itemLogo}
                  initialsClassName={bubbleStyles.itemInitials}
                />
              </span>
              <div className={bubbleStyles.previewTitleWrap}>
                <div className={bubbleStyles.previewTitle}>{hoveredProject.name}</div>
                <div className={bubbleStyles.previewSub}>
                  <CompanyMark name={hoveredProject.company.companyName} size={10} /> {hoveredProject.company.companyName} · {hoveredProject.profile.label}
                </div>
              </div>
            </div>

            {hoveredProject.description && (
              <p className={bubbleStyles.previewDesc}>{hoveredProject.description}</p>
            )}

            {hoveredWorkingView ? (
              <div className={bubbleStyles.previewSnippet}>
                <div className={bubbleStyles.previewSnippetMeta}>
                  <span className={bubbleStyles.previewSnippetConv}>{hoveredWorking?.conversationTitle}</span>
                  <span className={bubbleStyles.previewSnippetTime}>Ahora</span>
                </div>
                <div className={bubbleStyles.previewSnippetBody}>
                  {hoveredWorkingView.texto}
                  {hoveredWorkingView.actividad ? ` · ${hoveredWorkingView.actividad}` : ''}
                </div>
              </div>
            ) : hoveredUnread?.ultimo ? (
              <div className={bubbleStyles.previewSnippet}>
                <div className={bubbleStyles.previewSnippetMeta}>
                  <span className={bubbleStyles.previewSnippetConv}>{hoveredUnread.conversationTitle}</span>
                  <span className={bubbleStyles.previewSnippetTime}>{horaCorta(hoveredUnread.ultimo.createdAt)}</span>
                </div>
                <div className={bubbleStyles.previewSnippetBody}>
                  <b>{hoveredUnread.ultimo.autor}:</b> {hoveredUnread.ultimo.fragmento}
                </div>
              </div>
            ) : null}

            <div className={bubbleStyles.previewFooter}>
              <div className={bubbleStyles.previewAgents}>
                {hoveredProject.agents.slice(0, 3).map((a) => (
                  <AgentAvatar
                    key={a.idAgent}
                    code={a.code}
                    displayName={a.displayName}
                    avatarUrl={a.avatarUrl}
                    avatarVersion={a.avatarVersion}
                    size={20}
                    showStatus={false}
                    withTooltip={false}
                    working={!!hoveredWorkingView?.trabajando && hoveredWorking?.agent.idAgent === a.idAgent}
                  />
                ))}
                {hoveredProject.agents.length > 0 && (
                  <span>
                    {hoveredProject.agents
                      .slice(0, 2)
                      .map((a) => a.displayName)
                      .join(', ')}
                    {hoveredProject.agents.length > 2 ? ` +${hoveredProject.agents.length - 2}` : ''}
                  </span>
                )}
              </div>
              <div className={bubbleStyles.previewStats}>
                <span className={bubbleStyles.previewStat}>
                  <IconMessages size={12} /> {hoveredProject.conversationCount}
                </span>
                <span className={bubbleStyles.previewStat}>
                  <IconUsers size={12} /> {hoveredProject.memberCount}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
    {/* Outside the wrapper: React events from a portal bubble up, and hovering it would reopen the bubble. */}
    <ProjectLaunchOverlay launch={launch} />
    </>
  );
}

function FilaNoLeido({ item, onAbrir }: { item: ItemNoLeidoDto; onAbrir: (item: ItemNoLeidoDto) => void }) {
  const u = item.ultimo;
  const esAgente = u?.autorTipo === 'agente';
  const Icono = esAgente ? IconRobot : IconUser;
  return (
    <li>
      <UnstyledButton
        onClick={() => onAbrir(item)}
        w='100%'
        style={{ display: 'block' }}
        aria-label={`Abrir ${item.conversationTitle} en ${item.projectName}: ${item.noLeidos} ${item.noLeidos === 1 ? 'mensaje nuevo' : 'mensajes nuevos'}`}
      >
        <Group
          gap='sm'
          wrap='nowrap'
          align='flex-start'
          px='md'
          py='sm'
          className='notification-bell-row notification-bell-row--unread notification-bell-row--interactive border-b border-[var(--app-border)] transition-colors'
        >
          <ThemeIcon size={36} radius='md' variant='light' color='blue' style={{ flexShrink: 0 }}>
            <IconFolders size={18} />
          </ThemeIcon>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Group gap={6} wrap='nowrap' mb={2}>
              <Text size='sm' fw={600} lineClamp={1} style={{ flex: 1 }} className='notification-bell-text'>
                {item.projectName}
              </Text>
              <Badge size='xs' variant='filled' color='red' style={{ flexShrink: 0 }}>
                {item.noLeidos > 99 ? '99+' : item.noLeidos}
              </Badge>
            </Group>
            <Text size='xs' lineClamp={1} className='notification-bell-text-muted'>
              {item.conversationTitle} · {item.agent.displayName}
            </Text>
            {u ? (
              <Group gap={4} wrap='nowrap' mt={4} align='flex-start'>
                <Icono size={14} className='notification-bell-text-muted' style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
                <Text size='xs' lineClamp={2} className='notification-bell-text'>
                  <b>{u.autor}:</b> {u.fragmento}
                </Text>
              </Group>
            ) : null}
            {u ? (
              <Text size='xs' mt={4} className='notification-bell-text-muted'>
                {horaCorta(u.createdAt)}
              </Text>
            ) : null}
          </div>
          <ThemeIcon size='sm' variant='transparent' color='gray' style={{ flexShrink: 0, marginTop: 4 }}>
            <IconChevronRight size={16} />
          </ThemeIcon>
        </Group>
      </UnstyledButton>
    </li>
  );
}

/** Una conversación con su agente trabajando (2026-10-20): mismo renglón de la campana. */
function FilaTrabajando({ estado, onAbrir }: { estado: EstadoAgenteProyectoDto; onAbrir: (e: EstadoAgenteProyectoDto) => void }) {
  const vista = vistaEstadoAgente(estado, estado.agent.displayName);
  const detalle = [vista.actividad, textoSubagentes(vista.subagentes.length)].filter(Boolean).join(' · ');
  return (
    <li>
      <UnstyledButton
        onClick={() => onAbrir(estado)}
        w='100%'
        style={{ display: 'block' }}
        aria-label={`Abrir ${estado.conversationTitle} en ${estado.projectName}: ${vista.texto}${detalle ? ` ${detalle}` : ''}`}
      >
        <Group
          gap='sm'
          wrap='nowrap'
          align='flex-start'
          px='md'
          py='sm'
          className='notification-bell-row notification-bell-row--interactive border-b border-[var(--app-border)] transition-colors'
        >
          <div style={{ flexShrink: 0 }}>
            <AgentAvatar
              code={estado.agent.code}
              displayName={estado.agent.displayName}
              avatarUrl={estado.agent.avatarUrl}
              avatarVersion={estado.agent.avatarVersion}
              size={36}
              showStatus={false}
              withTooltip={false}
              working
            />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Text size='sm' fw={600} lineClamp={1} className='notification-bell-text'>
              {estado.projectName}
            </Text>
            <Text size='xs' lineClamp={1} className='notification-bell-text-muted'>
              {estado.conversationTitle}
            </Text>
            <Box mt={4}>
              <LineaEstadoAgente vista={vista} />
            </Box>
          </div>
          <ThemeIcon size='sm' variant='transparent' color='gray' style={{ flexShrink: 0, marginTop: 4 }}>
            <IconChevronRight size={16} />
          </ThemeIcon>
        </Group>
      </UnstyledButton>
    </li>
  );
}
