import { prisma } from '../prisma';
import { projectsEnabledFor } from './projects-rules';

/**
 * Resolución de permisos del módulo "Asistentes IA" (chat de agentes).
 *
 * Mismo patrón que lib/health-records/access.ts: se reusa el esquema existente
 * (process -> subprocess -> subprocess_user_company -> company_user) en vez
 * de crear una tabla de permisos propia.
 *
 *   - Nivel 1 (módulo):  el usuario tiene el subproceso CHAT_MODULE_URL en
 *                        alguna empresa -> ve el módulo.
 *   - Nivel 2 (agente):  cada agente tiene SU PROPIO subproceso
 *                        (agent.id_subprocess, p.ej. '/process/chat/orus').
 *                        Tener ese subproceso en la empresa X = puede hablar
 *                        con ese agente en la empresa X.
 *   - Nivel 3 (empresa): cada fila cuelga de un company_user, así que el
 *                        permiso siempre está acotado a UNA empresa.
 *
 * -------------------------------------------------------------------------
 * DECISIÓN DE DISEÑO — por qué NO existe `user_agent_access`
 * -------------------------------------------------------------------------
 * El diseño original contemplaba una tabla `user_agent_access`
 * (id_user, id_agent, granted_by, granted_at) además del subproceso por
 * agente. Las dos cosas representan EXACTAMENTE el mismo permiso, así que
 * había que escoger una sola fuente de verdad. Se escogió el SUBPROCESO y la
 * tabla NO se creó. Razones:
 *
 *   1. Nicolás pidió que el permiso se asigne desde
 *      /process/administration/users "como cualquier otro módulo". Esa
 *      pantalla lee /api/subprocesses y escribe en subprocess_user_company;
 *      con el subproceso, el módulo aparece ahí solo, sin una línea de UI
 *      nueva. Con `user_agent_access` habría que construir otra pantalla.
 *   2. `user_agent_access` no tiene empresa. El permiso de SynerLink SÍ es
 *      por empresa (la tripleta usuario/empresa/subproceso). Una tabla plana
 *      usuario->agente no puede expresar "puede hablar con Orus en GSS pero
 *      no en Ryan", y conviviendo con el subproceso daría dos respuestas
 *      distintas a la misma pregunta.
 *   3. La auditoría que justificaba la tabla (quién otorgó y cuándo) ya
 *      existe: app/api/users/[id]/subprocesses/route.ts escribe en
 *      `user_audit_log` la acción UPDATE_SUBPROCESSES con performed_by y
 *      created_at en cada cambio de asignación. No hay nada que ganar.
 *   4. Dos fuentes de verdad de un permiso no son redundancia inofensiva:
 *      basta con que un endpoint consulte la equivocada para abrir un hueco.
 *
 * Lo que SÍ existe es `agent_company`, que es OTRA cosa: la AGRUPACIÓN (las
 * "carpetas" de la interfaz), no el permiso. Un usuario ve un agente en una
 * empresa solo si se cumplen LAS DOS condiciones:
 *   (a) el agente pertenece a esa empresa   (agent_company), y
 *   (b) el usuario tiene el subproceso del agente en esa misma empresa
 *       (subprocess_user_company).
 */

/** Subproceso de acceso al módulo (marcador de permiso, no una página). */
export const CHAT_MODULE_URL = '/process/chat';

/** Acceso de un usuario a UN agente dentro de UNA empresa. */
export interface ChatAgentCompanyAccess {
  idCompany: number;
  companyName: string;
  /** true si el agente tiene esta empresa marcada como principal. */
  isPrimary: boolean;
}

/** Un agente visible para el usuario, con las empresas donde puede usarlo. */
export interface ChatAgentAccess {
  idAgent: number;
  code: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
  /** Marca de tiempo de la foto subida, o null. NO viajan los bytes: el
   *  avatar se pide aparte, por su endpoint, y así se cachea. */
  avatarVersion: number | null;
  description: string | null;
  sortOrder: number;
  /** Empresas donde el usuario tiene permiso sobre ESTE agente. */
  companies: ChatAgentCompanyAccess[];
  /**
   * El agente está atendiendo un turno EN CUALQUIER CONVERSACIÓN.
   *
   * Distinto del indicador de estado, que es por hilo: ese solo lo ve quien
   * está en esa conversación. Este es global —"está ocupado, aunque no sea con
   * usted"— y es lo que pinta el aro alrededor del avatar.
   */
  busy: boolean;
  /** Tiene PROYECTOS habilitados (CHAT_PROJECTS_AGENTS, lib/chat/projects-rules.ts). */
  projectsEnabled: boolean;
}

