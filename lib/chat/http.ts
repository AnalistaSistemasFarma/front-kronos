/**
 * Ayudas comunes de los endpoints del chat.
 *
 * El objetivo es que la comprobación de seguridad de cada ruta quepa en tres
 * líneas y se lea igual en todas: cuando el preámbulo de seguridad es largo y
 * distinto en cada archivo, es cuestión de tiempo que alguien lo omita. Hoy 57
 * de las 140 rutas de la app no validan sesión; este módulo existe para que el
 * chat no engorde esa lista.
 */
import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../app/api/auth/[...nextauth]/route';
import { prisma } from '../prisma';
import { assertConversationOwnership, assertRetiredConversationRead } from './access';
import { assertGroupAccess, type AgenteMencionable, type ParticipantRole } from './groups';
import { assertPeopleAccess } from './people';
import { assertProjectConversationAccess, type WriteAccess } from './projects';
import type { ProjectRole } from './projects-rules';
import { getRequestBodySizeError } from './attachments';

/** El chat nunca se cachea: es una bandeja en vivo. */
export const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' } as const;

export function jsonNoStore(data: unknown, init?: { status?: number }) {
  return NextResponse.json(data, { status: init?.status ?? 200, headers: NO_STORE });
}

export function unauthorized() {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
}

export function forbidden(message = 'No tiene permiso sobre este recurso.') {
  return NextResponse.json({ error: message }, { status: 403, headers: NO_STORE });
}

export function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
}

/** 413: el cuerpo excede el tope (ver MAX_CHAT_REQUEST_BODY_BYTES). */
export function payloadTooLarge(message: string) {
  return NextResponse.json({ error: message }, { status: 413, headers: NO_STORE });
}

/**
 * Corta con 413 una petición cuyo `Content-Length` excede el tope del chat,
 * ANTES de leer el cuerpo. Sin esto, Next.js trunca el cuerpo pasado el límite
 * del middleware y la ruta respondía «El cuerpo debe ser un objeto JSON o un
 * formulario multipart/form-data.», que no dice que el problema es el tamaño.
 */
export function rejectOversizedBody(request: Request, maxBytes?: number) {
  const error = getRequestBodySizeError(request.headers.get('content-length'), maxBytes);
  return error ? payloadTooLarge(error) : null;
}

export function serverError(context: string, error: unknown) {
  console.error(`[chat] ${context}:`, error);
  return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
}

/** Usuario de la sesión, resuelto SIEMPRE desde el servidor. */
export interface ChatSessionUser {
  id: string;
  email: string;
}

/**
 * Valida la sesión de NextAuth y resuelve el usuario.
 *
 * El identificador del usuario sale del correo de la SESIÓN, jamás de un
 * parámetro del cliente: así no hay nada que suplantar. Devuelve null cuando no
 * hay sesión válida o el correo no corresponde a un usuario activo.
 */
export async function resolveSessionUser(): Promise<ChatSessionUser | null> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return null;

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, isActive: true },
  });
  if (!user || !user.isActive) return null;

  return { id: user.id, email: user.email };
}

/**
 * Resuelve sesión + ACCESO a la conversación de una sola vez, sirva para un
 * hilo directo o para un grupo.
 *
 * Es el guardia anti-IDOR de todos los endpoints con `[id]`. El id que llega
 * del cliente solo sirve si:
 *
 *   - hilo DIRECTO: la conversación es del usuario de la sesión Y el usuario
 *     todavía tiene permiso sobre el agente de ese hilo
 *     (assertConversationOwnership, lib/chat/access.ts);
 *   - GRUPO: el usuario es participante Y sigue teniendo el módulo habilitado
 *     en la empresa del grupo (assertGroupAccess, lib/chat/groups.ts);
 *   - PERSONAS: el usuario es uno de los dos participantes Y la regla de
 *     acceso entre los dos se sigue cumpliendo (assertPeopleAccess,
 *     lib/chat/people.ts).
 *   - PROYECTO: el usuario es miembro del proyecto Y conserva el permiso del
 *     agente en la empresa del proyecto Y el agente tiene proyectos
 *     habilitados (assertProjectConversationAccess, lib/chat/projects.ts).
 *
 * Se lee primero la clase del hilo (`kind`) y se prueba SOLO la puerta que le
 * corresponde; además cada puerta está anclada a su `kind`, así que ninguna
 * acepta una conversación de otra clase. El resultado dice cuál fue (`kind`)
 * para que la ruta pueda ramificar sin volver a consultar.
 *
 * Devuelve un `NextResponse` ya listo cuando algo falla, para que la ruta solo
 * tenga que hacer `if ('response' in guard) return guard.response;`.
 *
 * Se responde 404 —y no 403— cuando la conversación no es suya: distinguirlas
 * le confirmaría a quien sondea ids que "esa conversación existe, pero es de
 * otro". Con 404 no aprende nada.
 */
