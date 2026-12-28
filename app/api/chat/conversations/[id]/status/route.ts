import { prisma } from '../../../../../../lib/prisma';
import { parseAgentTasks } from '../../../../../../lib/chat/status-tasks';
import { agentMetricsForViewer } from '../../../../../../lib/chat/agent-metrics-store';
import { guardConversationForReading, jsonNoStore, serverError } from '../../../../../../lib/chat/http';

/**
 * Estado en vivo del agente en una conversación — lo que alimenta el indicador
 * de "qué está haciendo" ("Pensando…", "Consultando SAP…").
 *
 *   GET /api/chat/conversations/12/status
 *
 * Devuelve `{ status: null }` cuando el agente nunca ha publicado un estado en
 * ese hilo; la interfaz lo trata como 'idle'.
 *
 * En un GRUPO no hay "el" estado: hay uno por agente. `status` viene en null y
 * el desglose va en `statuses`, uno por agente que haya publicado algo. Se
 * devuelven las dos formas para que el cliente del hilo directo no cambie.
 *
 * `metrics` (opcional) trae la última foto del mod synerlink-metrics: contexto,
 * tokens, modelo y sub-agentes. Solo en el hilo directo y solo si el usuario
 * las puede ver (lib/chat/agent-metrics-store.ts → canViewAgentMetrics); si no,
 * el campo no viene.
 *
 * Este endpoint es solo de LECTURA. Quien escribe el estado es el agente, por
 * su propia API (POST /api/chat/agent/status) autenticada con su llave: el
 * usuario no puede fabricar el estado de un bot.
 *
 * Seguridad: guardConversation() valida sesión + propiedad + permiso vigente.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const guard = await guardConversationForReading(id);
    if ('response' in guard) return guard.response;

    const [filas, metrics] = await Promise.all([
      prisma.chatAgentStatus.findMany({
        where: { id_conversation: guard.conversationId },
        include: { agent: { select: { display_name: true, avatar_url: true } } },
      }),
      agentMetricsForViewer(guard.user.email, guard),
    ]);

    const statuses = filas.map((f) => ({
      idAgent: f.id_agent,
      agentName: f.agent.display_name,
      agentAvatarUrl: f.agent.avatar_url,
      state: f.state,
      label: f.label,
      tasks: parseAgentTasks(f.tasks),
      updatedAt: f.updated_at.toISOString(),
    }));

    // En el hilo directo, "el" estado es el del agente del hilo.
    // En un PROYECTO también hay un solo agente.
    const delHilo =
      guard.kind === 'direct' || guard.kind === 'project'
        ? statuses.find((s) => s.idAgent === guard.idAgent) ?? null
        : null;

    return jsonNoStore({
      status: delHilo
        ? {
            state: delHilo.state,
            label: delHilo.label,
            tasks: delHilo.tasks,
            updatedAt: delHilo.updatedAt,
          }
        : null,
      statuses,
      // Métricas del mod (solo hilo directo y solo para quien las puede ver).
      ...(metrics !== undefined ? { metrics } : {}),
    });
  } catch (error) {
    return serverError('GET /api/chat/conversations/[id]/status', error);
  }
}
