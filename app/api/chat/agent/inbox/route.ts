import { NextRequest } from 'next/server';
import { storedDevice } from '../../../../../lib/chat/client-device';
import { prisma } from '../../../../../lib/prisma';
import { authenticateAgent } from '../../../../../lib/chat/agent-auth';
import { serializeAttachment } from '../../../../../lib/chat/conversations';
import {
  INBOX_PAGE_DEFAULT,
  INBOX_PAGE_MAX,
  INBOX_WAIT_DEFAULT_SECONDS,
  INBOX_WAIT_MAX_SECONDS,
  INBOX_WAIT_TICK_MS,
  parsePositiveInt,
} from '../../../../../lib/chat/constants';
import { jsonNoStore, serverError, unauthorized } from '../../../../../lib/chat/http';
import type { ChatAgentIdentity } from '../../../../../lib/chat/agent-auth';
import { cargarConfigProyectos } from '../../../../../lib/proyectos/config-agentes';
import { filtroProyectosDelPuente } from '../../../../../lib/chat/projects';
import { mensajesConEntregaPendiente } from '../../../../../lib/chat/entregas-pendientes';
import { EVENT_TYPE_TURNO, tickMesas, turnoParaAgente } from '../../../../../lib/proyectos/mesas';
import { ANALYSIS_AUTHOR_NAME, analysisTurnForAgent } from '../../../../../lib/meetings/projects/analysis';
import { withInitiatedContext } from '../../../../../lib/chat/agent-initiated';
import { noteAgentPoll } from '../../../../../lib/agent-dispatch/presence';
import { voiceHoldWhere } from '../../../../../lib/chat/voice-transcription-queue';

// El long-poll obliga a que la ruta sea dinámica: nada de esto se cachea.
export const dynamic = 'force-dynamic';

/**
 * BANDEJA DEL AGENTE — lo que este agente todavía no ha recogido.
 *
 * Dos fuentes, en una sola respuesta:
 *
 *   - HILOS DIRECTOS: los mensajes del usuario con `delivered_at` en null en
 *     los hilos de este agente. Es la bandeja original y no cambió en nada.
 *   - GRUPOS: las filas de `chat_message_delivery` de este agente con
 *     `delivered_at` en null. En un grupo **existe una fila solo si el agente
 *     fue MENCIONADO**, así que la bandeja ya viene filtrada por la regla de la
 *     mención: lo que no lo nombra, no le llega. Y como la entrega es por
 *     (mensaje, agente), que un agente recoja el mensaje no se lo esconde a
 *     los otros.
 *
 * Los mensajes de grupo pueden venir de una PERSONA o de OTRO AGENTE (así se
 * pasan el turno). `author` lo dice; `conversation.user` se rellena con el
 * autor cuando es una persona para que un canal viejo siga mostrando el nombre
 * correcto.
 *
 *   GET /api/chat/agent/inbox?wait=25&limit=20&ack=true
 *   Authorization: Bearer <llave del agente>
 *
 * Parámetros:
 *   wait   segundos de long-poll (0..30, por defecto 0 = responde ya). Mientras
 *          espera revisa la base cada INBOX_WAIT_TICK_MS (1 s) y devuelve en cuanto haya algo.
 *   limit  cuántos mensajes por vuelta (1..50).
 *   ack    'true' (por defecto) marca los mensajes entregados en la misma
 *          vuelta. 'false' los deja pendientes y obliga a confirmarlos con
 *          POST /api/chat/agent/ack.
 *
 * Sobre `ack`: con el valor por defecto la entrega es "a lo sumo una vez" — si
 * el bot se cae después de recibirlos, esos mensajes ya quedaron marcados. Con
 * `ack=false` la entrega es "al menos una vez" y el bot decide cuándo
 * confirmar, a cambio de que el long-poll le devuelva lo mismo hasta que lo
 * haga. Se dejó `true` por defecto para que un bot mal escrito no gire en vacío
 * martillando SQL Server.
 *
 * -------------------------------------------------------------------------
 * SEGURIDAD
 * -------------------------------------------------------------------------
 * El agente sale de la LLAVE (lib/chat/agent-auth.ts), nunca del payload ni de
 * la query. El WHERE está anclado a `conversation.id_agent = <agente de la
 * llave>`: un agente no puede ver —ni tocar— la bandeja de otro, no importa lo
 * que pida. La comparación de la llave es en tiempo constante (SHA-256 +
 * timingSafeEqual) y sin cortocircuito.
 */
