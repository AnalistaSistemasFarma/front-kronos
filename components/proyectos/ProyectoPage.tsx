'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { handlePersona } from '../../lib/proyectos/menciones-personas-handle';
import { ActionIcon, Anchor, Badge, Box, Button, Card, Divider, Group, Menu, NavLink, Skeleton, Stack, Tabs, Text, ThemeIcon, Title, Tooltip } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  IconBrain,
  IconArrowLeft,
  IconDotsVertical,
  IconFile,
  IconFolder,
  IconInfoCircle,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLink,
  IconLock,
  IconMessages,
  IconMessageChatbot,
  IconTable,
  IconPencil,
  IconShieldLock,
  IconTimeline,
  IconTrash,
  IconUsers,
  IconUsersGroup,
  IconVideo,
} from '@tabler/icons-react';
import toast from 'react-hot-toast';
import AgentAvatar from '../chat/AgentAvatar';
import ChatThread from '../chat/ChatThread';
import ChatThreadHeader from '../chat/ChatThreadHeader';
import { EsqueletoHilo } from '../chat/ChatSkeletons';
import { OPEN_CONVERSATION_EVENT, type OpenConversationDetail } from '../../lib/chat/open-conversation-event';
import type { ChatAgentDto } from '../../lib/chat/client';
import type { FileEventDto, ProyectoDetalleDto } from '../../lib/proyectos/tipos';
import { apiGet, apiSend } from './api';
import { fetchProjectDetail, notifyProjectReady, takePrefetchedProjectDetail } from './projectPrefetch';
import {
  ConfirmarModal,
  DesignarAgenteModal,
  InvitarModal,
  NuevaConversacionModal,
  RenombrarConversacionModal,
  VincularCorreoModal,
  VincularSolicitudModal,
} from './modales';
import type { RenameOutcome } from './FileDialogs';
import { ProjectMemory } from './ProjectMemory';
import FileProposals from './FileProposals';
import { ListaConversaciones, SeccionArchivos, SeccionDetalles, SeccionMiembros, SeccionVinculados, type LoteArchivos } from './secciones';
// Sections that are not the first view load on demand (2026-12-03): opening a project only
// downloads the conversations view. Measured in dev: Cronograma ~367 KB, Equipo ~201 KB, plus
// Mesas, Matrices, Reuniones and Permisos, all downloaded before anything was shown.
const SectionLoading = () => <EsqueletoFilas />;
const SeccionCronograma = dynamic(() => import('./cronograma/SeccionCronograma'), { ssr: false, loading: SectionLoading });
const SeccionEquipo = dynamic(() => import('./equipo/SeccionEquipo'), { ssr: false, loading: SectionLoading });
const SeccionPermisos = dynamic(() => import('./permisos/SeccionPermisos'), { ssr: false, loading: SectionLoading });
const SeccionMesas = dynamic(() => import('./mesas/SeccionMesas'), { ssr: false, loading: SectionLoading });
const SeccionMatrices = dynamic(() => import('./matrices/SeccionMatrices'), { ssr: false, loading: SectionLoading });
const SeccionReuniones = dynamic(() => import('./reuniones/SeccionReuniones'), { ssr: false, loading: SectionLoading });
import { AgentesApilados, AvisoArriba, BadgeRol, CONSULTA_ESCRITORIO, Encabezado, EsqueletoFilas, StackedPeople, type Aviso } from './ui';
import { ScheduleCompact } from './portfolio/ScheduleParts';
import css from './proyectos.module.css';
import ProjectLogo from './ProjectLogo';
import CompanyMark from './CompanyMark';
import { useEstadosAgentes } from './useEstadosAgentes';
import { useProjectUnread } from './useProjectUnread';
import { usePhoneScreen } from '../../hooks/usePhoneScreen';
import { BadgeSilenciado, BotonSilenciar } from './BotonSilenciar';
import MedidorConsumo, { useConsumoAnthropic } from './MedidorConsumo';
import { vistaEstadoAgente, type EstadoAgenteProyectoDto } from '../../lib/proyectos/estado-agente';
import { usePortfolioListHref } from './portfolio/usePortfolioListHref';
import { brandText } from '../../lib/brand/config';

/**
 * UN PROYECTO — /process/proyectos/<id>.
 *
 * Escritorio (≥ 62em): dos columnas fijas a la pantalla, como el Correo y el
 * chat. A la izquierda el proyecto (nombre, empresa, asistentes, secciones y la
 * lista de conversaciones); a la derecha la conversación abierta —el mismo
 * ChatThread del chat— o la sección escogida. La página no se desplaza: la caja
 * de escribir queda SIEMPRE a la vista.
 *
 * Celular y tableta: encabezado compacto, pestañas de una sola fila que se
 * desplazan de lado y la sección a pantalla completa. Una conversación se abre
 * a pantalla completa (modo inmersivo del chat), con ← para volver.
 *
 * Las pantallas no deciden ningún permiso: la reja está en el servidor
 * (`capabilities` solo dice qué botones pintar).
 */

// «Equipo» (F2, 2026-10-18): los subagentes del proyecto, junto al cronograma.
// «Permisos» (2026-10-20): qué pueden hacer los agentes con el código del proyecto.
// «Reuniones» (2026-11-24): meetings assigned to the project and the agent's analysis.
type Seccion = 'conversaciones' | 'mesas' | 'matrices' | 'cronograma' | 'reuniones' | 'equipo' | 'vinculados' | 'archivos' | 'memoria' | 'miembros' | 'permisos' | 'detalles';
const SECCIONES: Seccion[] = ['conversaciones', 'mesas', 'matrices', 'cronograma', 'reuniones', 'equipo', 'vinculados', 'archivos', 'memoria', 'miembros', 'permisos', 'detalles'];

/** "Orus, Troy, Doki · 3 miembros": the agents by name and the people as a count. */
function teamSummary(p: { agents: { displayName: string }[]; members: unknown[] }): string {
  const agentNames = p.agents.map((a) => a.displayName).join(', ');
  const n = p.members.length;
  const memberCount = n > 0 ? `${n} ${n === 1 ? 'miembro' : 'miembros'}` : '';
  return [agentNames, memberCount].filter(Boolean).join(' · ');
}

