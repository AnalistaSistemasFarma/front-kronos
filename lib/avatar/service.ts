import 'server-only';
import type { Prisma } from '../../app/generated/prisma';
import { checkAdminPrivileges } from '../access-control';
import { getChatAccess, type ChatAgentAccess } from '../chat/access';
import { prisma } from '../prisma';
import {
  agentAvatarNotionUrl,
  isNotionAvatarUrl,
  parseAvatarConfig,
  serializeAvatarConfig,
  userAvatarUrl,
} from './compose';
import {
  AvatarStoreUnavailableError,
  deleteAvatarConfig,
  readAvatarConfig,
  readAvatarConfigs,
  upsertAvatarConfig,
  type AvatarConfigRow,
} from './store';
import { readAgentOwnerIds } from './responsables';
import { parseAgentAvatarConfig, serializeAgentAvatarConfig, type AgentAvatarConfig } from './agente';
import type { AvatarConfig } from './types';

/**
 * Reglas del avatar estilo Notion: quién edita qué y cómo se refleja en la
 * imagen que ya usa toda la aplicación.
 *
 * TRUCO PARA NO TOCAR EL RESTO DE LA APP: al guardar, `user.image` (o
 * `agent.avatar_url`) pasa a apuntar a /api/avatar/…?v=<fecha>. Esa columna ya
 * la pintan el encabezado, el chat, los grupos y las menciones, así que el
 * avatar nuevo aparece en todas partes sin cambiar esas pantallas. La imagen
 * anterior se guarda en la fila del avatar para que "Quitar avatar" la
 * devuelva tal cual.
 */

/* ─────────────────────────────── Personas ─────────────────────────────── */

export interface UserAvatarState {
  config: AvatarConfig | null;
  image: string | null;
}

export async function getUserAvatar(userId: string): Promise<UserAvatarState> {
  const [fila, user] = await Promise.all([
    readAvatarConfig('user', userId),
    prisma.user.findUnique({ where: { id: userId }, select: { image: true } }),
  ]);
  return { config: fila ? parseAvatarConfig(fila.configJson, 'user') : null, image: user?.image ?? null };
}

export async function saveUserAvatar(userId: string, email: string, config: AvatarConfig): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { image: true } });
  if (!user) throw new Error('Usuario no encontrado.');
  const ahora = new Date();
  const anterior = isNotionAvatarUrl(user.image) ? null : user.image ?? null;
  // Primero la configuración: si la tabla no existe, falla aquí y la foto
  // de la persona queda intacta.
  await upsertAvatarConfig('user', userId, serializeAvatarConfig(config), anterior, email, ahora);
  const image = userAvatarUrl(userId, ahora.getTime());
  await prisma.user.update({ where: { id: userId }, data: { image } });
  await prisma.userAuditLog.create({
    data: {
      user_id: userId,
      action: 'PROFILE_UPDATE',
      performed_by: email,
      details: `Updated: avatar estilo Notion (${user.image ?? 'sin imagen'} -> ${image})`,
    },
  });
  return image;
}

/** Quita el avatar y devuelve la foto que tenía antes (o null). */
export async function removeUserAvatar(userId: string, email: string): Promise<string | null> {
  const [fila, user] = await Promise.all([
    readAvatarConfig('user', userId),
    prisma.user.findUnique({ where: { id: userId }, select: { image: true } }),
  ]);
  if (!user) throw new Error('Usuario no encontrado.');
  let image = user.image ?? null;
  // Solo se restaura si la imagen actual SIGUE siendo el avatar: si la persona
  // ya puso otra foto por URL, esa manda y no se pisa.
  if (isNotionAvatarUrl(user.image)) {
    image = fila?.previousImage ?? null;
    await prisma.user.update({ where: { id: userId }, data: { image } });
  }
  await deleteAvatarConfig('user', userId);
  await prisma.userAuditLog.create({
    data: {
      user_id: userId,
      action: 'PROFILE_UPDATE',
      performed_by: email,
      details: `Updated: avatar estilo Notion retirado (${user.image ?? 'sin imagen'} -> ${image ?? 'sin imagen'})`,
    },
  });
  return image;
}

/* ──────────────────────────────── Agentes ──────────────────────────────── */

export type MotivoGestion = 'responsable' | 'administrador' | 'assigned';

/**
 * Why a person may manage an assistant's face (drawn avatar AND uploaded
 * photo, the same rule for both since 2026-12-07, Nicolás msg 48169/48171):
 *   - owner in the agent profile (agent_profile.owner_email) -> 'responsable';
 *   - assigned only to them (readAgentsAssignedOnlyTo) -> 'assigned';
 *   - administrator -> 'administrador';
 *   - anyone else -> null (denied, even if they can chat with it).
 * Decision on 'assigned': it is treated as a manager for the photo too, because
 * the drawn-avatar rule already does (2026-12-04) and a photo is just another
 * face; a SHARED assistant is never 'assigned', so it stays with its owner or
 * an administrator. Pure function so the matrix is unit-tested.
 */
