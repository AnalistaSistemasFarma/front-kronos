/**
 * Módulo «Proyectos» de SynerLink — contratos entre la API y la interfaz.
 *
 * Solo tipos (sin código de servidor): lo importan las rutas de
 * app/api/proyectos/** y los componentes de components/proyectos/**.
 * El porqué del diseño está en el encabezado de ChatProject (prisma/schema.prisma).
 */
import type { ProjectCapabilities, ProjectProfile, ProjectRole } from '../chat/projects-rules';
import type { EstadoAgenteProyectoDto } from './estado-agente';
import type { ProjectHealth, ProjectStatus } from './schedule-rules';
import type { ProjectPriority } from './priority-rules';

export type { ProjectCapabilities, ProjectRole };

export interface EmpresaDto {
  idCompany: number;
  companyName: string;
}

export interface PersonaDto {
  id: string;
  name: string;
}

/** A person shown with an avatar (photo or initials), e.g. a project responsible (2026-12-10). */
export interface PersonaAvatarDto extends PersonaDto {
  avatarUrl: string | null;
}

/** Lo mínimo para pintar un agente (avatar y nombre). */
export interface AgenteMiniDto {
  idAgent: number;
  code: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
  avatarVersion: number | null;
}

/**
 * Project schedule (2026-12-10): dates, status, progress and health. Rules in schedule-rules.ts.
 * Dates are YYYY-MM-DD. When the database has no dates yet (before the backfill) the server
 * sends the suggested ones with datesSuggested = true.
 */
export interface ProjectScheduleDto {
  startDate: string;
  plannedEndDate: string;
  actualEndDate: string | null;
  status: ProjectStatus;
  /** Progress shown (manual value, else computed, else 0; finished = 100). */
  progress: number;
  /** Progress computed from the schedule tasks; null without tasks. */
  computedProgress: number | null;
  /** Manual progress set by the owner; null = computed. */
  progressOverride: number | null;
  health: ProjectHealth;
  /** The dates were suggested (backfill) and nobody confirmed them yet. */
  datesSuggested: boolean;
  /** The project has no planned end stored: plannedEndDate is only a proposal (2026-12-25). Optional: an older response does not carry it. */
  plannedEndMissing?: boolean;
  /** Today in Bogotá, the reference for the health. */
  today: string;
  /**
   * Project priority (2026-12-11): critical | high | medium | low, null = "Sin prioridad".
   * Optional: an older response does not carry it and it reads as "Sin prioridad".
   */
  priority?: ProjectPriority | null;
}

/** Agente que el dueño PUEDE designar en una empresa, con los perfiles que admite. */
export interface AgenteDesignableDto extends AgenteMiniDto {
  profiles: string[];
  /** Agente de DESARROLLO (2026-10-27): solo a estos se les ofrece código y repos. */
  esDesarrollo?: boolean;
  /** Agente de OTRA empresa (2026-11-25): trabaja con los conectores de esa empresa. */
  otraEmpresa?: { idCompany: number; companyName: string; profile: string; profileLabel: string } | null;
}

/** Agente designado en un proyecto, visto por ESTA persona. */
export interface AgenteProyectoDto extends AgenteMiniDto {
  /** Sigue designado, activo y con el módulo habilitado. */
  disponible: boolean;
  /** Esta persona le puede escribir (rol + permiso del agente en la empresa). */
  puedoEscribir: boolean;
  /** Can be mentioned with @ in a conversation, even without the assignment (2026-12-29). */
  canMention: boolean;
  /** Si no puede, por qué (texto para la interfaz). */
  motivo: string | null;
  /** Agente de OTRA empresa (2026-11-25): el perfil de SU empresa con el que trabaja aquí. */
  conectoresOtraEmpresa?: { profile: string; profileLabel: string } | null;
}