export type ConversationGuard =
  | { response: NextResponse }
  | {
      user: ChatSessionUser;
      conversationId: number;
      kind: 'direct';
      /** El agente del hilo directo. */
      idAgent: number;
      /** The agent is retired: only guardConversationForReading returns this. */
      retired?: true;
    }
  | {
      user: ChatSessionUser;
      conversationId: number;
      kind: 'group';
      /** Papel del usuario dentro del grupo ('owner' puede administrar). */
      groupRole: ParticipantRole;
      /** Agentes que están en el grupo (para resolver menciones). */
      groupAgents: AgenteMencionable[];
    }
  | {
      user: ChatSessionUser;
      conversationId: number;
      /** Hilo privado entre DOS personas (lib/chat/people-rules.ts). */
      kind: 'people';
      /** La otra persona del hilo. */
      otherUserId: string;
      /** Mi fila en chat_participant. */
      myParticipantId: number;
    }
  | {
      user: ChatSessionUser;
      conversationId: number;
      /** Conversación de un PROYECTO (hilo de agente, lib/chat/projects.ts). */
      kind: 'project';
      /** El agente de ESTA conversación (un proyecto puede tener varios). */
      idAgent: number;
      idProject: number;
      projectRole: ProjectRole;
      /** ¿Puede escribir? Leer basta con ser miembro (lib/chat/projects.ts). */
      projectWritable: WriteAccess;
    };

export async function guardConversation(rawId: string): Promise<ConversationGuard> {
  const user = await resolveSessionUser();
  if (!user) return { response: unauthorized() };

  const conversationId = Number.parseInt(rawId, 10);
  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    return { response: badRequest('Id de conversación inválido.') };
  }
  return guardConversationForUser(user, conversationId);
}

/** What the owner reads when something tries to write in a thread of a retired agent. */
export const RETIRED_AGENT_MESSAGE = 'Este asistente se retiró. Puede leer la conversación, pero no escribir en ella.';

/**
 * The gate for routes that ONLY READ a thread. It also opens a direct thread whose agent was
 * retired. Never use it in a route that writes, notifies an agent or starts a call.
 */
export async function guardConversationForReading(rawId: string): Promise<ConversationGuard> {
  const user = await resolveSessionUser();
  if (!user) return { response: unauthorized() };

  const conversationId = Number.parseInt(rawId, 10);
  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    return { response: badRequest('Id de conversación inválido.') };
  }
  return guardConversationForUser(user, conversationId, { reading: true });
}

/**
 * The same gate for a user resolved by the caller (2026-12-03, «Grabar reunión»): the transcription
 * worker has no session, and SynerLink publishes the transcript in the thread AS the person who
 * recorded it, after checking that person still has access right now.
 */