export async function GET(request: NextRequest) {
  try {
    const agent = await authenticateAgent(request);
    if (!agent) return unauthorized();

    const sp = request.nextUrl.searchParams;
    const limit = parsePositiveInt(sp.get('limit'), INBOX_PAGE_DEFAULT, INBOX_PAGE_MAX);
    const ack = sp.get('ack') !== 'false';

    const rawWait = sp.get('wait');
    const waitSeconds =
      rawWait === null || rawWait.trim() === ''
        ? INBOX_WAIT_DEFAULT_SECONDS
        : Math.min(Math.max(Number.parseInt(rawWait, 10) || 0, 0), INBOX_WAIT_MAX_SECONDS);

    const startedAt = Date.now();
    const deadline = startedAt + waitSeconds * 1000;

    // LLAVE DEL PUENTE DE HILOS (scope 'projects'): otra bandeja, aparte.
    // Devuelve SOLO mensajes de conversaciones de PROYECTO de este agente; la
    // bandeja de siempre (abajo) no cambia y sigue anclada a 'direct' y a las
    // entregas de grupo, así que la sesión viva del bot nunca ve un proyecto.
    if (agent.scope === 'projects') {
      return bandejaDeProyectos({ request, agent, limit, ack, startedAt, deadline });
    }
    // Presence of the live session for the agent task dispatch (lib/agent-dispatch).
    noteAgentPoll(agent.idAgent);

    const conversationSelect = {
      id: true,
      title: true,
      kind: true,
      user: { select: { id: true, name: true, email: true } },
    } as const;

    const autorSelect = {
      userAuthor: { select: { id: true, name: true, email: true } },
      agentAuthor: { select: { id_agent: true, code: true, display_name: true } },
    } as const;

    /** Pendientes de los HILOS DIRECTOS (la bandeja original). */
    const fetchDirectos = () =>
      prisma.chatMessage.findMany({
        where: {
          role: 'user',
          delivered_at: null,
          // ANCLA DE SEGURIDAD: solo hilos DIRECTOS de ESTE agente.
          conversation: { kind: 'direct', id_agent: agent.idAgent },
          // Voice note waiting for its transcript (self-hosted Whisper, 2026-12-04): not yet.
          ...voiceHoldWhere(),
        },
        orderBy: { id: 'asc' },
        take: limit,
        include: { attachments: true, conversation: { select: conversationSelect }, ...autorSelect },
      });

    /**
     * Pendientes de GRUPOS: sus menciones sin recoger. En dos pasos (entregas
     * del agente por índice → mensajes por PK); ver lib/chat/entregas-pendientes.ts
     * (incidente de CPU 2026-11-03).
     */
    const fetchGrupos = () =>
      mensajesConEntregaPendiente(agent.idAgent, limit, (ids, take) =>
        prisma.chatMessage.findMany({
          where: {
            id: { in: ids },
            // Solo GRUPOS (2026-10-29): desde el multiagente de Proyectos también
            // hay entregas en conversaciones de proyecto, y esas son del PUENTE
            // (llave 'projects'), nunca de la sesión viva del bot.
            conversation: { kind: 'group' },
            ...voiceHoldWhere(),
          },
          orderBy: { id: 'asc' },
          take,
          include: { attachments: true, conversation: { select: conversationSelect }, ...autorSelect },
        }),
      );

    type Pendiente = Awaited<ReturnType<typeof fetchDirectos>>[number];

    const fetchPending = async (): Promise<Pendiente[]> => {
      const [directos, grupos] = await Promise.all([fetchDirectos(), fetchGrupos()]);
      // Se mezclan por id (que es monótono) para que el bot los reciba en el
      // orden en que se escribieron, sin importar de qué fuente vengan.
      return [...directos, ...grupos]
        .sort((a, b) => a.id - b.id)
        .slice(0, limit);
    };

    let pending = await fetchPending();

    // Long-poll: revisa cada INBOX_WAIT_TICK_MS hasta la fecha límite. Se aborta de
    // inmediato si el cliente cuelga (request.signal), para no dejar la
    // consulta girando contra la base sin nadie al otro lado.
    while (pending.length === 0 && Date.now() < deadline && !request.signal.aborted) {
      const remaining = deadline - Date.now();
      await new Promise((resolve) => setTimeout(resolve, Math.min(INBOX_WAIT_TICK_MS, remaining)));
      if (request.signal.aborted) break;
      pending = await fetchPending();
    }

    if (ack && pending.length > 0) {
      const ahora = new Date();
      const idsDirectos = pending.filter((m) => m.conversation.kind === 'direct').map((m) => m.id);
      const idsGrupo = pending.filter((m) => m.conversation.kind === 'group').map((m) => m.id);

      await Promise.all([
        idsDirectos.length > 0
          ? prisma.chatMessage.updateMany({
              where: { id: { in: idsDirectos }, delivered_at: null },
              data: { delivered_at: ahora },
            })
          : Promise.resolve(null),
        // En un grupo NO se toca `chat_message.delivered_at`: marcarlo ahí se
        // lo esconderÍa a los demás agentes mencionados. Se marca la fila de
        // ESTE agente y nada más.
        idsGrupo.length > 0
          ? prisma.chatMessageDelivery.updateMany({
              where: { id_message: { in: idsGrupo }, id_agent: agent.idAgent, delivered_at: null },
              data: { delivered_at: ahora },
            })
          : Promise.resolve(null),
      ]);
    }

    // Agent-initiated messages (2026-11-24): the person's reply carries what the agent had written on
    // its own in that direct conversation, because the session serving it may not have written it.
    const delivered = pending.length > 0 ? await withInitiatedContext(pending) : pending;

    return jsonNoStore({
      agent: { idAgent: agent.idAgent, code: agent.code, displayName: agent.displayName },
      acknowledged: ack,
      waitedMs: Date.now() - startedAt,
      messages: delivered.map((m) => ({
        id: m.id,
        idConversation: m.id_conversation,
        role: m.role,
        body: m.body,
        createdAt: m.created_at.toISOString(),
        // Phone or computer of the person who wrote it (2026-12-04, lib/chat/client-device.ts):
        // the agent shapes its answer with it. null for agent/system messages or when unknown.
        device: storedDevice(m.client_device),
        // Quién escribió: en un grupo puede ser una persona o OTRO agente.
        author: m.agentAuthor
          ? {
              kind: 'agent' as const,
              id: m.agentAuthor.id_agent,
              code: m.agentAuthor.code,
              name: m.agentAuthor.display_name,
            }
          : m.userAuthor
            ? {
                kind: 'user' as const,
                id: m.userAuthor.id,
                name: m.userAuthor.name,
                email: m.userAuthor.email,
              }
            : null,
        conversation: {
          id: m.conversation.id,
          title: m.conversation.title,
          kind: m.conversation.kind,
          // En un hilo directo, el dueño. En un grupo, QUIEN ESCRIBIÓ si es una
          // persona; null si el mensaje lo escribió otro agente. Se rellena así
          // para que un canal que solo lee `conversation.user.name` siga
          // mostrando el nombre correcto en vez del creador del grupo.
          user:
            m.conversation.kind === 'group'
              ? m.userAuthor
                ? { id: m.userAuthor.id, name: m.userAuthor.name, email: m.userAuthor.email }
                : null
              : {
                  id: m.conversation.user.id,
                  name: m.conversation.user.name,
                  email: m.conversation.user.email,
                },
        },
        // Misma forma que en el resto del módulo (serializeAttachment): el bot
        // baja el archivo por /api/chat/attachments/<id> con su propia llave,
        // no por un enlace de OneDrive.
        attachments: m.attachments.map(serializeAttachment),
      })),
    });
  } catch (error) {
    return serverError('GET /api/chat/agent/inbox', error);
  }
}

