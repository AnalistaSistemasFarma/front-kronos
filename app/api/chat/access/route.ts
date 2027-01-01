import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { getChatAccess } from '../../../../lib/chat/access';
import { checkAdminPrivileges } from '../../../../lib/access-control';
import { prisma } from '../../../../lib/prisma';
import { getAgentControlsAccess } from '../../../../lib/agent-controls/access';
import { canStartPeopleChats } from '../../../../lib/chat/people';
import { agentAppOrigin } from '../../../../lib/agent-app/origin';
import { readPersonalAgentIds } from '../../../../lib/chat/personal-agents';

/**
 * Qué agentes puede ver el usuario de la sesión y en qué empresas.
 * Mismo patrón que /api/organigrama/access.
 *
 * Seguridad: valida sesión con getServerSession(authOptions) y resuelve TODO
 * a partir del correo de la sesión — el cliente no manda ningún identificador
 * de usuario, así que no hay nada que suplantar.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const access = await getChatAccess(session.user.email);
    // `canBroadcast` y `canCreateGroups` son solo para que la interfaz sepa si
    // pintar el botón del mensaje masivo y el de crear grupo. Las rejas de
    // verdad viven en POST /api/chat/broadcast y POST /api/chat/groups: una
    // interfaz que esconde un botón no protege nada.
    //
    // El mensaje masivo sigue siendo de administradores (checkAdminPrivileges).
    // Crear grupos, desde el 2026-10-06 (decisión de Nicolás), es de cualquiera
    // con el chat que tenga al menos un agente asignado: un grupo necesita un
    // asistente y solo puede llevar los propios.
    const canCreateGroups = access.canUseChat && access.agents.length > 0;
    // Piloto "Personas" (D2): solo pinta la sección con su buscador. La reja
    // de verdad está en /api/chat/people/*.
    // Las dos preguntas son independientes: van en paralelo (antes en serie).
    const email = session.user.email;
    const [canBroadcast, canMessagePeople, canViewAgentControls, personalAgents] = access.canUseChat
      ? await Promise.all([
          checkAdminPrivileges(email),
          prisma.user
            .findUnique({ where: { email }, select: { id: true } })
            .then((yo) => (yo ? canStartPeopleChats(yo.id) : false)),
          // Only paints the entry of the page; its API checks again. A failure hides the entry and never breaks the list.
          getAgentControlsAccess(email).then((a) => a !== null, () => false),
          // Shortcut of the phone bar; it grants nothing.
          readPersonalAgentIds(email, access.agents.map((a) => a.idAgent)),
        ])
      : [false, false, false, new Set<number>()];
    const agents = access.agents.map((a) => ({ ...a, personal: personalAgents.has(a.idAgent) }));
    // Only the retired agents with something to read; the list shows them at the end.
    const retired = access.canUseChat ? access.retiredAgents ?? [] : [];
    const threads = retired.length > 0
      ? await prisma.chatConversation.findMany({
          where: { kind: 'direct', archived: false, user: { email }, id_agent: { in: retired.map((a) => a.idAgent) } },
          select: { id_agent: true },
          distinct: ['id_agent'],
        })
      : [];
    const readable = new Set(threads.map((t) => t.id_agent));
    const retiredAgents = retired.filter((a) => readable.has(a.idAgent)).map((a) => ({ ...a, busy: false, retired: true }));
    return NextResponse.json({ ...access, agents, retiredAgents, canBroadcast, canCreateGroups, canMessagePeople, canViewAgentControls, androidAgentApps: agentAppOrigin() !== null }, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    console.error('Error fetching chat access:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