export async function guardConversationForUser(
  user: ChatSessionUser,
  conversationId: number,
  options: { reading?: boolean } = {}
): Promise<ConversationGuard> {

  // La clase del hilo se lee UNA sola vez y decide qué puerta se prueba.
  // Antes se probaba primero la del hilo directo y, si fallaba, la del grupo:
  // dos consultas en cada vuelta del sondeo de un grupo, y una tercera clase
  // de conversación habría caído por descarte en la puerta equivocada. Cada
  // puerta sigue anclada a su `kind`, así que esto no la reemplaza: la
  // complementa.
  const fila = await prisma.chatConversation.findUnique({
    where: { id: conversationId },
    select: { kind: true },
  });

  if (fila?.kind === 'direct') {
    const owned = await assertConversationOwnership(user.email, conversationId);
    if (owned) {
      return { user, conversationId: owned.id, kind: 'direct', idAgent: owned.idAgent };
    }
    const retired = await assertRetiredConversationRead(user.email, conversationId);
    if (retired) {
      if (options.reading) return { user, conversationId: retired.id, kind: 'direct', idAgent: retired.idAgent, retired: true };
      return { response: forbidden(RETIRED_AGENT_MESSAGE) };
    }
  } else if (fila?.kind === 'group') {
    const grupo = await assertGroupAccess(user.email, user.id, conversationId);
    if (grupo) {
      return {
        user,
        conversationId: grupo.id,
        kind: 'group',
        groupRole: grupo.role,
        groupAgents: grupo.agentes,
      };
    }
  } else if (fila?.kind === 'project') {
    const proyecto = await assertProjectConversationAccess(user, conversationId);
    if (proyecto) {
      return {
        user,
        conversationId: proyecto.conversationId,
        kind: 'project',
        idAgent: proyecto.idAgent,
        idProject: proyecto.idProject,
        projectRole: proyecto.role,
        projectWritable: proyecto.writable,
      };
    }
  } else if (fila?.kind === 'people') {
    const hilo = await assertPeopleAccess(user.id, conversationId);
    if (hilo) {
      return {
        user,
        conversationId: hilo.id,
        kind: 'people',
        otherUserId: hilo.otherUserId,
        myParticipantId: hilo.myParticipantId,
      };
    }
  }

  // No existe, es de otra clase que no conocemos, o no es suya: la misma
  // respuesta para las tres (ver la nota de arriba sobre el 404).
  return { response: notFoundConversation() };
}

function notFoundConversation() {
  return NextResponse.json(
    { error: 'Conversación no encontrada.' },
    { status: 404, headers: NO_STORE }
  );
}

/** Lee el cuerpo JSON de una petición sin reventar si viene vacío o corrupto. */
export async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await request.json();
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Lee el cuerpo de una petición de CREACIÓN DE MENSAJE, que admite dos
 * codificaciones a la vez:
 *
 *   - `application/json`      -> el camino de siempre, solo texto.
 *   - `multipart/form-data`   -> texto MÁS archivos (campo `files`).
 *
 * Devuelve las dos cosas en la misma forma para que la ruta no tenga que
 * ramificar: `fields` se lee igual venga de donde venga (los campos del
 * formulario llegan como texto, que es justo lo que ya esperan
 * `normalizeMessageBody` y `Number(...)`), y `form` solo trae valor cuando hubo
 * multipart, para sacar los adjuntos.
 *
 * Los nombres de los campos NO cambian entre una codificación y otra: el
 * formulario usa `body`, `idConversation`, `state` y `label`, exactamente como
 * el JSON. Un cliente que hoy manda JSON sigue funcionando sin tocar nada.
 */
export interface ChatMessageRequestBody {
  fields: Record<string, unknown>;
  form: FormData | null;
}

export async function readMessageRequest(
  request: Request
): Promise<ChatMessageRequestBody | null> {
  const contentType = (request.headers.get('content-type') ?? '').toLowerCase();

  if (contentType.includes('multipart/form-data')) {
    try {
      const form = await request.formData();
      const fields: Record<string, unknown> = {};
      for (const [key, value] of form.entries()) {
        // Los archivos se sacan aparte (collectChatAttachments); aquí solo
        // interesan los campos de texto.
        if (typeof value === 'string') fields[key] = value;
      }
      return { fields, form };
    } catch {
      return null;
    }
  }

  const parsed = await readJsonBody(request);
  if (!parsed) return null;
  return { fields: parsed, form: null };
}