function esSeccion(v: string | null): v is Seccion {
  return v !== null && (SECCIONES as string[]).includes(v);
}

type Confirmacion = { titulo: string; texto: string; accion: string; color?: string; hacer: () => Promise<boolean> } | null;

/** localStorage key: «open» / «closed» for the left project menu on desktop. */
const SIDEBAR_KEY = 'kronos:project-sidebar';

export default function ProyectoPage({ idProject }: { idProject: number }) {
  const router = useRouter();
  // "← Proyectos" goes back to the list as the person left it (zoom, filters, search), 2026-12-11.
  const listHref = usePortfolioListHref();
  const searchParams = useSearchParams();
  const { data: sesion } = useSession();
  const miId = sesion?.user?.id as string | undefined;
  const escritorio = useMediaQuery(CONSULTA_ESCRITORIO) ?? true;
  // Cupo de Anthropic de los agentes del proyecto (2026-10-22): en el encabezado, para todos los miembros.
  // Fijo y siempre visible para TODOS los miembros (no depende del rol ni de `capabilities`).
  const { agentes: consumo, cargado: consumoCargado } = useConsumoAnthropic(idProject);

  const [proyecto, setProyecto] = useState<ProyectoDetalleDto | null>(null);
  const loadedIdRef = useRef<number | null>(null);
  // Left project menu on desktop (2026-12-03): open by default, the person's choice is remembered.
  const [sidebarOpen, setSidebarOpen] = useState(true);
  // Animate only a toggle the person makes; restoring the saved choice on load must not slide.
  const [sidebarAnimated, setSidebarAnimated] = useState(false);
  // Layout effect: the saved choice applies before the first paint (no edge-to-edge flash).
  useLayoutEffect(() => {
    try {
      if (window.localStorage.getItem(SIDEBAR_KEY) === 'closed') setSidebarOpen(false);
    } catch {
      /* private mode */
    }
  }, []);
  const toggleSidebar = () => {
    const next = !sidebarOpen;
    setSidebarAnimated(true);
    setSidebarOpen(next);
    try {
      window.localStorage.setItem(SIDEBAR_KEY, next ? 'open' : 'closed');
    } catch {
      /* private mode */
    }
  };
  const [sinAcceso, setSinAcceso] = useState(false);

  // Keyboard shortcut: Ctrl+B (Windows/Linux) or Cmd+B (Mac) toggles the project sidebar.
  useEffect(() => {
    if (!escritorio) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'b') return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      setSidebarAnimated(true);
      setSidebarOpen((open) => !open);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [escritorio]);
  const [aviso, setAviso] = useState<Aviso>(null);
  const tabStripRef = useRef<HTMLDivElement>(null);
  const [seccion, setSeccion] = useState<Seccion>(() => {
    const s = searchParams.get('seccion');
    return esSeccion(s) ? s : 'conversaciones';
  });
  // On the phone the strip has more tabs than the screen: the active one goes to the center. Only the strip moves, not the page.
  const loaded = Boolean(proyecto);
  useEffect(() => {
    const strip = tabStripRef.current;
    const tab = strip?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!strip || !tab) return;
    const [outer, inner] = [strip.getBoundingClientRect(), tab.getBoundingClientRect()];
    strip.scrollLeft += inner.left + inner.width / 2 - (outer.left + outer.width / 2);
  }, [seccion, escritorio, loaded]);
  const [idConversacion, setIdConversacion] = useState<number | null>(() => {
    const n = Number(searchParams.get('conversacion'));
    return Number.isInteger(n) && n > 0 ? n : null;
  });
  const [ocupado, setOcupado] = useState(false);
  const [modal, setModal] = useState<'conversacion' | 'renombrar' | 'correo' | 'solicitud' | 'invitar' | 'agentes' | null>(null);
  const [confirmar, setConfirmar] = useState<Confirmacion>(null);
  // Cronograma (2026-10-18): sube cada vez que el proyecto se recarga, para que la sección se refresque.
  const [version, setVersion] = useState(0);

  const avisar = useCallback((a: Aviso) => {
    setAviso(a);
    if (a?.tipo === 'ok') toast.success(a.texto);
    else if (a?.tipo === 'error') toast.error(a.texto);
  }, []);

  const cargar = useCallback(async () => {
    // First load: reuse the request the header bubble started on hover (projectPrefetch.ts).
    // Per project: switching projects reuses this component, so «first» is tracked by id.
    const prefetched = loadedIdRef.current !== idProject ? takePrefetchedProjectDetail(idProject) : null;
    loadedIdRef.current = idProject;
    const r = await (prefetched ?? fetchProjectDetail(idProject));
    // Any outcome (data, no access, error): the launch animation from the header can fade out.
    notifyProjectReady(idProject);
    if (r.ok) {
      setProyecto(r.data.project);
      setVersion((v) => v + 1);
      setSinAcceso(false);
      // En escritorio se abre de una vez la conversación más reciente; en el
      // celular, no: primero se ve el proyecto.
      const anchoAhora = window.matchMedia(CONSULTA_ESCRITORIO).matches;
      setIdConversacion((actual) => actual ?? (anchoAhora ? r.data.project.conversations[0]?.id ?? null : null));
    } else if (r.status === 404) {
      setSinAcceso(true);
    } else if (r.error) {
      avisar({ tipo: 'error', texto: r.error });
    }
  }, [idProject, avisar]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    const creado = searchParams.get('creado');
    if (creado === '1') setAviso({ tipo: 'ok', texto: 'Proyecto creado. Abra una conversación con uno de sus asistentes.' });
    // Equipo de subagentes (F2): se pidió la sugerencia al crear.
    if (creado === 'equipo') {
      setAviso({ tipo: 'ok', texto: 'Proyecto creado. El asistente está armando una propuesta de equipo: revísela en Equipo en unos minutos.' });
    }
    // Project logo (2026-12-03): the project was created but its logo could not be saved.
    if (searchParams.get('logo') === 'fallo') {
      setAviso({
        tipo: 'advertencia',
        texto: 'El proyecto se creó, pero el logo no se guardó. Vuelva a ponerlo en Detalles: allí verá el motivo.',
      });
    }
  }, [searchParams]);

  // The floating bar of a meeting recording goes back to its conversation without leaving the project.
  useEffect(() => {
    const onOpen = (event: Event) => {
      const id = (event as CustomEvent<OpenConversationDetail>).detail?.conversationId;
      if (!id || !proyecto?.conversations.some((c) => c.id === id)) return;
      event.preventDefault();
      setSeccion('conversaciones');
      setIdConversacion(id);
    };
    window.addEventListener(OPEN_CONVERSATION_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CONVERSATION_EVENT, onOpen);
  }, [proyecto]);

  // La dirección refleja la conversación y la sección: «atrás» funciona y el enlace se puede compartir.
  useEffect(() => {
    const p = new URLSearchParams();
    if (seccion !== 'conversaciones') p.set('seccion', seccion);
    if (idConversacion) p.set('conversacion', String(idConversacion));
    const qs = p.toString();
    window.history.replaceState(null, '', `/process/proyectos/${idProject}${qs ? `?${qs}` : ''}`);
  }, [idProject, seccion, idConversacion]);

  // Estado en vivo de los agentes de ESTE proyecto (2026-10-20): lo que trajo la
  // carga y, después, lo que entrega el pulso del chat. Sin peticiones propias.
  const semillaEstados = useMemo(
    () => (proyecto?.conversations ?? []).map((c) => c.agentStatus).filter((e): e is EstadoAgenteProyectoDto => !!e),
    [proyecto]
  );
  const estados = useEstadosAgentes(semillaEstados, (e) => e.idProject === idProject);
  // Phones only: the desktop has the header panel, and this detail costs a request per project activity.
  const { unread } = useProjectUnread(usePhoneScreen() === true);

  // Agents working now in any conversation of this project: ring on their stacked avatars.
  const workingAgentIds = useMemo(
    () =>
      new Set(
        [...estados.values()].filter((e) => vistaEstadoAgente(e, e.agent.displayName).trabajando).map((e) => e.agent.idAgent)
      ),
    [estados]
  );

  const conversacion = proyecto?.conversations.find((c) => c.id === idConversacion) ?? null;
  const agenteConversacion: ChatAgentDto | null = useMemo(() => {
    if (!proyecto || !conversacion) return null;
    return {
      ...conversacion.agent,
      description: null,
      sortOrder: 0,
      companies: [{ ...proyecto.company, isPrimary: false }],
      busy: false,
    } as ChatAgentDto;
  }, [proyecto, conversacion]);

  // Multi-agent (2026-10-29): the OTHER agents of the project, even if the person does
  // not have them assigned (2026-12-29); mentioned with @ (the server checks again).
  // @persona (2026-11-26): también los MIEMBROS (menos uno mismo), por el usuario del
  // correo. Si el mensaje menciona solo personas, ningún asistente lo atiende.
  const mencionables = useMemo(() => {
    if (!proyecto || !conversacion || conversacion.soloLectura) return [];
    const agentes = proyecto.agents
      .filter((a) => a.canMention && a.idAgent !== conversacion.agent.idAgent)
      .map((a) => ({ valor: a.code, nombre: a.displayName, avatarUrl: a.avatarUrl }));
    const tomados = new Set([conversacion.agent.code, ...agentes.map((a) => a.valor)].map((v) => v.toLowerCase()));
    const personas = proyecto.members
      .filter((m) => m.id !== miId)
      .map((m) => ({ valor: handlePersona(m.email), nombre: m.name, avatarUrl: m.avatarUrl }))
      .filter((m): m is { valor: string; nombre: string; avatarUrl: string | null } => m.valor !== null && !tomados.has(m.valor));
    return [...agentes, ...personas];
  }, [proyecto, conversacion, miId]);

  // CELULAR con una conversación abierta: pantalla completa como el chat. La
  // marca se quita SIEMPRE al salir, o la aplicación quedaría sin navegación.
  const inmersivo = !escritorio && conversacion !== null && seccion === 'conversaciones';
  useLayoutEffect(() => {
    if (!inmersivo) return;
    const y = window.scrollY;
    document.body.classList.add('chat-inmersivo');
    document.documentElement.classList.add('chat-inmersivo');
    return () => {
      document.body.classList.remove('chat-inmersivo');
      document.documentElement.classList.remove('chat-inmersivo');
      window.scrollTo({ top: y, behavior: 'instant' });
    };
  }, [inmersivo]);

  /* ─────────────────────────────── Acciones ─────────────────────────────── */

  const accion = async (
    fn: () => Promise<{ ok: boolean; error?: string }>,
    okTexto: string | null
  ): Promise<boolean> => {
    setOcupado(true);
    const r = await fn();
    setOcupado(false);
    if (!r.ok) {
      avisar({ tipo: 'error', texto: r.error ?? 'No se pudo completar la acción.' });
      return false;
    }
    if (okTexto) avisar({ tipo: 'ok', texto: okTexto });
    await cargar();
    return true;
  };

  const base = `/api/proyectos/${idProject}`;

  // Manual order of the files (2026-12-17): shown at once, saved for every member; on error it reloads.
  const reorderFiles = async (fileIds: number[]) => {
    setProyecto((p) => {
      if (!p) return p;
      const byId = new Map(p.files.map((f) => [f.id, f]));
      const files = fileIds.map((id) => byId.get(id)).filter((f): f is ProyectoDetalleDto['files'][number] => f !== undefined);
      return files.length === p.files.length ? { ...p, files } : p;
    });
    const r = await apiSend('PUT', `${base}/archivos/order`, { fileIds }, 'No se pudo guardar el orden de los archivos.');
    if (!r.ok) {
      avisar({ tipo: 'error', texto: r.error });
      await cargar();
    }
  };

  // RENAME and MOVE of the project files (2026-12-21, msg 58354). A name already used in the target folder
  // comes back as 409 with a free `suggestion`.
  const renameFile = async (id: number, fileName: string): Promise<RenameOutcome> => {
    const r = await apiSend('PATCH', `${base}/archivos/${id}`, { fileName }, 'No se pudo cambiar el nombre del archivo.');
    if (!r.ok) return { ok: false, error: r.error, suggestion: typeof r.details?.suggestion === 'string' ? r.details.suggestion : undefined };
    avisar({ tipo: 'ok', texto: 'Nombre del archivo actualizado.' });
    await cargar();
    return { ok: true };
  };
  const renameFolder = async (path: string, name: string): Promise<RenameOutcome> => {
    const r = await apiSend('PATCH', `${base}/carpetas`, { path, name }, 'No se pudo cambiar el nombre de la carpeta.');
    if (!r.ok) return { ok: false, error: r.error };
    avisar({ tipo: 'ok', texto: 'Nombre de la carpeta actualizado.' });
    await cargar();
    return { ok: true };
  };
  const moveFiles = async (ids: number[], folder: string | null) => {
    setOcupado(true);
    let moved = 0;
    const taken: { id: number; name: string; suggestion: string }[] = [];
    let failure: string | null = null;
    for (const id of ids) {
      const r = await apiSend('PATCH', `${base}/archivos/${id}`, { folder }, 'No se pudo mover el archivo.');
      if (r.ok) moved++;
      else if (r.status === 409 && typeof r.details?.suggestion === 'string') {
        taken.push({ id, name: proyecto?.files.find((f) => f.id === id)?.fileName ?? '', suggestion: r.details.suggestion });
      } else {
        failure = r.error;
        break;
      }
    }
    setOcupado(false);
    if (failure) avisar({ tipo: 'error', texto: moved ? `${failure} (se movieron ${moved} de ${ids.length}).` : failure });
    else if (moved) avisar({ tipo: 'ok', texto: moved === 1 ? 'Archivo movido.' : `${moved} archivos movidos.` });
    await cargar();
    if (taken.length && !failure) {
      pedirConfirmacion({
        titulo: 'Ya existe un archivo con ese nombre',
        texto: `En la carpeta destino ya hay ${taken.length === 1 ? 'un archivo' : 'archivos'} con el mismo nombre. Se moverán con un nombre nuevo: ${taken.map((t) => `"${t.name}" como "${t.suggestion}"`).join('; ')}.`,
        accion: 'Mover con nombre nuevo',
        hacer: () =>
          accion(async () => {
            for (const t of taken) {
              const r = await apiSend('PATCH', `${base}/archivos/${t.id}`, { folder, fileName: t.suggestion }, 'No se pudo mover el archivo.');
              if (!r.ok) return r;
            }
            return { ok: true };
          }, taken.length === 1 ? 'Archivo movido.' : `${taken.length} archivos movidos.`),
      });
    }
  };
  const loadFileHistory = useCallback(async (): Promise<FileEventDto[] | null> => {
    const r = await apiGet<{ events: FileEventDto[] }>(`/api/proyectos/${idProject}/archivos/history`, 'No se pudo cargar el historial.');
    return r.ok ? r.data.events : null;
  }, [idProject]);

  // 2026-11-06: los archivos van por lotes (5 por envío, el máximo del servidor) y cada lote a su carpeta.
  const subirArchivos = (lotes: LoteArchivos[]) => {
    const total = lotes.reduce((n, l) => n + l.files.length, 0);
    if (total === 0) return;
    void accion(async () => {
      let subidos = 0;
      for (const lote of lotes) {
        for (let i = 0; i < lote.files.length; i += 5) {
          const form = new FormData();
          if (lote.folder) form.set('folder', lote.folder);
          for (const a of lote.files.slice(i, i + 5)) form.append('files', a);
          const r = await apiSend('POST', `${base}/archivos`, form, 'No se pudieron cargar los archivos.');
          if (!r.ok) return { ok: false, error: subidos ? `${r.error} (se cargaron ${subidos} de ${total}).` : r.error };
          subidos += Math.min(5, lote.files.length - i);
        }
      }
      return { ok: true };
    }, total === 1 ? 'Archivo cargado al proyecto.' : `${total} archivos cargados al proyecto.`);
  };

  const pedirConfirmacion = (c: NonNullable<Confirmacion>) => setConfirmar(c);

  const retirarMiembro = (idUser: string, esYo: boolean) =>
    pedirConfirmacion({
      titulo: esYo ? 'Salir del proyecto' : 'Retirar del proyecto',
      texto: esYo ? 'Dejará de ver este proyecto y sus conversaciones. El dueño puede volver a invitarlo.' : 'La persona dejará de ver el proyecto y sus conversaciones.',
      accion: esYo ? 'Salir' : 'Retirar',
      hacer: async () => {
        const ok = await accion(() => apiSend('DELETE', `${base}/miembros?idUser=${encodeURIComponent(idUser)}`), esYo ? null : 'Persona retirada del proyecto.');
        if (ok && esYo) router.push('/process/proyectos');
        return ok;
      },
    });

  // Eliminar una conversación (2026-10-29): borrado LÓGICO, con confirmación.
  const eliminarConversacion = (c: { id: number; title: string | null }) =>
    pedirConfirmacion({
      titulo: 'Eliminar la conversación',
      texto:
        `${c.title ?? 'Conversación'} dejará de verse en el proyecto y los asistentes dejarán de atenderla. ` +
        'Los mensajes y los adjuntos no se borran: quedan guardados para auditoría y el cambio queda registrado con su nombre y la fecha.',
      accion: 'Eliminar',
      hacer: async () => {
        setOcupado(true);
        const r = await apiSend('DELETE', `${base}/conversaciones/${c.id}`, undefined, 'No se pudo eliminar la conversación.');
        setOcupado(false);
        if (!r.ok) {
          avisar({ tipo: 'error', texto: r.error ?? 'No se pudo eliminar la conversación.' });
          return false;
        }
        setIdConversacion(null);
        avisar({ tipo: 'ok', texto: 'Conversación eliminada.' });
        await cargar();
        return true;
      },
    });

  /* ─────────────────────────────── Pantallas ────────────────────────────── */

  if (sinAcceso) {
    return (
      <div className={css.pantalla}>
        <Encabezado titulo='Proyectos' />
        <Stack align='center' gap={8} py={48} px='md'>
          <ThemeIcon size={48} radius='xl' variant='light' color='yellow'>
            <IconLock size={26} />
          </ThemeIcon>
          <Text fw={600}>Proyecto no disponible</Text>
          <Text size='sm' c='dimmed' ta='center' maw={420}>
            Este proyecto no existe, fue archivado o usted no forma parte de él.
          </Text>
          <Anchor component={Link} href={listHref} size='sm'>
            Volver a Proyectos
          </Anchor>
        </Stack>
      </div>
    );
  }

  const conteo: Record<Seccion, number | null> = {
    conversaciones: proyecto?.conversations.length ?? null,
    mesas: null,
    matrices: null,
    cronograma: proyecto ? proyecto.taskCount + proyecto.links.requests.length : null,
    reuniones: null,
    equipo: proyecto?.teamCount ?? null,
    vinculados: proyecto ? proyecto.links.emails.length + proyecto.links.requests.length : null,
    archivos: proyecto?.files.length ?? null,
    memoria: null,
    miembros: proyecto?.members.length ?? null,
    permisos: null,
    detalles: null,
  };
  const etiqueta: Record<Seccion, string> = {
    conversaciones: 'Conversaciones',
    mesas: 'Mesas',
    matrices: 'Matrices',
    cronograma: 'Cronograma',
    reuniones: 'Reuniones',
    equipo: 'Equipo',
    vinculados: 'Vinculados',
    archivos: 'Archivos',
    memoria: 'Memoria',
    miembros: 'Miembros',
    permisos: 'Permisos',
    detalles: 'Detalles',
  };
  const icono: Record<Seccion, React.ReactNode> = {
    conversaciones: <IconMessages size={18} />,
    mesas: <IconMessageChatbot size={18} />,
    matrices: <IconTable size={18} />,
    cronograma: <IconTimeline size={18} />,
    reuniones: <IconVideo size={18} />,
    equipo: <IconUsersGroup size={18} />,
    vinculados: <IconLink size={18} />,
    archivos: <IconFile size={18} />,
    memoria: <IconBrain size={18} />,
    miembros: <IconUsers size={18} />,
    permisos: <IconShieldLock size={18} />,
    detalles: <IconInfoCircle size={18} />,
  };

  const contenidoSeccion = (s: Seccion) => {
    if (!proyecto) return <EsqueletoFilas n={5} />;
    switch (s) {
      case 'conversaciones':
        return (
          <ListaConversaciones
            proyecto={proyecto}
            activa={idConversacion}
            onAbrir={(id) => setIdConversacion(id)}
            onNueva={() => setModal('conversacion')}
            estados={estados}
            unread={unread.byConversation}
          />
        );
      case 'mesas':
        return (
          <SeccionMesas
            proyecto={proyecto}
            version={version}
            avisar={avisar}
            onAbrirConversacion={async (id) => {
              // Una mesa recién creada todavía no está en la lista del proyecto: se recarga
              // antes de abrirla (si no, «Ver la conversación completa» no mostraba nada).
              if (!proyecto.conversations.some((c) => c.id === id)) await cargar();
              setSeccion('conversaciones');
              setIdConversacion(id);
            }}
            onCambio={() => void cargar()}
          />
        );
      case 'matrices':
        return <SeccionMatrices proyecto={proyecto} version={version} avisar={avisar} />;
      case 'cronograma':
        return (
          <SeccionCronograma
            proyecto={proyecto}
            version={version}
            avisar={avisar}
            onVincularSolicitud={() => setModal('solicitud')}
            onScheduleChange={(schedule) => setProyecto((p) => (p ? { ...p, schedule } : p))}
          />
        );
      case 'reuniones':
        return <SeccionReuniones proyecto={proyecto} version={version} avisar={avisar} onIrACronograma={() => setSeccion('cronograma')} />;
      case 'equipo':
        return <SeccionEquipo proyecto={proyecto} version={version} avisar={avisar} />;
      case 'permisos':
        return <SeccionPermisos proyecto={proyecto} version={version} avisar={avisar} />;
      case 'vinculados':
        return (
          <SeccionVinculados
            proyecto={proyecto}
            onVincularCorreo={() => setModal('correo')}
            onVincularSolicitud={() => setModal('solicitud')}
            onQuitarCorreo={(id) =>
              pedirConfirmacion({
                titulo: 'Quitar el correo del proyecto',
                texto: 'El hilo sigue en el buzón de quien lo vinculó; solo deja de estar en el proyecto.',
                accion: 'Quitar',
                hacer: () => accion(() => apiSend('DELETE', `${base}/vinculos/correos/${id}`), 'Correo quitado del proyecto.'),
              })
            }
            onQuitarSolicitud={(id) =>
              pedirConfirmacion({
                titulo: 'Quitar la solicitud del proyecto',
                texto: brandText('El caso no cambia en SynerLink; solo deja de estar en el proyecto.'),
                accion: 'Quitar',
                hacer: () => accion(() => apiSend('DELETE', `${base}/vinculos/solicitudes/${id}`), 'Solicitud quitada del proyecto.'),
              })
            }
          />
        );
      case 'archivos':
        return (
          <SeccionArchivos
            proyecto={proyecto}
            proposals={<FileProposals idProject={idProject} refreshKey={proyecto} onNotice={avisar} onChanged={cargar} />}
            subiendo={ocupado}
            onSubir={subirArchivos}
            onQuitar={(id) =>
              pedirConfirmacion({
                titulo: 'Quitar el archivo',
                texto: 'Los asistentes dejarán de leerlo desde su próxima respuesta.',
                accion: 'Quitar',
                hacer: () => accion(() => apiSend('DELETE', `${base}/archivos/${id}`), 'Archivo quitado del proyecto.'),
              })
            }
            onCrearCarpeta={(path) => accion(() => apiSend('POST', `${base}/carpetas`, { path }, 'No se pudo crear la carpeta.'), 'Carpeta creada.')}
            onQuitarCarpeta={(path) =>
              pedirConfirmacion({
                titulo: 'Quitar la carpeta',
                texto: 'Solo se quita si está vacía (sin archivos dentro ni en sus subcarpetas).',
                accion: 'Quitar',
                hacer: () => accion(() => apiSend('DELETE', `${base}/carpetas?path=${encodeURIComponent(path)}`), 'Carpeta quitada.'),
              })
            }
            onMoveFiles={moveFiles}
            onRenameFile={renameFile}
            onRenameFolder={renameFolder}
            loadHistory={loadFileHistory}
            onReorder={(fileIds) => void reorderFiles(fileIds)}
          />
        );
      case 'miembros':
        return (
          <SeccionMiembros
            proyecto={proyecto}
            miId={miId}
            onInvitar={() => setModal('invitar')}
            onCambiarRol={(idUser, role) => void accion(() => apiSend('PATCH', `${base}/miembros`, { idUser, role }), 'Rol actualizado.')}
            onRetirar={retirarMiembro}
          />
        );
      case 'memoria':
        return (
          <ProjectMemory
            base={base}
            onOpenConversation={(id) => {
              setIdConversacion(id);
              setSeccion('conversaciones');
            }}
          />
        );
      case 'detalles':
        return (
          <SeccionDetalles
            proyecto={proyecto}
            guardando={ocupado}
            onGuardar={(cambios) => void accion(() => apiSend('PATCH', base, cambios), 'Cambios guardados. Los asistentes los usan desde su próxima respuesta.')}
            onDesignar={() => setModal('agentes')}
            onRetirarAgente={(code) =>
              pedirConfirmacion({
                titulo: 'Retirar el asistente',
                texto: 'Sus conversaciones quedan en el proyecto, pero de solo lectura.',
                accion: 'Retirar',
                hacer: () => accion(() => apiSend('DELETE', `${base}/agentes?code=${encodeURIComponent(code)}`), 'Asistente retirado del proyecto.'),
              })
            }
            onArchivar={() =>
              pedirConfirmacion({
                titulo: 'Archivar el proyecto',
                texto: 'Los miembros y los asistentes dejan de verlo. Usted lo puede restaurar desde Archivados.',
                accion: 'Archivar',
                hacer: async () => {
                  const ok = await accion(() => apiSend('DELETE', base), null);
                  if (ok) router.push('/process/proyectos');
                  return ok;
                },
              })
            }
            onRestaurar={() => void accion(() => apiSend('PATCH', base, { archived: false }), 'Proyecto restaurado.')}
            onLogoChanged={(logoVersion) => {
              setProyecto((p) => (p ? { ...p, logoVersion } : p));
              setAviso({ tipo: 'ok', texto: logoVersion ? 'Logo guardado.' : 'Logo quitado.' });
            }}
          />
        );
    }
  };

  // Glass header (2026-12-04, as in the chat): the project logo when it has
  // one, otherwise the agent, centered; the name in a pill.
  // Same pulsing ring as the chat avatar while the thread agent is working (2026-12-04).
  const threadWorking =
    !!conversacion &&
    vistaEstadoAgente(estados.get(conversacion.id) ?? conversacion.agentStatus ?? null, conversacion.agent.displayName).trabajando;
  const cabeceraHilo = conversacion && agenteConversacion && proyecto && (
    <ChatThreadHeader
      compact={escritorio}
      testId='proyecto-hilo-cabecera'
      pinned={threadWorking}
      avatar={
        <span className={css.threadRing} data-trabajando={threadWorking ? 'true' : undefined}>
          {proyecto.logoVersion ? (
            <span className='chat-glass-header__logo'>
              <ProjectLogo idProject={proyecto.idProject} name={proyecto.name} description={proyecto.description} logoVersion={proyecto.logoVersion} />
            </span>
          ) : (
            <AgentAvatar code={agenteConversacion.code} displayName={agenteConversacion.displayName} avatarUrl={agenteConversacion.avatarUrl} avatarVersion={agenteConversacion.avatarVersion} size={escritorio ? 46 : 60} showStatus={false} withTooltip={false} />
          )}
        </span>
      }
      title={conversacion.title ?? 'Conversación'}
      subtitle={
        <>
          {proyecto.name} · {agenteConversacion.displayName}
          {mencionables.length > 0 && ` · con @: ${mencionables.map((m) => m.nombre).join(', ')}`}
        </>
      }
      left={
        !escritorio ? (
          <ActionIcon variant='subtle' color='gray' size={44} onClick={() => setIdConversacion(null)} aria-label='Volver al proyecto'>
            <IconArrowLeft size={20} />
          </ActionIcon>
        ) : null
      }
      right={
        <>
          {conversacion.puedoGestionar && (
            <Menu position='bottom-end' withinPortal shadow='md'>
              <Menu.Target>
                <ActionIcon variant='subtle' color='gray' size={44} aria-label='Opciones de la conversación' data-testid='proyecto-hilo-opciones'>
                  <IconDotsVertical size={20} />
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => setModal('renombrar')} data-testid='proyecto-hilo-renombrar'>
                  Renombrar
                </Menu.Item>
                <Menu.Item color='red' leftSection={<IconTrash size={16} />} onClick={() => eliminarConversacion(conversacion)} data-testid='proyecto-hilo-eliminar'>
                  Eliminar
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          )}
        </>
      }
      below={
        // Phone: the thread covers the project header; the meter pill stays on top.
        !escritorio ? (
          <div className={css.medidorMovil}>
            <MedidorConsumo agentes={consumo} cargado={consumoCargado} />
          </div>
        ) : null
      }
    />
  );

  const hilo =
    conversacion && agenteConversacion && proyecto ? (
      <>
        {cabeceraHilo}
        <ChatThread
          key={conversacion.id}
          agent={agenteConversacion}
          project={{ idConversation: conversacion.id, name: proyecto.name, readOnly: conversacion.soloLectura, agentNote: conversacion.sinAsistente, mencionables }}
          currentUserId={miId}
          active
        />
      </>
    ) : null;

  const modales = proyecto ? (
    <>
      <NuevaConversacionModal
        opened={modal === 'conversacion'}
        proyecto={proyecto}
        onClose={() => setModal(null)}
        onCreada={(id) => {
          setModal(null);
          setSeccion('conversaciones');
          setIdConversacion(id);
          void cargar();
        }}
      />
      <RenombrarConversacionModal
        opened={modal === 'renombrar'}
        idProject={idProject}
        conversacion={conversacion}
        onClose={() => setModal(null)}
        onRenombrada={() => {
          setModal(null);
          avisar({ tipo: 'ok', texto: 'Conversación renombrada.' });
          void cargar();
        }}
      />
      <VincularCorreoModal
        opened={modal === 'correo'}
        proyecto={proyecto}
        onClose={() => setModal(null)}
        onVinculado={() => {
          setModal(null);
          avisar({ tipo: 'ok', texto: 'Correo vinculado al proyecto.' });
          void cargar();
        }}
      />
      <VincularSolicitudModal
        opened={modal === 'solicitud'}
        proyecto={proyecto}
        onClose={() => setModal(null)}
        onVinculado={() => {
          setModal(null);
          avisar({ tipo: 'ok', texto: 'Solicitud vinculada al proyecto.' });
          void cargar();
        }}
      />
      <InvitarModal
        opened={modal === 'invitar'}
        proyecto={proyecto}
        onClose={() => setModal(null)}
        onInvitados={(n) => {
          setModal(null);
          avisar({ tipo: 'ok', texto: n === 1 ? 'Persona agregada al proyecto.' : `${n} personas agregadas al proyecto.` });
          void cargar();
        }}
      />
      <DesignarAgenteModal
        opened={modal === 'agentes'}
        proyecto={proyecto}
        onClose={() => setModal(null)}
        onDesignados={() => {
          setModal(null);
          avisar({ tipo: 'ok', texto: 'Asistente agregado al proyecto.' });
          void cargar();
        }}
      />
      <ConfirmarModal
        opened={confirmar !== null}
        titulo={confirmar?.titulo ?? ''}
        texto={confirmar?.texto ?? ''}
        accion={confirmar?.accion ?? ''}
        color={confirmar?.color}
        cargando={ocupado}
        onClose={() => setConfirmar(null)}
        onConfirmar={() => {
          const c = confirmar;
          if (!c) return;
          void c.hacer().then(() => setConfirmar(null));
        }}
      />
    </>
  ) : null;

  // ─── Celular: conversación a pantalla completa ───
  if (inmersivo && hilo) {
    return (
      <div className='chat-page-shell--completa'>
        <Box className='chat-page-thread chat-page-thread--completa' data-testid='proyecto-hilo'>
          {hilo}
        </Box>
        {modales}
      </div>
    );
  }

  // «Silenciar notificaciones» (2026-11-23): per person; not offered on an archived project.
  const botonSilenciar =
    proyecto && !proyecto.archived ? (
      <BotonSilenciar
        idProject={proyecto.idProject}
        muted={proyecto.muted === true}
        onChange={(muted) => setProyecto((p) => (p ? { ...p, muted } : p))}
        avisar={avisar}
      />
    ) : null;

  const cabeceraProyecto = (
    <div className={css.cabeceraProyecto}>
      <Anchor component={Link} href={listHref} size='xs' c='dimmed'>
        <Group gap={4} wrap='nowrap'>
          <IconArrowLeft size={14} />
          <span>Proyectos</span>
        </Group>
      </Anchor>
      {proyecto ? (
        <>
          <Group gap={6} mt={6} wrap='nowrap' align='flex-start' justify='space-between'>
            <Group gap={8} wrap='nowrap' align='center' style={{ minWidth: 0 }}>
              <span className={css.cardMonogram} aria-hidden>
                <ProjectLogo
                  idProject={proyecto.idProject}
                  name={proyecto.name}
                  description={proyecto.description}
                  logoVersion={proyecto.logoVersion}
                  className={css.cardMonogramImg}
                />
              </span>
              <Title order={2} fz={18} fw={700} lineClamp={2} style={{ minWidth: 0 }} data-testid='proyecto-nombre'>
                {proyecto.name}
              </Title>
            </Group>
            {botonSilenciar}
          </Group>
          <Group gap={6} mt={6} wrap='wrap'>
            <Badge size='sm' variant='light' color='blue' style={{ textTransform: 'none' }} leftSection={<CompanyMark name={proyecto.company.companyName} size={11} />}>
              {proyecto.company.companyName}
            </Badge>
            <BadgeRol role={proyecto.myRole} />
            {proyecto.muted && <BadgeSilenciado />}
            {proyecto.archived && (
              <Badge size='sm' variant='light' color='yellow'>
                Archivado
              </Badge>
            )}
          </Group>
          {proyecto.schedule && (
            <Box mt={8}>
              <ScheduleCompact schedule={proyecto.schedule} />
            </Box>
          )}
          <Group gap={8} mt={8} wrap='wrap' style={{ rowGap: 4 }}>
            <AgentesApilados agentes={proyecto.agents} size={24} trabajando={workingAgentIds} />
            {proyecto.members.length > 0 && (
              <>
                <Divider orientation='vertical' />
                <StackedPeople people={proyecto.members} size={24} max={5} />
              </>
            )}
            <Text size='xs' c='dimmed' className={css.truncar} style={{ flex: '1 1 140px' }}>
              {teamSummary(proyecto)}
            </Text>
          </Group>
        </>
      ) : (
        <Stack gap={8} mt={8}>
          <Skeleton height={18} width='80%' radius='sm' />
          <Skeleton height={12} width='50%' radius='sm' />
        </Stack>
      )}
    </div>
  );

  // ─── Escritorio: dos columnas ───
  // The left panel can be hidden; the choice is remembered in this browser (SIDEBAR_KEY).
  if (escritorio) {
    return (
      <div className={css.pantalla}>
        <Encabezado
          titulo={proyecto?.name ?? 'Proyecto'}
          derecha={
            <Group gap='xs' wrap='nowrap' className={css.headerActions}>
              <Tooltip
                label={
                  sidebarOpen
                    ? 'Ocultar menú del proyecto (Ctrl+B / ⌘B)'
                    : 'Mostrar menú del proyecto (Ctrl+B / ⌘B)'
                }
                withArrow
              >
                <Button
                  size='xs'
                  variant={sidebarOpen ? 'light' : 'default'}
                  radius='xl'
                  leftSection={
                    sidebarOpen ? <IconLayoutSidebarLeftCollapse size={16} /> : <IconLayoutSidebarLeftExpand size={16} />
                  }
                  onClick={toggleSidebar}
                  aria-expanded={sidebarOpen}
                  data-testid='proyecto-toggle-sidebar'
                  style={{ flexShrink: 0 }}
                >
                  {sidebarOpen ? 'Ocultar menú' : 'Menú'}
                </Button>
              </Tooltip>
              <div className={css.headerMeter}>
                <MedidorConsumo agentes={consumo} cargado={consumoCargado} />
              </div>
            </Group>
          }
        />
        {aviso && <AvisoArriba aviso={aviso} onClose={() => setAviso(null)} />}
        <div className={`${css.layout} ${sidebarOpen ? '' : css.layoutCollapsed} ${sidebarAnimated ? css.layoutAnimated : ''}`}>
          <Card
            withBorder
            radius='md'
            p={0}
            className={`${css.columna} ${sidebarOpen ? '' : css.sidebarHidden}`}
            aria-hidden={!sidebarOpen}
            // Hidden panel: out of the Tab order and of screen readers (it is only transparent).
            inert={!sidebarOpen}
          >
            {cabeceraProyecto}
            <div className={css.desplazable}>
              <Stack gap={2} p={8}>
                {SECCIONES.map((s) => (
                  <NavLink
                    key={s}
                    active={seccion === s}
                    label={etiqueta[s]}
                    leftSection={icono[s]}
                    rightSection={
                      conteo[s] !== null ? (
                        <Badge size='sm' variant='light' color='gray'>
                          {conteo[s]}
                        </Badge>
                      ) : undefined
                    }
                    onClick={() => setSeccion(s)}
                    style={{ borderRadius: 'var(--mantine-radius-md)', minHeight: 40 }}
                    data-testid={`proyecto-seccion-${s}`}
                  />
                ))}
              </Stack>
              {seccion === 'conversaciones' && <Box px={8} pb={12}>{contenidoSeccion('conversaciones')}</Box>}
            </div>
          </Card>
          <Card withBorder radius='md' p={0} className={css.columna}>
            {seccion === 'conversaciones' ? (
              hilo ? (
                <Box className={`chat-page-thread chat-page-thread--panel ${css.hilo}`} data-testid='proyecto-hilo'>
                  {hilo}
                </Box>
              ) : proyecto ? (
                <Stack align='center' justify='center' gap={6} style={{ flex: 1 }} p='lg'>
                  <IconFolder size={30} color='var(--mantine-color-dimmed)' />
                  <Text size='sm' fw={600}>
                    Escoja o abra una conversación
                  </Text>
                  <Text size='xs' ta='center' c='dimmed' maw={360}>
                    Cada conversación tiene su propia memoria; todas comparten las instrucciones, los archivos y lo vinculado al proyecto.
                  </Text>
                </Stack>
              ) : (
                <EsqueletoHilo />
              )
            ) : (
              <>
                <Group className='chat-panel__header' p='sm' gap={8} wrap='nowrap'>
                  {icono[seccion]}
                  <Text fw={600}>{etiqueta[seccion]}</Text>
                </Group>
                <div className={css.panel}>{contenidoSeccion(seccion)}</div>
              </>
            )}
          </Card>
        </div>
        {modales}
      </div>
    );
  }

  // ─── Celular y tableta: pestañas ───
  return (
    <div className={css.pantalla}>
      <Group gap={4} wrap='nowrap' className={css.encabezado}>
        <ActionIcon component={Link} href={listHref} variant='subtle' color='gray' size={44} aria-label='Volver a Proyectos'>
          <IconArrowLeft size={20} />
        </ActionIcon>
        <Box style={{ minWidth: 0, flex: 1 }}>
          {proyecto ? (
            <>
              <Title order={1} fz={17} fw={700} className={css.truncar} data-testid='proyecto-nombre'>
                {proyecto.name}
              </Title>
              <Group gap={6} wrap='nowrap'>
                <CompanyMark name={proyecto.company.companyName} size={11} />
                <Text size='xs' c='dimmed' className={css.truncar}>
                  {proyecto.company.companyName} · {proyecto.agents.map((a) => a.displayName).join(', ')}
                </Text>
              </Group>
            </>
          ) : (
            <Stack gap={6}>
              <Skeleton height={16} width='70%' radius='sm' />
              <Skeleton height={10} width='45%' radius='sm' />
            </Stack>
          )}
        </Box>
        {botonSilenciar}
        {proyecto && <BadgeRol role={proyecto.myRole} />}
      </Group>
      {proyecto && (
        <div className={css.medidorMovil}>
          <MedidorConsumo agentes={consumo} cargado={consumoCargado} />
        </div>
      )}
      {proyecto?.schedule && (
        <Box px={8}>
          <ScheduleCompact schedule={proyecto.schedule} />
        </Box>
      )}
      <div className={css.pestanas} ref={tabStripRef}>
        <Tabs value={seccion} onChange={(v) => esSeccion(v) && setSeccion(v)} variant='default'>
          <Tabs.List>
            {SECCIONES.map((s) => (
              <Tabs.Tab
                key={s}
                value={s}
                leftSection={icono[s]}
                rightSection={
                  conteo[s] ? (
                    <Badge size='xs' variant='light' color='gray' circle={conteo[s]! < 10}>
                      {conteo[s]}
                    </Badge>
                  ) : undefined
                }
                data-testid={`proyecto-tab-${s}`}
              >
                {etiqueta[s]}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs>
      </div>
      {aviso && <AvisoArriba aviso={aviso} onClose={() => setAviso(null)} />}
      <div className={css.panel} style={{ padding: '4px 4px 16px' }} data-testid='proyecto-panel'>
        {contenidoSeccion(seccion)}
      </div>
      {modales}
    </div>
  );
}