/**
 * Bandeja del PUENTE DE HILOS: mensajes de personas en conversaciones de
 * PROYECTO de este agente, pendientes de recoger. Mismo long-poll y misma
 * semántica de `ack` que la bandeja de siempre.
 *
 * Además del texto, cada mensaje trae el proyecto (id y nombre) para que el
 * puente sepa en qué carpeta y con qué sesión atenderlo; las instrucciones,
 * los archivos y el perfil de conectores los pide aparte, por
 * GET /api/chat/agent/projects/context, que vuelve a verificar la puerta.
 */
async function bandejaDeProyectos(opciones: {
  request: NextRequest;
  agent: ChatAgentIdentity;
  limit: number;
  ack: boolean;
  startedAt: number;
  deadline: number;
}) {
  const { request, agent, limit, ack, startedAt, deadline } = opciones;

  // Interruptor apagado para este agente en TODAS las empresas: ni siquiera se
  // consultan los mensajes. Por empresa lo decide la configuración del módulo
  // (lib/proyectos/config-agentes.ts); en una empresa sin configurar, el .env.
  const config = await cargarConfigProyectos();
  if (!config.habilitadoEnAlguna(agent.code)) {
    return jsonNoStore({ error: 'Proyectos no habilitados para este agente.' }, { status: 404 });
  }
  // Empresas habilitadas, o proyectos de otra empresa donde lo designaron (2026-11-25).
  const bridgeFilter = await filtroProyectosDelPuente(agent.idAgent, agent.code, config);

  // MESAS DE DISCUSIÓN (2026-11-04): motor perezoso. Cualquier puente que
  // pregunte por su bandeja empuja las mesas que tengan ronda o turno vencido
  // (con freno en memoria; nunca lanza). Ver lib/proyectos/mesas.ts.
  void tickMesas();

  const includeProyecto = {
    attachments: true,
    userAuthor: { select: { id: true, name: true, email: true } },
    agentAuthor: { select: { id_agent: true, code: true, display_name: true } },
    conversation: {
      select: { id: true, title: true, kind: true, project: { select: { id_project: true, name: true } } },
    },
  } as const;

  const fetchPropios = () =>
    prisma.chatMessage.findMany({
      where: {
        role: 'user',
        delivered_at: null,
        // ANCLA DE SEGURIDAD: solo conversaciones de ESTE agente en
        // proyectos activos donde sigue DESIGNADO (chat_project_agent).
        conversation: {
          kind: 'project',
          archived: false,
          id_agent: agent.idAgent,
          // …y solo de empresas donde el agente está habilitado para Proyectos (o de otra empresa, ver filtroProyectosDelPuente).
          project: bridgeFilter,
        },
        ...voiceHoldWhere(),
      },
      orderBy: { id: 'asc' },
      take: limit,
      include: includeProyecto,
    });

  /**
   * MENCIONES en hilos de OTRO agente del mismo proyecto (2026-10-29,
   * multiagente). Una fila de chat_message_delivery de ESTE agente existe solo
   * si una persona —o, con frenos, otro asistente (2026-11-12)— lo mencionó, o
   * si es su turno en una mesa; la entrega es por (mensaje, agente), así que
   * recogerla no se la esconde al principal ni a otros mencionados.
   */
  const fetchMenciones = () =>
    // En dos pasos (entregas del agente por índice → mensajes por PK); ver
    // lib/chat/entregas-pendientes.ts (incidente de CPU 2026-11-03).
    mensajesConEntregaPendiente(agent.idAgent, limit, (ids, take) =>
      prisma.chatMessage.findMany({
        where: {
          id: { in: ids },
          // Personas que lo mencionaron, OTRO ASISTENTE que lo mencionó
          // (2026-11-12, con frenos anti-bucle en POST /api/chat/agent/messages),
          // o el AVISO DE TURNO de una mesa de discusión (mensaje de sistema con
          // su fila de entrega).
          // Meeting analysis request (2026-11-24): a SYSTEM message without event_type that has a
          // delivery row for this agent (lib/meetings/projects/analysis.ts). Other system notices never
          // get delivery rows, so they never match.
          OR: [{ role: 'user' }, { role: 'agent' }, { role: 'system', event_type: EVENT_TYPE_TURNO }, { role: 'system', event_type: null }],
          conversation: {
            kind: 'project',
            archived: false,
            project: bridgeFilter,
          },
          ...voiceHoldWhere(),
        },
        orderBy: { id: 'asc' },
        take,
        include: includeProyecto,
      }),
    );

  const fetchPending = async () => {
    const [propios, menciones] = await Promise.all([fetchPropios(), fetchMenciones()]);
    const vistos = new Set<number>();
    return [...propios, ...menciones]
      .sort((a, b) => a.id - b.id)
      .filter((m) => (vistos.has(m.id) ? false : (vistos.add(m.id), true)))
      .slice(0, limit);
  };

  let pending = await fetchPending();
  while (pending.length === 0 && Date.now() < deadline && !request.signal.aborted) {
    const remaining = deadline - Date.now();
    await new Promise((resolve) => setTimeout(resolve, Math.min(INBOX_WAIT_TICK_MS, remaining)));
    if (request.signal.aborted) break;
    pending = await fetchPending();
  }

  if (ack && pending.length > 0) {
    const ahora = new Date();
    const ids = pending.map((m) => m.id);
    await Promise.all([
      prisma.chatMessage.updateMany({
        // Solo los de SUS conversaciones: un mensaje donde lo mencionaron en el
        // hilo de otro agente se marca en SU fila de entrega, nunca en el mensaje.
        where: { id: { in: ids }, delivered_at: null, conversation: { kind: 'project', id_agent: agent.idAgent } },
        data: { delivered_at: ahora },
      }),
      prisma.chatMessageDelivery.updateMany({
        where: { id_message: { in: ids }, id_agent: agent.idAgent, delivered_at: null },
        data: { delivered_at: ahora },
      }),
    ]);
  }

  // Aviso de turno de una mesa: el agente recibe además las instrucciones de
  // la mesa (no quedan guardadas en el hilo; ver mesas-rules.ts) y, como
  // adjuntos del aviso, los archivos que compartieron los agentes de ESA mesa
  // (2026-11-11): el puente los baja a ./adjuntos como cualquier adjunto.
  const turnos = new Map<number, NonNullable<Awaited<ReturnType<typeof turnoParaAgente>>>>();
  for (const m of pending) {
    if (m.event_type !== EVENT_TYPE_TURNO) continue;
    const t = await turnoParaAgente(m, agent.idAgent);
    if (t) turnos.set(m.id, t);
  }

  // Meeting analysis (2026-11-24): the agent receives the notice + instructions + the transcript, read
  // live (never stored in the thread). See lib/meetings/projects/analysis.ts.
  const analyses = new Map<number, string>();
  for (const m of pending) {
    if (m.role !== 'system' || m.event_type !== null) continue;
    try {
      const t = await analysisTurnForAgent(m, agent.idAgent);
      if (t) analyses.set(m.id, t.body);
    } catch (error) {
      console.error('[meetings] analysis turn for the agent', m.id, error);
    }
  }

  return jsonNoStore({
    agent: { idAgent: agent.idAgent, code: agent.code, displayName: agent.displayName },
    scope: 'projects',
    acknowledged: ack,
    waitedMs: Date.now() - startedAt,
    messages: pending.map((m) => ({
      id: m.id,
      idConversation: m.id_conversation,
      role: m.role,
      body: analyses.get(m.id) ?? turnos.get(m.id)?.body ?? m.body,
      createdAt: m.created_at.toISOString(),
      // Phone or computer of the person (2026-12-04): the bridge puts it in the turn header.
      device: storedDevice(m.client_device),
      author: m.userAuthor
        ? { kind: 'user' as const, id: m.userAuthor.id, name: m.userAuthor.name, email: m.userAuthor.email }
        : m.agentAuthor
          ? // Otro ASISTENTE lo mencionó. Sin correo: un asistente NUNCA activa
            // los permisos de una persona (operador, memoria, conectores).
            {
              kind: 'agent' as const,
              id: null,
              name: `${m.agentAuthor.display_name} (asistente)`,
              email: null,
              code: m.agentAuthor.code,
            }
          : m.event_type === EVENT_TYPE_TURNO
          ? // Sin correo: un aviso de turno NUNCA activa permisos de una persona.
            { kind: 'system' as const, id: null, name: 'Mesa de discusión', email: null }
          : analyses.has(m.id)
          ? // No e-mail either: an analysis request never activates a person's permissions.
            { kind: 'system' as const, id: null, name: ANALYSIS_AUTHOR_NAME, email: null }
          : null,
      conversation: {
        id: m.conversation.id,
        title: m.conversation.title,
        kind: m.conversation.kind,
        user: m.userAuthor
          ? { id: m.userAuthor.id, name: m.userAuthor.name, email: m.userAuthor.email }
          : null,
      },
      project: m.conversation.project
        ? { idProject: m.conversation.project.id_project, name: m.conversation.project.name }
        : null,
      attachments: turnos.get(m.id)?.adjuntos ?? m.attachments.map(serializeAttachment),
    })),
  });
}
