import 'server-only';
import type { Prisma } from '../../app/generated/prisma';
import { invalidateChatAccessCache } from '../chat/access';
import { downloadChatAttachment } from '../chat/attachmentStorage';
import { MAX_CHAT_ATTACHMENT_BYTES } from '../chat/attachments';
import { deletedMessageIdsStrict } from '../chat/message-edit';
import { prisma } from '../prisma';
import { parseAgentAvatarConfig, type AgentAvatarConfig } from './agente';
import { AgentImageRejection, readTurn, TURN_WINDOW_MS, type Turn, type TurnRequest, type TurnTrace } from './agent-turn';
import { etiquetaCabezaFigura, PREFIJO_FIGURA } from './cabezas';
import { isNotionAvatarUrl } from './compose';
import { buildAgentPhoto, PhotoProcessError } from './photo-process';
import { findManagedAgent, removeAgentPhoto, saveAgentAvatar, saveAgentPhoto, type ManagedAgent } from './service';
import { AvatarStoreUnavailableError } from './store';

/**
 * An assistant changes ITS OWN profile image at the request of the person who writes to it. Called by the
 * MCP tool agent_profile_image through POST /api/chat/agent/profile-image.
 *
 * The caller sends the agent of its key and the ids of the message being served. The person is read from
 * that message (agent-turn.ts) and judged with findManagedAgent, the same gate as the Profile screen and the
 * photo button. One message authorises one change.
 */

export { AgentImageRejection } from './agent-turn';

export const IMAGE_ACTIONS = ['photo', 'figure', 'remove_photo'] as const;
export type ImageAction = (typeof IMAGE_ACTIONS)[number];

export interface AgentImageRequest extends TurnRequest {
  action: ImageAction;
  /** photo: name of the attachment. Without it, only an image of the message being served or sent after it by the agent. */
  fileName: string | null;
  /** figure: id of a drawn head, such as 'zorro'. */
  figure: string | null;
}

export interface AgentImageResult {
  agent: string;
  action: ImageAction;
  message: string;
}

export const NOT_MANAGER_MESSAGE =
  'Solo un administrador, el responsable del asistente o la persona a la que está asignado pueden cambiar su imagen de perfil.';
const TOO_BIG_MESSAGE = 'La imagen es muy grande. El tope es 25 MB.';
const UNREADABLE_MESSAGE = 'No se pudo leer la imagen adjunta. Intente de nuevo en unos minutos.';
const NEXT_MESSAGE_HINT =
  'En un proyecto, una imagen que usted genera queda disponible con el siguiente mensaje de la persona: espere ese mensaje e indique el nombre del archivo en file_name.';

export const AUDIT_ACTION = 'AGENT_IMAGE_UPDATE';
export const REFUSED_ACTION = 'AGENT_IMAGE_REFUSED';

const MAX_CANDIDATES = 50;
const MAX_LISTED_NAMES = 5;

/* ──────────────────────────────── Limits ──────────────────────────────── */

/** Each photo holds the file and its decoded pixels in memory. Per process. */
export const MAX_PHOTOS_AT_ONCE = 2;
const DOWNLOAD_TIMEOUT_MS = 30_000;
/** Attempts per agent, refused ones included. In memory, so each process counts its own. */
export const MAX_ATTEMPTS = 10;
export const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;

let photosInProcess = 0;
const attempts = new Map<number, number[]>();

export function resetAgentImageLimits(): void {
  photosInProcess = 0;
  attempts.clear();
}

/** Called with an agent that exists, so the map never has more entries than agents. */
function countAttempt(idAgent: number, now: Date): void {
  const recent = (attempts.get(idAgent) ?? []).filter((at) => now.getTime() - at < ATTEMPT_WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS) {
    attempts.set(idAgent, recent);
    throw new AgentImageRejection('Este asistente hizo muchos intentos de cambiar su imagen. Intente de nuevo en 10 minutos.', 429, 'rate_limit');
  }
  attempts.set(idAgent, [...recent, now.getTime()]);
}