/** Resultado completo de la resolución de permisos del módulo. */
export interface ChatAccess {
  /** El usuario tiene el subproceso del módulo en alguna empresa. */
  canUseChat: boolean;
  /** Empresas donde el usuario tiene el subproceso del módulo. */
  companies: ChatAgentCompanyAccess[];
  /** Agentes que puede ver, ya filtrados por permiso y por empresa. */
  agents: ChatAgentAccess[];
  /**
   * Inactive agents that this person still holds a permission for. Only their old direct
   * conversations can be READ (assertRetiredConversationRead). Never use this list to
   * send, create, forward or mention.
   */
  retiredAgents: ChatAgentAccess[];
}

/**
 * Devuelve qué agentes puede ver el usuario y en qué empresas.
 *
 * Una sola consulta a subprocess_user_company trae tanto el subproceso del
 * módulo como los subprocesos-permiso de cada agente; después se cruza con
 * agent_company para no mostrar un agente en una empresa a la que no
 * pertenece.
 */
/**
 * CACHÉ CORTA (2026-10-22, rendimiento): getChatAccess corre en /api/chat/access, en
 * /api/chat/conversations y en cada endpoint que valida un agente o una conversación, y
 * cada vez eran ~8 consultas (los `include` de Prisma son consultas aparte). El catálogo
 * de agentes y los permisos del usuario se reutilizan unos segundos; el estado «ocupado»
 * (marcarAgentesOcupados) se sigue leyendo fresco en cada llamada.
 * Un permiso asignado o quitado tarda como mucho CHAT_ACCESS_CACHE_MS en notarse (en el
 * proceso que lo cambió es inmediato: invalidateChatAccessCache).
 */
export const CHAT_ACCESS_CACHE_MS = 30_000;

type CacheEntry<T> = { at: number; promise: Promise<T> };

const chatAccessCache = ((globalThis as Record<string, unknown>).__kronosChatAccessCache ??= {
  catalog: null,
  grants: new Map(),
}) as {
  catalog: CacheEntry<AgentCatalog> | null;
  grants: Map<string, CacheEntry<GrantRow[]>>;
};

/** Olvida la caché (todo, o solo la de un usuario). Llamar tras cambiar agentes o permisos. */
export function invalidateChatAccessCache(userEmail?: string): void {
  if (userEmail === undefined) {
    chatAccessCache.catalog = null;
    chatAccessCache.grants.clear();
    return;
  }
  chatAccessCache.grants.delete(userEmail.trim().toLowerCase());
}

function cached<T>(
  get: () => CacheEntry<T> | null | undefined,
  load: () => Promise<T>,
  store: (e: CacheEntry<T> | null) => void
): Promise<T> {
  const entry = get();
  if (entry && Date.now() - entry.at < CHAT_ACCESS_CACHE_MS) return entry.promise;
  const promise = load();
  store({ at: Date.now(), promise });
  // Un error no se queda guardado: la siguiente llamada vuelve a consultar.
  promise.catch(() => {
    if (get()?.promise === promise) store(null);
  });
  return promise;
}

// Agents with their permission subprocess. One without id_subprocess is invisible to
// everybody: there is no way to grant it. Inactive agents come too, but getChatAccess puts
// them in `retiredAgents`, never in `agents`.
function loadAgentCatalog() {
  return prisma.agent.findMany({
    where: { id_subprocess: { not: null } },
    include: {
      companies: { include: { company: true } },
    },
    orderBy: [{ sort_order: 'asc' }, { display_name: 'asc' }],
  });
}
type AgentCatalog = Awaited<ReturnType<typeof loadAgentCatalog>>;

function loadGrants(userEmail: string, agentSubprocessIds: number[]) {
  return prisma.subprocessUserCompany.findMany({
    where: {
      companyUser: { user: { email: userEmail } },
      OR: [
        { subprocess: { subprocess_url: CHAT_MODULE_URL } },
        { id_subprocess: { in: agentSubprocessIds } },
      ],
    },
    include: {
      subprocess: true,
      companyUser: { include: { company: true } },
    },
  });
}
type GrantRow = Awaited<ReturnType<typeof loadGrants>>[number];

