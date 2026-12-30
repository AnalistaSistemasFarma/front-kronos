import 'server-only';
import { invalidateChatAccessCache } from '../chat/access';
import { downloadChatAttachment } from '../chat/attachmentStorage';
import { MAX_CHAT_ATTACHMENT_BYTES } from '../chat/attachments';
import { deletedMessageIds } from '../chat/message-edit';
import { prisma } from '../prisma';
import { parseAgentAvatarConfig, type AgentAvatarConfig } from './agente';
import { etiquetaCabezaFigura, PREFIJO_FIGURA } from './cabezas';
import { buildAgentPhoto, PhotoProcessError } from './photo-process';
import { findManagedAgent, removeAgentPhoto, saveAgentAvatar, saveAgentPhoto, type ManagedAgent } from './service';
import { AvatarStoreUnavailableError } from './store';

/**
 * An assistant changes ITS OWN profile image at the request of the person who writes to it. Called by the
 * MCP tool agent_profile_image through POST /api/chat/agent/profile-image.
 *
 * The caller sends the agent of its key and the ids of the message. The person is read here from that
 * message and judged with findManagedAgent, the same gate as the Profile screen and the photo button.
 */

export const IMAGE_ACTIONS = ['photo', 'figure', 'remove_photo'] as const;
export type ImageAction = (typeof IMAGE_ACTIONS)[number];

export interface AgentImageRequest {
  agentCode: string;
  idConversation: number;
  idMessage: number;
  action: ImageAction;
  /** photo: name of the attachment. Without it, the newest image of the last day. */
  fileName: string | null;
  /** figure: id of a drawn head, such as 'zorro'. */
  figure: string | null;
}

export interface AgentImageResult {
  agent: string;
  action: ImageAction;
  message: string;
}

export class AgentImageRejection extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 502 | 503 = 400) {
    super(message);
  }
}

export const NOT_MANAGER_MESSAGE =
  'Solo un administrador, el responsable del asistente o la persona a la que está asignado pueden cambiar su imagen de perfil.';
const TURN_MESSAGE = 'No se pudo comprobar quién escribió el mensaje.';

/** Default of the MCP turn check (maxHorasTurno): an old message does not prove who is asking now. */
const TURN_WINDOW_MS = 6 * 60 * 60 * 1000;
/** Without a file name, only a recent image is taken: never one from weeks ago by surprise. */
const RECENT_IMAGE_MS = 24 * 60 * 60 * 1000;
const MAX_CANDIDATES = 50;
export const AUDIT_ACTION = 'AGENT_IMAGE_UPDATE';

const looksLikeImage = (a: { file_name: string; content_type: string | null }) =>
  /^image\//i.test(a.content_type ?? '') || /\.(jpe?g|png|webp|gif|heic|heif|bmp|svg)$/i.test(a.file_name);

interface Turn {
  idAgent: number;
  agentCode: string;
  idUser: string;
  email: string;
}

/** The person of the message, read from the database. The agent must take part in that conversation. */
async function readTurn(request: AgentImageRequest, now: Date): Promise<Turn> {
  const [agent, message] = await Promise.all([
    prisma.agent.findFirst({ where: { code: request.agentCode, is_active: true }, select: { id_agent: true, code: true } }),
    prisma.chatMessage.findUnique({
      where: { id: request.idMessage },
      select: {
        id_conversation: true,
        role: true,
        id_user_author: true,
        created_at: true,
        conversation: { select: { kind: true, id_agent: true, id_user: true, archived: true } },
      },
    }),
  ]);
  const reject = () => new AgentImageRejection(TURN_MESSAGE, 403);
  if (!agent || !message || message.id_conversation !== request.idConversation) throw reject();
  if (message.role !== 'user' || !message.id_user_author) throw reject();
  if (message.conversation.archived || now.getTime() - message.created_at.getTime() > TURN_WINDOW_MS) throw reject();
  const { kind } = message.conversation;
  if (kind !== 'direct' && kind !== 'group' && kind !== 'project') throw reject();
  if (kind === 'direct' && message.conversation.id_user !== message.id_user_author) throw reject();
  const own = kind !== 'group' && message.conversation.id_agent === agent.id_agent;
  if (!own) {
    // Group, or a project thread of another agent: only a message that was delivered to this agent.
    const delivered =
      kind === 'direct'
        ? null
        : await prisma.chatMessageDelivery.findUnique({
            where: { id_message_id_agent: { id_message: request.idMessage, id_agent: agent.id_agent } },
            select: { id_agent: true },
          });
    if (!delivered) throw reject();
  }
  if ((await deletedMessageIds([request.idMessage])).has(request.idMessage)) throw reject();
  const user = await prisma.user.findUnique({ where: { id: message.id_user_author }, select: { id: true, email: true, isActive: true, role: true } });
  if (!user?.email || user.isActive === false || user.role === 'supplier') throw reject();
  return { idAgent: agent.id_agent, agentCode: agent.code, idUser: user.id, email: user.email };
}

/**
 * The image to use: in this conversation, sent by the person who asks or by this same agent. The newest
 * one wins, so an image that the agent just generated and sent is taken before an older reference.
 */