export function resolveManageReason(flags: { isOwner: boolean; isAssigned: boolean; isAdmin: boolean }): MotivoGestion | null {
  if (flags.isOwner) return 'responsable';
  if (flags.isAssigned) return 'assigned';
  if (flags.isAdmin) return 'administrador';
  return null;
}

/**
 * Anyone with permission on MORE than this many assistants is cross-cutting
 * (Technology, administration): they do not count when deciding whether an
 * assistant belongs to a single person. Same criterion as the departments per
 * operator of the memory map (lib/agent-audit/memories-db.ts).
 */
export const MAX_AGENTS_PER_PERSONAL_OPERATOR = 5;

/**
 * Assistants ASSIGNED to this person and nobody else (2026-12-04): among their
 * operators (permission on the agent's subprocess), leaving out the
 * cross-cutting ones, this person is the only one. Request from Nicolás:
 * every user can configure the avatar of their assigned agent. A shared
 * assistant (several people use it) stays with its owner or an administrator:
 * everyone sees its face, so not any of them can change it.
 */
export async function readAgentsAssignedOnlyTo(email: string, agentIds: number[]): Promise<Set<number>> {
  const assigned = new Set<number>();
  const mail = email.trim().toLowerCase();
  if (!mail || agentIds.length === 0) return assigned;

  const agents = await prisma.agent.findMany({
    where: { is_active: true, id_subprocess: { not: null } },
    select: { id_agent: true, id_subprocess: true },
  });
  const agentBySubprocess = new Map(agents.map((a) => [a.id_subprocess as number, a.id_agent]));
  const grants = await prisma.subprocessUserCompany.findMany({
    where: { id_subprocess: { in: [...agentBySubprocess.keys()] } },
    select: { id_subprocess: true, companyUser: { select: { user: { select: { email: true } } } } },
  });

  // agent -> emails of its operators; email -> agents it operates.
  const operatorsByAgent = new Map<number, Set<string>>();
  const agentsByOperator = new Map<string, Set<number>>();
  for (const grant of grants) {
    const agentId = agentBySubprocess.get(grant.id_subprocess);
    const operator = grant.companyUser.user.email?.trim().toLowerCase();
    if (agentId === undefined || !operator) continue;
    if (!operatorsByAgent.has(agentId)) operatorsByAgent.set(agentId, new Set());
    operatorsByAgent.get(agentId)!.add(operator);
    if (!agentsByOperator.has(operator)) agentsByOperator.set(operator, new Set());
    agentsByOperator.get(operator)!.add(agentId);
  }
  const isCrossCutting = (operator: string) => (agentsByOperator.get(operator)?.size ?? 0) > MAX_AGENTS_PER_PERSONAL_OPERATOR;
  if (isCrossCutting(mail)) return assigned;

  for (const id of agentIds) {
    const personal = [...(operatorsByAgent.get(id) ?? [])].filter((operator) => !isCrossCutting(operator));
    if (personal.length === 1 && personal[0] === mail) assigned.add(id);
  }
  return assigned;
}

export interface ManagedAgent {
  idAgent: number;
  code: string;
  displayName: string;
  avatarUrl: string | null;
  avatarVersion: number | null;
  motivo: MotivoGestion;
  /** Lorelei (v3), con cabeza de persona o cabeza-figura; los v4 heredados llegan ya convertidos. */
  config: AgentAvatarConfig | null;
}

/**
 * Agents whose avatar AND photo this person can change (resolveManageReason):
 *   - they must SEE the agent in the chat (getChatAccess), and also
 *   - be its OWNER in the agent profile (agent_profile.owner_email; when the
 *     table does not exist in the database, nobody is owner), or
 *   - have it ASSIGNED and be the only one who operates it (readAgentsAssignedOnlyTo, 2026-12-04), or
 *   - be an administrator.
 * The photo upload/removal (/api/chat/agents/<code>/avatar) uses this same gate.
 * Being allowed to CHAT with an agent is not enough: the whole company sees its
 * face, so not everyone who talks to it can change it.
 */
export async function listManagedAgents(email: string): Promise<ManagedAgent[]> {
  const access = await getChatAccess(email);
  if (!access.canUseChat || access.agents.length === 0) return [];

  const esAdmin = await checkAdminPrivileges(email);
  // Without dbo.agent_profile the owner set is empty.
  const agentIds = access.agents.map((a) => a.idAgent);
  const [propios, assigned] = await Promise.all([readAgentOwnerIds(email, agentIds), readAgentsAssignedOnlyTo(email, agentIds)]);

  const gestionables: Array<ChatAgentAccess & { motivo: MotivoGestion }> = [];
  for (const a of access.agents) {
    const motivo = resolveManageReason({ isOwner: propios.has(a.idAgent), isAssigned: assigned.has(a.idAgent), isAdmin: esAdmin });
    if (motivo) gestionables.push({ ...a, motivo });
  }
  // Their own first (owner or assignee); then the rest in chat order.
  const rank = (reason: MotivoGestion) => (reason === 'administrador' ? 1 : 0);
  gestionables.sort((x, y) => rank(x.motivo) - rank(y.motivo));

  let filas = new Map<string, AvatarConfigRow>();
  try {
    filas = await readAvatarConfigs('agent', gestionables.map((a) => String(a.idAgent)));
  } catch (error) {
    // Sin la tabla, la lista igual sirve (el Perfil avisa que falta habilitarla).
    if (!(error instanceof AvatarStoreUnavailableError)) throw error;
  }
  return gestionables.map((a) => {
    const fila = filas.get(String(a.idAgent));
    return {
      idAgent: a.idAgent,
      code: a.code,
      displayName: a.displayName,
      avatarUrl: a.avatarUrl,
      avatarVersion: a.avatarVersion,
      motivo: a.motivo,
      config: fila ? parseAgentAvatarConfig(fila.configJson) : null,
    };
  });
}