export async function getChatAccess(userEmail: string): Promise<ChatAccess> {
  const agents = await cached(() => chatAccessCache.catalog, loadAgentCatalog, (e) => {
    chatAccessCache.catalog = e;
  });

  const agentBySubprocessId = new Map(agents.map((a) => [a.id_subprocess as number, a]));

  const grantsKey = userEmail.trim().toLowerCase();
  const rows = await cached(
    () => chatAccessCache.grants.get(grantsKey),
    () => loadGrants(userEmail, [...agentBySubprocessId.keys()]),
    (e) => {
      if (e) chatAccessCache.grants.set(grantsKey, e);
      else chatAccessCache.grants.delete(grantsKey);
    }
  );

  // Empresas donde el usuario tiene el acceso al módulo.
  const moduleCompanies = new Map<number, ChatAgentCompanyAccess>();
  // idAgent -> Set<idCompany> donde el usuario tiene el permiso del agente.
  const grantsByAgent = new Map<number, Set<number>>();

  for (const row of rows) {
    const company = row.companyUser.company;

    if (row.subprocess.subprocess_url === CHAT_MODULE_URL) {
      if (!moduleCompanies.has(company.id_company)) {
        moduleCompanies.set(company.id_company, {
          idCompany: company.id_company,
          companyName: company.company,
          isPrimary: false,
        });
      }
      continue;
    }

    const agent = agentBySubprocessId.get(row.id_subprocess);
    if (!agent) continue;

    let set = grantsByAgent.get(agent.id_agent);
    if (!set) {
      set = new Set<number>();
      grantsByAgent.set(agent.id_agent, set);
    }
    set.add(company.id_company);
  }

  const visibleAgents: ChatAgentAccess[] = [];
  const retiredAgents: ChatAgentAccess[] = [];

  for (const agent of agents) {
    const granted = grantsByAgent.get(agent.id_agent);
    if (!granted || granted.size === 0) continue;

    // El agente solo se muestra en las empresas a las que PERTENECE y en las
    // que además el usuario tiene el permiso.
    const companies = agent.companies
      .filter((ac) => granted.has(ac.id_company))
      .map((ac) => ({
        idCompany: ac.id_company,
        companyName: ac.company.company,
        isPrimary: ac.is_primary,
      }));

    if (companies.length === 0) continue;

    (agent.is_active === false ? retiredAgents : visibleAgents).push({
      idAgent: agent.id_agent,
      code: agent.code,
      displayName: agent.display_name,
      handle: agent.handle,
      avatarUrl: agent.avatar_url,
      avatarVersion: agent.avatar_updated_at ? agent.avatar_updated_at.getTime() : null,
      description: agent.description,
      sortOrder: agent.sort_order,
      companies,
      // Se llena abajo, de una sola consulta para todos.
      busy: false,
      projectsEnabled: agent.is_active !== false && projectsEnabledFor(agent.code),
    });
  }

  await Promise.all([marcarAgentesOcupados(visibleAgents), refreshAgentImages(visibleAgents)]);

  return {
    canUseChat: moduleCompanies.size > 0,
    companies: [...moduleCompanies.values()],
    agents: visibleAgents,
    retiredAgents,
  };
}

/**
 * Marca qué agentes están atendiendo un turno, MIRE QUIEN MIRE.
 *
 * El estado vive en chat_agent_status con clave (conversación, agente): es por
 * hilo. Para el aro del avatar la pregunta es otra —"¿está ocupado con
 * alguien?"— así que basta con que exista UNA fila suya que no esté en reposo.
 *
 * VENTANA DE FRESCURA: si un agente se cae a mitad de turno, su fila queda en
 * 'thinking' para siempre y el aro se quedaría prendido sin que nadie esté
 * trabajando. Por eso solo cuentan las filas tocadas en los últimos 15
 * minutos, que es el mismo tope que tiene un turno en el puente.
 *
 * Una sola consulta agrupada para todos los agentes: esto se pide cada vez que
 * la interfaz refresca su bandeja y no puede costar una consulta por agente.
 */
const FRESCURA_ESTADO_MS = 15 * 60 * 1000;

async function marcarAgentesOcupados(agents: ChatAgentAccess[]): Promise<void> {
  if (agents.length === 0) return;

  const ocupados = await prisma.chatAgentStatus.findMany({
    where: {
      id_agent: { in: agents.map((a) => a.idAgent) },
      state: { not: 'idle' },
      updated_at: { gte: new Date(Date.now() - FRESCURA_ESTADO_MS) },
    },
    select: { id_agent: true },
    distinct: ['id_agent'],
  });

  const set = new Set(ocupados.map((o) => o.id_agent));
  for (const agent of agents) agent.busy = set.has(agent.idAgent);
}