async function pickAttachment(request: AgentImageRequest, turn: Turn, now: Date) {
  const wanted = request.fileName?.trim().toLowerCase() || null;
  const rows = await prisma.chatAttachment.findMany({
    where: {
      message: { id_conversation: request.idConversation, OR: [{ id_user_author: turn.idUser }, { id_agent_author: turn.idAgent }] },
      ...(request.fileName?.trim() ? { file_name: request.fileName.trim() } : { created_at: { gte: new Date(now.getTime() - RECENT_IMAGE_MS) } }),
    },
    orderBy: { id: 'desc' },
    take: MAX_CANDIDATES,
    select: { id: true, id_message: true, file_name: true, content_type: true, size_bytes: true, onedrive_item_id: true },
  });
  const deleted = await deletedMessageIds([...new Set(rows.map((r) => r.id_message))]);
  const images = rows.filter((r) => !deleted.has(r.id_message) && looksLikeImage(r) && (!wanted || r.file_name.toLowerCase() === wanted));
  const [newest] = images;
  if (!newest) {
    throw new AgentImageRejection(
      wanted
        ? `No hay una imagen llamada "${request.fileName!.trim()}" en esta conversación, enviada por quien escribe o por el asistente.`
        : 'No hay una imagen reciente en esta conversación. Pida a la persona que la adjunte, o envíela usted primero con su respuesta.',
      404
    );
  }
  if (!wanted) {
    const siblings = images.filter((r) => r.id_message === newest.id_message);
    if (siblings.length > 1) {
      throw new AgentImageRejection(`El último mensaje trae varias imágenes. Indique cuál en file_name: ${siblings.map((r) => r.file_name).join(', ')}.`);
    }
  }
  return newest;
}

/** Reads the stream with a hard limit: the declared size is only a hint. */
async function readBounded(stream: ReadableStream<Uint8Array>, limit: number): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new AgentImageRejection('La imagen es muy grande. El tope es 25 MB.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** The figure keeps the face and the colors of the current drawing; only the head changes. */
export function figureConfig(figure: string, current: AgentAvatarConfig | null): AgentAvatarConfig | null {
  const head = PREFIJO_FIGURA + figure;
  if (!etiquetaCabezaFigura(head)) return null;
  const base = current ?? {
    v: 3,
    estilo: 'lorelei',
    seed: 'agent',
    eyes: 'variant13',
    eyebrows: 'variant05',
    mouth: 'happy01',
    nose: 'variant01',
    glasses: null,
    earrings: null,
    freckles: null,
    hairColor: '000000',
    skinColor: 'ffffff',
    backgroundColor: 'f2f2f2',
    flip: false,
  };
  return parseAgentAvatarConfig({ ...base, head, hair: null, beard: null, hairAccessories: null });
}

async function apply(request: AgentImageRequest, turn: Turn, agent: ManagedAgent, now: Date): Promise<{ message: string; detail: string }> {
  if (request.action === 'photo') {
    const attachment = await pickAttachment(request, turn, now);
    if ((attachment.size_bytes ?? 0) > MAX_CHAT_ATTACHMENT_BYTES) throw new AgentImageRejection('La imagen es muy grande. El tope es 25 MB.');
    const content = attachment.onedrive_item_id ? await downloadChatAttachment(attachment.onedrive_item_id) : null;
    if (!content?.stream) throw new AgentImageRejection('No se pudo leer la imagen adjunta. Intente de nuevo en unos minutos.', 502);
    const { bytes, mime } = await buildAgentPhoto(await readBounded(content.stream, MAX_CHAT_ATTACHMENT_BYTES));
    await saveAgentPhoto(agent, turn.email, bytes, mime);
    return { message: `Listo. La foto de perfil ahora es "${attachment.file_name}".`, detail: `photo from attachment ${attachment.id}` };
  }
  if (request.action === 'figure') {
    const config = figureConfig(request.figure ?? '', agent.config);
    if (!config) throw new AgentImageRejection('Ese dibujo no existe en el catálogo.');
    await saveAgentAvatar(agent, turn.email, config);
    return { message: `Listo. La imagen de perfil ahora es el dibujo "${etiquetaCabezaFigura(config.head)}".`, detail: `figure ${request.figure}` };
  }
  const current = await prisma.agent.findUnique({ where: { id_agent: agent.idAgent }, select: { avatar_updated_at: true } });
  if (!current?.avatar_updated_at) throw new AgentImageRejection('Este asistente no tiene una foto subida. Ya usa su dibujo.');
  await removeAgentPhoto(agent, turn.email);
  return { message: 'Listo. Se quitó la foto y volvió el dibujo.', detail: 'photo removed' };
}

export async function changeOwnAgentImage(request: AgentImageRequest, now = new Date()): Promise<AgentImageResult> {
  const turn = await readTurn(request, now);
  const agent = await findManagedAgent(turn.email, turn.agentCode);
  if (!agent) throw new AgentImageRejection(NOT_MANAGER_MESSAGE, 403);

  let done: { message: string; detail: string };
  try {
    done = await apply(request, turn, agent, now);
  } catch (error) {
    if (error instanceof PhotoProcessError) throw new AgentImageRejection(error.message, error.status);
    if (error instanceof AvatarStoreUnavailableError) throw new AgentImageRejection('Los dibujos de perfil aún no están habilitados en esta base de datos.', 503);
    throw error;
  }
  invalidateChatAccessCache();

  // The change is already saved: a failed audit row is reported in the log, not to the person.
  await prisma.userAuditLog
    .create({
      data: {
        user_id: turn.idUser,
        action: AUDIT_ACTION,
        performed_by: turn.email,
        details: `Agent ${agent.code}: ${done.detail} (by the agent, conversation ${request.idConversation}, message ${request.idMessage}, ${agent.motivo})`,
      },
    })
    .catch((error: unknown) => console.error('[avatar] audit row failed', error));

  return { agent: agent.code, action: request.action, message: done.message };
}
