import { prisma } from '../prisma';
import { messageInclude } from './conversations';
import { calcularEntregas } from './groups';
import { mencionablesDelHilo } from './projects';
import { entregasConPersonas, type PersonaMencionable } from '../proyectos/menciones-personas';
import { notifyProjectMention, personasDelProyecto } from './notifyProjectMention';
import { notifyPeopleMessage } from './notifyPeople';
import type { ConversationGuard } from './http';
import type { UploadedChatAttachment } from './attachmentStorage';
import type { Prisma } from '../../app/generated/prisma';

/** Una puerta de conversación YA superada (sin la rama de error). */
export type ConversationGuardOk = Exclude<ConversationGuard, { response: unknown }>;

/**
 * PUBLICA un mensaje de una PERSONA en una conversación cuya puerta ya pasó.
 *
 * Es el cuerpo de `POST /api/chat/conversations/<id>/messages`, sacado aparte
 * (2026-10-24) para que «Compartir → Reenviar por el chat» del visor de
 * adjuntos publique EXACTAMENTE igual que un envío normal: mismo autor (la
 * sesión), mismas entregas a los agentes mencionados en un grupo, mismo push
 * entre personas y la misma transacción mensaje + adjuntos + bandeja.
 *
 * Quien llama ya validó: la puerta (guardConversation), la escritura en un
 * proyecto, el texto y la cita. Los adjuntos llegan YA subidos a OneDrive.
 */