async function withPhotoSlot<T>(work: () => Promise<T>): Promise<T> {
  if (photosInProcess >= MAX_PHOTOS_AT_ONCE) {
    throw new AgentImageRejection('Hay otras imágenes en proceso. Intente de nuevo en un minuto.', 503, 'busy');
  }
  photosInProcess += 1;
  try {
    return await work();
  } finally {
    photosInProcess -= 1;
  }
}

/* ──────────────────────────────── Photo ──────────────────────────────── */

const looksLikeImage = (a: { file_name: string; content_type: string | null }) =>
  /^image\//i.test(a.content_type ?? '') || /\.(jpe?g|png|webp|gif|heic|heif|bmp|svg)$/i.test(a.file_name);

/** Same clean-up as nombreSeguro in puente-hilos/src/hilos.mjs (a test compares both). */
export function bridgeFileName(name: string): string {
  return (
    name
      .normalize('NFC')
      .replace(/[\\/]/g, '_')
      .replace(/[\u0000-\u001f<>:"|?*]/g, '_')
      .replace(/^\.+/, '_')
      .trim()
      .slice(0, 150) || 'archivo'
  );
}

/** In a project the agent sees an attachment as ./adjuntos/<message id>-<clean name>. */
function parseBridgeName(fileName: string): { idMessage: number; name: string } | null {
  const match = /^(\d{1,10})-(.+)$/.exec(fileName.split(/[\\/]/).pop() ?? '');
  const idMessage = Number(match?.[1]);
  return match && idMessage <= 2_147_483_647 ? { idMessage, name: bridgeFileName(match[2]).trim().toLowerCase() } : null;
}

/** Images that match, newest first, without those of deleted messages. */
async function findImages(where: Prisma.ChatAttachmentWhereInput) {
  const rows = await prisma.chatAttachment.findMany({
    where,
    orderBy: { id: 'desc' },
    take: MAX_CANDIDATES,
    select: {
      id: true,
      id_message: true,
      file_name: true,
      content_type: true,
      size_bytes: true,
      onedrive_item_id: true,
      message: { select: { id_agent_author: true } },
    },
  });
  const deleted = await deletedMessageIdsStrict([...new Set(rows.map((r) => r.id_message))]);
  return rows.filter((r) => !deleted.has(r.id_message) && looksLikeImage(r));
}

/**
 * The image to use, always from this conversation and sent by the person who asks or by this same agent.
 * With a name: the newest one with that name, or the one that the bridge shows with that name. Without it:
 * only what the message being served brings, or what the agent sent after it, and only when there is a single
 * one. An older image is never guessed.
 */
async function pickAttachment(request: AgentImageRequest, turn: Turn) {
  const fileName = request.fileName?.trim() || null;
  const usable = { id_conversation: request.idConversation, OR: [{ id_user_author: turn.idUser }, { id_agent_author: turn.idAgent }] };
  if (fileName) {
    const [exact] = (await findImages({ file_name: fileName, message: usable })).filter((r) => r.file_name.toLowerCase() === fileName.toLowerCase());
    if (exact) return exact;
    const shown = parseBridgeName(fileName);
    const matches = shown
      ? (await findImages({ message: { ...usable, id: shown.idMessage } })).filter((r) => bridgeFileName(r.file_name).trim().toLowerCase() === shown.name)
      : [];
    if (matches.length > 1) {
      throw new AgentImageRejection('Ese mensaje tiene varias imágenes con ese nombre. Pida a la persona que envíe de nuevo la que quiere usar.', 400, 'several_images');
    }
    if (matches.length === 1) return matches[0];
  } else {
    const images = await findImages({
      message: { id_conversation: request.idConversation, OR: [{ id: request.idMessage }, { id: { gt: request.idMessage }, id_agent_author: turn.idAgent }] },
    });
    if (images.length > 1) {
      throw new AgentImageRejection(`Hay varias imágenes. Indique cuál en file_name: ${images.map((r) => r.file_name).join(', ')}.`, 400, 'several_images');
    }
    if (images.length === 1) return images[0];
  }
  const names = [...new Set((await findImages({ message: usable })).map((r) => r.file_name))].slice(0, MAX_LISTED_NAMES);
  const reason = fileName
    ? `No hay una imagen llamada "${fileName}" en esta conversación, enviada por quien escribe o por usted.`
    : 'El mensaje que atiende no trae una imagen. Si la persona se refiere a una anterior, indique su nombre en file_name.';
  const available = names.length > 0 ? ` Imágenes disponibles: ${names.join(', ')}.` : '';
  throw new AgentImageRejection(`${reason}${available} ${NEXT_MESSAGE_HINT}`, 404, 'no_image');
}

/** Gives up on a download that does not start, so that it cannot keep a place in the queue. */
async function openAttachment(itemId: string | null): Promise<ReadableStream<Uint8Array>> {
  const download = itemId ? downloadChatAttachment(itemId) : Promise.resolve(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), DOWNLOAD_TIMEOUT_MS);
  });
  const content = await Promise.race([download, late]).finally(() => clearTimeout(timer));
  if (content === 'late') void download.then((c) => c?.stream?.cancel()).catch(() => undefined);
  if (content === 'late' || !content?.stream) throw new AgentImageRejection(UNREADABLE_MESSAGE, 502, 'download');
  return content.stream;
}