export interface ProyectoResumenDto {
  idProject: number;
  name: string;
  description: string | null;
  company: EmpresaDto;
  profile: { key: string; label: string };
  myRole: ProjectRole;
  archived: boolean;
  agents: AgenteMiniDto[];
  memberCount: number;
  conversationCount: number;
  linkCount: number;
  fileCount: number;
  /** Tareas del cronograma (2026-10-18). */
  taskCount: number;
  updatedAt: string;
  /**
   * Agentes trabajando AHORA en sus conversaciones (2026-10-20). Opcional: una
   * respuesta vieja no lo trae y la tarjeta simplemente no lo pinta. Lo que
   * cambie después llega por el pulso del chat.
   */
  trabajando?: EstadoAgenteProyectoDto[];
  /**
   * The person in session muted this project's notifications (2026-11-23).
   * Optional: an older response does not carry it and it reads as not muted.
   */
  muted?: boolean;
  /**
   * Logo version (its updated_at) or null without a logo (2026-12-03). The image is at
   * projectLogoUrl(idProject, logoVersion). Optional: an older response shows the initials.
   */
  logoVersion?: string | null;
  /** Dates, status, progress and health (2026-12-10). Optional: an older response does not carry it. */
  schedule?: ProjectScheduleDto;
  /**
   * The person can change dates, status, progress and priority: the owner or a SynerLink admin,
   * never on an archived project (2026-12-10; on the list since 2026-12-11 for the priority menu).
   */
  canEditSchedule?: boolean;
  /** Project owner (2026-12-10), for the portfolio owner filter. */
  owner?: PersonaDto | null;
  /**
   * Project responsibles (2026-12-10): the people shown as avatars on the portfolio and used by the
   * "Responsable" filter. Today the owner (the only leading role). Optional: an older response does not carry it.
   */
  responsibles?: PersonaAvatarDto[];
  /**
   * Portfolio preview (2026-12-11), all optional (an older response does not carry them):
   * members with avatars (owner first, up to 12; memberCount has the total), open schedule tasks,
   * linked requests and emails, and the last activity (project update or last conversation message).
   */
  members?: PersonaAvatarDto[];
  openTaskCount?: number;
  requestCount?: number;
  emailCount?: number;
  lastActivityAt?: string | null;
}

export interface ListaProyectosDto {
  /** Empresas donde la persona tiene el módulo (donde puede crear). */
  companies: EmpresaDto[];
  /** Por empresa (clave = idCompany en texto): agentes que puede designar. */
  designables: Record<string, AgenteDesignableDto[]>;
  profiles: ProjectProfile[];
  projects: ProyectoResumenDto[];
}

export interface MiembroDto {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: ProjectRole;
}

export interface ArchivoDto {
  id: number;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  createdAt: string;
  uploadedBy: PersonaDto | null;
  /** Lo generó un agente en una conversación del proyecto (2026-10-23). */
  uploadedByAgent: { idAgent: number; name: string; idConversation: number | null } | null;
  downloadUrl: string;
  puedoQuitar: boolean;
  /** Carpeta del archivo (2026-11-06); null = la raíz. */
  folderPath: string | null;
}

export interface ConversacionDto {
  id: number;
  title: string | null;
  createdAt: string;
  lastMessageAt: string | null;
  agent: AgenteMiniDto;
  createdBy: PersonaDto | null;
  /** Null = se puede escribir. Si no, el motivo (rol, agente retirado…). */
  soloLectura: string | null;
  /**
   * The person does not have the conversation's agent assigned (2026-11-29):
   * they use it only here. Null = they have it (or it is read-only). When set,
   * it is the notice to show.
   */
  sinAsistente: string | null;
  /**
   * Puedo RENOMBRAR y ELIMINAR esta conversación (2026-10-29): la creé y sigo
   * escribiendo, soy el dueño del proyecto o administrador. La reja real está
   * en el servidor; esto solo dice si se pintan las acciones.
   */
  puedoGestionar?: boolean;
  /**
   * Estado del agente en esta conversación al cargar (2026-10-20): el mismo
   * indicador del chat. Null = nunca reportó nada. Lo que cambie después llega
   * por el pulso del chat.
   */
  agentStatus?: EstadoAgenteProyectoDto | null;
}

export interface CorreoVinculadoDto {
  id: number;
  subject: string;
  senderName: string | null;
  senderEmail: string | null;
  lastMessageAt: string | null;
  messageCount: number | null;
  summary: string | null;
  linkedBy: PersonaDto | null;
  linkedAt: string;
  /** Solo para quien lo vinculó: abre el hilo en SU módulo Correo. */
  abrirUrl: string | null;
  puedoQuitar: boolean;
}