export async function publicarMensajeDePersona(
  guard: ConversationGuardOk,
  datos: {
    body: string;
    uploaded: UploadedChatAttachment[];
    idReplyTo?: number | null;
    clientIp: string | null;
    userAgent: string | null;
    /** Phone or computer of the sender (lib/chat/client-device.ts); delivered to the agents. */
    clientDevice?: string | null;
    now: Date;
    /** Voice note for the self-hosted worker (2026-12-04): created in the SAME write as the message. */
    voiceJob?: Prisma.ChatVoiceTranscriptionCreateWithoutMessageInput | null;
  }
) {
  const { body, uploaded, now } = datos;
  const idReplyTo = datos.idReplyTo ?? null;

  // A quién hay que despertar. Una PERSONA nunca choca con el tope de
  // turnos: ese tope existe para las cadenas entre agentes.
  const entregas =
    guard.kind === 'group'
      ? calcularEntregas({
          body,
          agentesDelGrupo: guard.groupAgents,
          idAgentAutor: null,
          turnosPrevios: 0,
        })
      : { idAgents: [], cadenaCortada: false };

  // PROJECT (2026-10-29, multi-agent): a person can mention with @ another agent
  // of the project, even without having it assigned. That agent gets the message
  // through ITS bridge (delivery row, as in a group). If only others were
  // mentioned, the thread's own agent does not answer: the message is born
  // delivered for it (it will see it in the history of its next turn).
  //
  // @PERSONA (2026-11-26, lib/proyectos/menciones-personas.ts): también puede
  // mencionar a otro MIEMBRO del proyecto (@usuario del correo). Si menciona
  // solo personas, ningún agente lo atiende y las mencionadas reciben aviso.
  let principalAtiende = true;
  let personasAvisar: PersonaMencionable[] = [];
  if (guard.kind === 'project' && body.includes('@')) {
    const [{ principal, mencionables }, personas] = await Promise.all([
      mencionablesDelHilo(guard.user, guard.idProject, guard.projectRole, guard.idAgent),
      personasDelProyecto(guard.idProject),
    ]);
    const r = entregasConPersonas({ body, principal, mencionables, personas, idAutor: guard.user.id });
    entregas.idAgents = r.invitados;
    principalAtiende = r.principalAtiende;
    personasAvisar = r.personas;
  }

  // MEMBER WITHOUT THE AGENT (2026-11-29, formerly «people only»): uses the
  // agent of THIS conversation like any member, and since 2026-12-29 can also
  // mention the other agents of the project (mencionablesDelHilo).

  // MESA DE DISCUSIÓN (2026-11-04): lo que escribe una persona en una mesa NO
  // despierta al moderador fuera de turno; todos lo leen en su siguiente turno.
  // Si mencionó a alguien con @, se respeta la mención (como en cualquier hilo).
  if (guard.kind === 'project' && principalAtiende && entregas.idAgents.length === 0 && !body.includes('@')) {
    const esMesa = await prisma.chatProjectMesa.findUnique({ where: { id_conversation: guard.conversationId }, select: { id_mesa: true } });
    if (esMesa) principalAtiende = false;
  }

  // Transacción: el mensaje y la marca de tiempo de la bandeja entran juntos
  // o no entra ninguno. Si se separan, un fallo intermedio deja la bandeja
  // ordenada por un instante que no corresponde a ningún mensaje.
  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.chatMessage.create({
      data: {
        id_conversation: guard.conversationId,
        role: 'user',
        body,
        created_at: now,
        // El autor sale de la SESIÓN, nunca del payload.
        id_user_author: guard.user.id,
        // Desde dónde se escribió. Solo se guarda en los mensajes de
        // personas: el agente entra por la API con su llave, sin navegador.
        client_ip: datos.clientIp,
        user_agent: datos.userAgent,
        client_device: datos.clientDevice ?? null,
        // Proyecto con menciones solo a otros agentes: el principal no lo recoge.
        ...(guard.kind === 'project' && !principalAtiende ? { delivered_at: now } : {}),
        ...(idReplyTo !== null ? { id_reply_to: idReplyTo } : {}),
        // Mensaje y adjuntos, una sola escritura: o entran los dos o ninguno.
        ...(uploaded.length > 0 ? { attachments: { create: uploaded } } : {}),
        // Transcription job, also in the same write: an agent must never see the note without it
        // (the row is what holds the message back from the inbox until the text is in).
        ...(datos.voiceJob ? { voiceTranscription: { create: datos.voiceJob } } : {}),
        // Mensaje y entregas, también: ver la nota de arriba.
        ...(entregas.idAgents.length > 0
          ? {
              deliveries: {
                create: entregas.idAgents.map((idAgent) => ({ id_agent: idAgent })),
              },
            }
          : {}),
      },
      include: messageInclude,
    });

    await tx.chatConversation.update({
      where: { id: guard.conversationId },
      data: { last_message_at: now },
    });

    return created;
  });

  // Entre personas, push a la otra (decisión D7). Por detrás: no se espera.
  if (guard.kind === 'people') {
    void notifyPeopleMessage({
      idConversation: guard.conversationId,
      idRemitente: guard.user.id,
      idDestino: guard.otherUserId,
      body,
      attachmentCount: uploaded.length,
      idMessage: message.id,
      createdAt: message.created_at,
    });
  }

  // @persona en un proyecto: aviso a las mencionadas. Por detrás: no se espera.
  if (guard.kind === 'project' && personasAvisar.length > 0) {
    const idProject = guard.idProject;
    void (async () => {
      const [proyecto, autor] = await Promise.all([
        prisma.chatProject.findUnique({ where: { id_project: idProject }, select: { name: true } }).catch(() => null),
        prisma.user.findUnique({ where: { id: guard.user.id }, select: { name: true } }).catch(() => null),
      ]);
      await notifyProjectMention({
        idProject,
        idConversation: guard.conversationId,
        projectName: proyecto?.name ?? null,
        authorName: autor?.name?.trim() || guard.user.email,
        emails: personasAvisar.map((p) => p.email),
        body,
      });
    })();
  }

  // En un PROYECTO el mensaje va al agente principal (salvo que solo se haya
  // mencionado a otros) y a los mencionados; todos lo recogen por SU puente
  // de hilos (llave 'projects').
  const notifiedAgents =
    guard.kind === 'project' ? [...(principalAtiende ? [guard.idAgent] : []), ...entregas.idAgents] : entregas.idAgents;
  return { message, notifiedAgents };
}