/**
 * Profile image read fresh, not from the 30 s catalog: the app runs in more than one process and
 * invalidateChatAccessCache only clears one, so another process would keep showing the old image.
 * Only the two small columns (never the photo bytes), by primary key. If it fails, the cached image stays.
 */
async function refreshAgentImages(agents: ChatAgentAccess[]): Promise<void> {
  if (agents.length === 0) return;
  try {
    const rows = await prisma.agent.findMany({
      where: { id_agent: { in: agents.map((a) => a.idAgent) } },
      select: { id_agent: true, avatar_url: true, avatar_updated_at: true },
    });
    const byId = new Map(rows.map((r) => [r.id_agent, r]));
    for (const agent of agents) {
      const row = byId.get(agent.idAgent);
      if (!row) continue;
      agent.avatarUrl = row.avatar_url;
      agent.avatarVersion = row.avatar_updated_at ? row.avatar_updated_at.getTime() : null;
    }
  } catch (error) {
    console.error('[chat/access] fresh agent images', error);
  }
}

/**
 * Valida que el usuario pueda hablar con UN agente concreto. Devuelve las
 * empresas donde puede hacerlo, o null si no tiene permiso.
 *
 * Úsela en TODO endpoint que reciba un id_agent del cliente: no basta con que
 * el usuario tenga acceso al módulo.
 */
export async function getChatAgentAccess(
  userEmail: string,
  agentId: number
): Promise<ChatAgentAccess | null> {
  const access = await getChatAccess(userEmail);
  if (!access.canUseChat) return null;
  return access.agents.find((a) => a.idAgent === agentId) ?? null;
}

/**
 * Verificación de PROPIEDAD de una conversación DIRECTA (anti-IDOR). Nunca
 * confíe en un id_conversation que llegue del cliente sin pasar por aquí:
 * valida a la vez que el hilo es del usuario de la sesión Y que el usuario
 * todavía tiene permiso sobre el agente del hilo (un permiso revocado cierra
 * el acceso a las conversaciones viejas).
 *
 * ⚠️ ANCLADA A `kind = 'direct'` A PROPÓSITO. En un GRUPO, `id_user` es solo
 * "quien lo creó": si esta función no filtrara por `kind`, el creador de un
 * grupo entraría por el camino del hilo directo y se saltaría la verificación
 * de participantes. La puerta de los grupos es `assertGroupAccess`
 * (lib/chat/groups.ts).
 *
 * Devuelve null si la conversación no existe, no es un hilo directo, no es
 * suya, o perdió el permiso.
 */
export async function assertConversationOwnership(
  userEmail: string,
  conversationId: number
): Promise<{ id: number; idAgent: number } | null> {
  if (!Number.isInteger(conversationId) || conversationId <= 0) return null;

  const conversation = await prisma.chatConversation.findFirst({
    where: {
      id: conversationId,
      kind: 'direct',
      // El filtro por correo de la sesión es lo que ata el hilo al dueño.
      user: { email: userEmail },
    },
    select: { id: true, id_agent: true },
  });

  if (!conversation) return null;

  const agentAccess = await getChatAgentAccess(userEmail, conversation.id_agent);
  if (!agentAccess) return null;

  return { id: conversation.id, idAgent: conversation.id_agent };
}

/** True when the agent is inactive and this person still holds the permission for it. It only grants reading. */
export async function isRetiredAgentFor(userEmail: string, agentId: number): Promise<boolean> {
  const access = await getChatAccess(userEmail);
  return access.canUseChat && access.retiredAgents.some((a) => a.idAgent === agentId);
}

/**
 * READ access to an old direct conversation whose agent was retired (`agent.is_active = 0`).
 * Same conditions as `assertConversationOwnership` -own thread, chat module, live permission
 * over the agent- except that the agent is inactive. A revoked permission still closes it.
 *
 * It is a separate gate on purpose: every route that writes keeps using the strict one, so a
 * route nobody reviewed stays closed.
 */
export async function assertRetiredConversationRead(
  userEmail: string,
  conversationId: number
): Promise<{ id: number; idAgent: number } | null> {
  if (!Number.isInteger(conversationId) || conversationId <= 0) return null;

  const conversation = await prisma.chatConversation.findFirst({
    where: { id: conversationId, kind: 'direct', user: { email: userEmail } },
    select: { id: true, id_agent: true },
  });
  if (!conversation) return null;

  if (!(await isRetiredAgentFor(userEmail, conversation.id_agent))) return null;
  return { id: conversation.id, idAgent: conversation.id_agent };
}