export interface SolicitudVinculadaDto {
  id: number;
  idRequest: number;
  subject: string;
  processName: string | null;
  companyName: string | null;
  /** Estado actual del caso (vivo), si se pudo leer. */
  estado: string | null;
  linkedBy: PersonaDto | null;
  linkedAt: string;
  /** El caso en SynerLink: al abrirlo, SynerLink vuelve a validar el permiso. */
  url: string;
  puedoQuitar: boolean;
}

export interface ProyectoDetalleDto extends ProyectoResumenDto {
  instructions: string | null;
  createdAt: string;
  capabilities: ProjectCapabilities;
  agents: AgenteProyectoDto[];
  members: MiembroDto[];
  files: ArchivoDto[];
  /** Carpetas de los archivos (rutas «A/B/C», incluidas las vacías). */
  folders: string[];
  conversations: ConversacionDto[];
  links: { emails: CorreoVinculadoDto[]; requests: SolicitudVinculadaDto[] };
  /** Subagentes APROBADOS del equipo (F2, 2026-10-18). */
  teamCount: number;
}

/** Un hilo del buzón PROPIO, para escoger cuál vincular. */
export interface HiloElegibleDto {
  conversationId: string;
  subject: string;
  senderName: string | null;
  senderEmail: string | null;
  lastMessageAt: string | null;
  extracto: string | null;
  yaVinculado: boolean;
}

/** Una solicitud que la persona ve, para escoger cuál vincular. */
export interface SolicitudElegibleDto {
  idRequest: number;
  subject: string;
  processName: string | null;
  estado: string | null;
  createdAt: string | null;
  yaVinculada: boolean;
}

export interface CandidatoDto {
  id: string;
  name: string;
  email: string;
  /** Empresas donde tiene el permiso Proyectos (2026-11-27: se invita desde cualquiera). */
  companies: string[];
}

/* ───────────────────────────── Cronograma (2026-10-18) ───────────────────────────── */

export interface TareaDto {
  id: number;
  title: string;
  description: string | null;
  responsible: PersonaDto | null;
  /** AAAA-MM-DD (fecha de calendario). */
  startDate: string;
  endDate: string;
  status: 'pendiente' | 'en_curso' | 'hecha' | 'bloqueada';
  progress: number | null;
  isMilestone: boolean;
  /** 'agente' = la propuso un asistente y una persona la confirmó. */
  origin: 'persona' | 'agente';
  createdBy: PersonaDto | null;
  createdAt: string;
  updatedBy: PersonaDto | null;
  updatedAt: string | null;
  puedoEditar: boolean;
  puedoBorrar: boolean;
}

/** Actividad del workflow de una solicitud (task_request_general), como sub-ítem. */
export interface ActividadSolicitudDto {
  id: number;
  task: string;
  idStatus: number | null;
  status: string | null;
  assignedTo: string | null;
  startDate: string | null;
  endDate: string | null;
  resolvedAt: string | null;
}

export interface SolicitudCronogramaDto {
  /** Id del vínculo (chat_project_request). */
  idLink: number;
  idRequest: number;
  subject: string;
  processName: string | null;
  /** Estado vivo del caso. */
  estado: string | null;
  idStatus: number | null;
  createdAt: string | null;
  resolvedAt: string | null;
  /** Fecha objetivo que le puso el proyecto (el «vencimiento»). */
  targetDate: string | null;
  url: string;
  linkedBy: PersonaDto | null;
  actividades: ActividadSolicitudDto[];
  puedoFijarFecha: boolean;
  puedoQuitar: boolean;
}

export interface PropuestaDto {
  id: number;
  kind: string;
  kindLabel: string;
  summary: string;
  source: 'puente' | 'mcp';
  agent: AgenteMiniDto | null;
  requestedFor: PersonaDto | null;
  createdAt: string;
  expiresAt: string;
  puedoConfirmar: boolean;
  motivo: string | null;
}

/** Pending proposal to organize the files, with the changes it would make right now. */
export interface FileProposalDto extends PropuestaDto {
  newFolders: string[];
  /** Folder null = the root of the project. */
  moves: { fileName: string; from: string | null; to: string | null }[];
  /** Why it cannot be confirmed as it is (e.g. a repeated name), or null. */
  problem: string | null;
}