/** El agente, si la persona lo puede gestionar; null si no. */
export async function findManagedAgent(email: string, code: string): Promise<ManagedAgent | null> {
  const lista = await listManagedAgents(email);
  return lista.find((a) => a.code === code) ?? null;
}

/** The agent table, from the global client or from the caller's transaction. */
type AgentDb = Pick<Prisma.TransactionClient, 'agent'>;

export async function saveAgentAvatar(agent: ManagedAgent, email: string, config: AgentAvatarConfig, tx?: Prisma.TransactionClient): Promise<string> {
  const db: AgentDb = tx ?? prisma;
  const fila = await db.agent.findUnique({ where: { id_agent: agent.idAgent }, select: { avatar_url: true } });
  const ahora = new Date();
  const anterior = isNotionAvatarUrl(fila?.avatar_url) ? null : fila?.avatar_url ?? null;
  // Regla: la semilla del avatar de un asistente es SU NOMBRE (se fuerza aquí, no se confía en el cliente).
  const final: AgentAvatarConfig = { ...config, seed: agent.displayName.slice(0, 64) };
  await upsertAvatarConfig('agent', String(agent.idAgent), serializeAgentAvatarConfig(final), anterior, email, ahora, tx);
  const url = agentAvatarNotionUrl(agent.code, ahora.getTime());
  await db.agent.update({ where: { id_agent: agent.idAgent }, data: { avatar_url: url } });
  console.info(`[avatar] ${email} cambió el avatar del agente ${agent.code} -> ${url}`);
  return url;
}

export async function removeAgentAvatar(agent: ManagedAgent, email: string): Promise<string | null> {
  const [fila, actual] = await Promise.all([
    readAvatarConfig('agent', String(agent.idAgent)),
    prisma.agent.findUnique({ where: { id_agent: agent.idAgent }, select: { avatar_url: true } }),
  ]);
  let url = actual?.avatar_url ?? null;
  if (isNotionAvatarUrl(url)) {
    url = fila?.previousImage ?? null;
    await prisma.agent.update({ where: { id_agent: agent.idAgent }, data: { avatar_url: url } });
  }
  await deleteAvatarConfig('agent', String(agent.idAgent));
  console.info(`[avatar] ${email} retiró el avatar estilo Notion del agente ${agent.code}`);
  return url;
}

/* ───────────────────────────── Agent photo ───────────────────────────── */

/** Stores the uploaded photo (already validated by the route). Returns its version. */
export async function saveAgentPhoto(agent: ManagedAgent, email: string, bytes: Buffer, mime: string, db: AgentDb = prisma): Promise<number> {
  const when = new Date();
  await db.agent.update({
    where: { id_agent: agent.idAgent },
    data: { avatar_blob: bytes, avatar_mime: mime, avatar_updated_at: when },
  });
  console.info(`[avatar] ${email} (${agent.motivo}) subió la foto del agente ${agent.code} (${bytes.byteLength} B, ${mime})`);
  return when.getTime();
}

/**
 * Removes the uploaded photo so the assistant goes back to its drawn avatar.
 * When it has a saved drawn avatar but `avatar_url` still points to an old
 * static photo (e.g. /agents/nova.jpg), it is re-pointed to the drawn one;
 * that static URL already sits in avatar_config.previous_image, so «Quitar
 * avatar» can still bring it back. Without a drawn avatar only the photo goes.
 * Returns the resulting avatar_url.
 */
export async function removeAgentPhoto(agent: ManagedAgent, email: string, db: AgentDb = prisma): Promise<string | null> {
  const [row, current] = await Promise.all([
    readAvatarConfig('agent', String(agent.idAgent)).catch((error) => {
      if (error instanceof AvatarStoreUnavailableError) return null;
      throw error;
    }),
    db.agent.findUnique({ where: { id_agent: agent.idAgent }, select: { avatar_url: true } }),
  ]);
  let url = current?.avatar_url ?? null;
  if (row && !isNotionAvatarUrl(url)) url = agentAvatarNotionUrl(agent.code, Date.now());
  await db.agent.update({
    where: { id_agent: agent.idAgent },
    data: { avatar_blob: null, avatar_mime: null, avatar_updated_at: null, avatar_url: url },
  });
  console.info(`[avatar] ${email} (${agent.motivo}) quitó la foto del agente ${agent.code} -> ${url ?? 'sin imagen'}`);
  return url;
}