/** Reads the stream with a hard limit of size and time: the declared size is only a hint. */
async function readBounded(stream: ReadableStream<Uint8Array>, limit: number): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    void reader.cancel().catch(() => undefined);
  }, DOWNLOAD_TIMEOUT_MS);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (expired) throw new AgentImageRejection(UNREADABLE_MESSAGE, 502, 'download');
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        throw new AgentImageRejection(TOO_BIG_MESSAGE, 400, 'too_big');
      }
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
  }
  return Buffer.concat(chunks);
}

/* ─────────────────────────────── Drawing ─────────────────────────────── */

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

/* ──────────────────────────────── Change ──────────────────────────────── */

/** A change that is ready to be written: the slow work (download, image processing) is already done. */
interface PreparedChange {
  detail: string;
  write: (tx: Prisma.TransactionClient) => Promise<string>;
}

async function prepare(request: AgentImageRequest, turn: Turn, agent: ManagedAgent): Promise<PreparedChange> {
  if (request.action === 'photo') {
    const attachment = await pickAttachment(request, turn);
    if ((attachment.size_bytes ?? 0) > MAX_CHAT_ATTACHMENT_BYTES) throw new AgentImageRejection(TOO_BIG_MESSAGE, 400, 'too_big');
    const { bytes, mime } = await withPhotoSlot(async () =>
      buildAgentPhoto(await readBounded(await openAttachment(attachment.onedrive_item_id), MAX_CHAT_ATTACHMENT_BYTES))
    );
    const sender = attachment.message.id_agent_author === turn.idAgent ? 'enviada por usted' : 'enviada por la persona';
    return {
      detail: `photo from attachment ${attachment.id}`,
      write: async (tx) => {
        await saveAgentPhoto(agent, turn.email, bytes, mime, tx);
        return `Listo. La foto de perfil ahora es "${attachment.file_name}", ${sender}.`;
      },
    };
  }
  if (request.action === 'figure') {
    const config = figureConfig(request.figure ?? '', agent.config);
    if (!config) throw new AgentImageRejection('Ese dibujo no existe en el catálogo.', 400, 'unknown_figure');
    return {
      detail: `figure ${request.figure}`,
      write: async (tx) => {
        await saveAgentAvatar(agent, turn.email, config, tx);
        return `Listo. La imagen de perfil ahora es el dibujo "${etiquetaCabezaFigura(config.head)}".`;
      },
    };
  }
  const current = await prisma.agent.findUnique({ where: { id_agent: agent.idAgent }, select: { avatar_updated_at: true } });
  if (!current?.avatar_updated_at) throw new AgentImageRejection('Este asistente no tiene una foto subida.', 400, 'no_photo');
  return {
    detail: 'photo removed',
    write: async (tx) => {
      const url = await removeAgentPhoto(agent, turn.email, tx);
      if (!url) return 'Listo. Se quitó la foto. Como no hay un dibujo guardado, ahora se ve la inicial del nombre.';
      return isNotionAvatarUrl(url) ? 'Listo. Se quitó la foto y volvió el dibujo.' : 'Listo. Se quitó la foto y volvió la imagen anterior.';
    },
  };
}