export interface CronogramaDto {
  /** Hoy en Bogotá (AAAA-MM-DD): la línea roja del Gantt. */
  hoy: string;
  tasks: TareaDto[];
  requests: SolicitudCronogramaDto[];
  /** Miembros que pueden ser responsables. */
  members: PersonaDto[];
  capabilities: { crear: boolean; vincular: boolean; fijarFecha: boolean };
  proposals: PropuestaDto[];
  /** Avisos no fatales (p. ej. no se pudo leer el estado vivo de las solicitudes). */
  avisos: string[];
}

export interface EventoAuditoriaDto {
  id: number;
  action: string;
  detail: string;
  by: PersonaDto | null;
  agent: string | null;
  via: string;
  at: string;
}

/** One change of the project files (rename, move, order, folders; 2026-12-21). */
export interface FileEventDto {
  id: number;
  action: string;
  actionLabel: string;
  detail: string;
  by: string | null;
  via: string;
  at: string;
}

/** Concesión de 24 h para gestionar Proyectos desde un asistente (kronos-mcp). */
export interface ConcesionProyectoDto {
  id: number;
  agent: AgenteMiniDto;
  /** null = todos los proyectos de la persona. */
  project: { idProject: number; name: string } | null;
  createdAt: string;
  expiresAt: string;
  idChatConversation: number;
}

/* ─────────────── Equipo de subagentes (F2, 2026-10-18) ─────────────── */

export type HerramientaEquipoDto = 'archivos' | 'trabajo' | 'web' | 'conectores';
export type ModeloSubagenteDto = 'haiku' | 'sonnet' | 'opus';

export interface SubagenteDto {
  id: number;
  /** Identificador que usa el asistente (`subagent_type`). */
  slug: string;
  name: string;
  purpose: string;
  instructions: string | null;
  tools: HerramientaEquipoDto[];
  /** null = el del asistente principal. */
  model: ModeloSubagenteDto | null;
  status: 'propuesto' | 'aprobado' | 'descartado';
  origin: 'agente' | 'persona';
  /** Asistente que lo sugirió. */
  suggestedBy: string | null;
  createdAt: string;
  reviewedBy: PersonaDto | null;
  reviewedAt: string | null;
  /** Últimos 30 días. */
  uso30d: { corridas: number; tokens: number; ultima: string | null };
}

export interface PedidoEquipoDto {
  id: number;
  status: 'pendiente' | 'en_curso' | 'lista' | 'fallida' | 'vencida';
  requestedAt: string;
  finishedAt: string | null;
  requestedBy: PersonaDto | null;
  agent: AgenteMiniDto | null;
  error: string | null;
  suggested: number;
}

/** Lo que hizo un subagente en un turno (lo reporta el puente). */
export interface CorridaSubagenteDto {
  id: number;
  slug: string;
  name: string;
  description: string;
  status: 'ok' | 'error' | 'cancelado';
  conversation: { id: number; title: string | null } | null;
  startedAt: string;
  durationMs: number | null;
  totalTokens: number;
  toolUses: number;
  model: string | null;
}

export interface EquipoDto {
  /** El dueño puede apagar el equipo sin borrarlo. */
  enabled: boolean;
  /** Subagentes a la vez (el puente lo acota con su propio tope). */
  maxParallel: number;
  topeMaximo: number;
  /** Siempre 1: los subagentes no lanzan otros. */
  profundidad: number;
  maxEquipo: number;
  /** Herramientas del catálogo que admite el perfil del proyecto. */
  disponibles: HerramientaEquipoDto[];
  profileLabel: string;
  capacidades: { ver: boolean; sugerir: boolean; aprobar: boolean; configurar: boolean };
  /** ¿El editor también aprueba? (PROYECTOS_EQUIPO_EDITOR_APRUEBA). */
  editorAprueba: boolean;
  /** Asistentes con los que ESTA persona puede pedir una sugerencia. */
  sugeridores: AgenteMiniDto[];
  members: SubagenteDto[];
  /** El pedido de «Sugerir equipo» más reciente. */
  pedido: PedidoEquipoDto | null;
  corridas: CorridaSubagenteDto[];
  consumo30d: { corridas: number; tokens: number };
}