/** Part of the audit row that identifies the message; also how a used message is recognised. */
const messageMark = (request: TurnRequest) => `conversation ${request.idConversation}, message ${request.idMessage}`;

/**
 * Writes the audit row and the change in one transaction, once per message. The lock is by message and
 * across processes, so two calls at the same time cannot both pass the check.
 */
function writeOnce(request: AgentImageRequest, turn: Turn, agent: ManagedAgent, change: PreparedChange, now: Date): Promise<string> {
  const used = () => new AgentImageRejection('Ese mensaje ya se usó para cambiar la imagen. Para otro cambio, pida a la persona un mensaje nuevo.', 409, 'message_used');
  const mark = messageMark(request);
  return prisma.$transaction(
    async (tx) => {
      const lock = `agent-image-message-${request.idMessage}`;
      const rows = await tx.$queryRaw<{ r: number }[]>`
        DECLARE @r INT;
        EXEC @r = sp_getapplock @Resource = ${lock}, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 0;
        SELECT @r AS r;`;
      if (Number(rows[0]?.r ?? -999) < 0) throw used();
      const previous = await tx.userAuditLog.findMany({
        where: { user_id: turn.idUser, action: AUDIT_ACTION, created_at: { gte: new Date(now.getTime() - 2 * TURN_WINDOW_MS) } },
        select: { details: true },
      });
      if (previous.some((row) => row.details?.includes(`${mark},`))) throw used();
      await tx.userAuditLog.create({
        data: {
          user_id: turn.idUser,
          action: AUDIT_ACTION,
          performed_by: turn.email,
          details: `Agent ${agent.code}: ${change.detail} (by the agent, ${mark}, ${agent.motivo})`,
        },
      });
      return change.write(tx);
    },
    { maxWait: 10_000, timeout: 20_000 }
  );
}

/** A refusal that says something about the request. Busy, limit and outage answers only go to the server log. */
async function recordRefusal(request: AgentImageRequest, trace: TurnTrace, rejection: AgentImageRejection): Promise<void> {
  const details = `Agent ${request.agentCode}: ${request.action} refused, ${rejection.reason} (by the agent, ${messageMark(request)})`;
  if (!trace.idUser || rejection.status === 429 || rejection.status >= 500) {
    console.warn(`[avatar] ${details}`);
    return;
  }
  await prisma.userAuditLog
    .create({ data: { user_id: trace.idUser, action: REFUSED_ACTION, performed_by: trace.email ?? `agent ${request.agentCode}`, details } })
    .catch((error: unknown) => console.error(`[avatar] refusal row failed: ${details}`, error));
}

function asRejection(error: unknown): AgentImageRejection | null {
  if (error instanceof AgentImageRejection) return error;
  if (error instanceof PhotoProcessError) return new AgentImageRejection(error.message, error.status, 'invalid_image');
  if (error instanceof AvatarStoreUnavailableError) {
    return new AgentImageRejection('Los dibujos de perfil aún no están habilitados en esta base de datos.', 503, 'no_drawings');
  }
  return null;
}

export async function changeOwnAgentImage(request: AgentImageRequest, now = new Date()): Promise<AgentImageResult> {
  const trace: TurnTrace = {};
  try {
    const known = await prisma.agent.findFirst({ where: { code: request.agentCode, is_active: true }, select: { id_agent: true } });
    if (known) countAttempt(known.id_agent, now);
    const turn = await readTurn(request, now, trace);
    const agent = await findManagedAgent(turn.email, turn.agentCode);
    if (!agent) throw new AgentImageRejection(NOT_MANAGER_MESSAGE, 403, 'not_manager');
    const message = await writeOnce(request, turn, agent, await prepare(request, turn, agent), now);
    invalidateChatAccessCache();
    return { agent: agent.code, action: request.action, message };
  } catch (error) {
    const rejection = asRejection(error);
    if (!rejection) throw error;
    await recordRefusal(request, trace, rejection);
    throw rejection;
  }
}
