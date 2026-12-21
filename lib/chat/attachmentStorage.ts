/**
 * ADJUNTOS del chat — la parte que habla con Microsoft Graph.
 *
 * Está separada de lib/chat/attachments.ts (que es isomórfico y lo importa
 * también el compositor del navegador) porque aquí sí se importan cosas de
 * servidor: el token de la aplicación en Azure y el helper de OneDrive. Si
 * todo viviera en un solo archivo, importar una constante desde un componente
 * cliente arrastraría el secreto de Graph al bundle.
 */
import {
  buildChatAttachmentFolderSegments,
  buildStoredAttachmentName,
  type ChatAttachmentCandidate,
} from './attachments';
import { useGetMicrosoftToken as getMicrosoftToken } from '../../components/microsoft-365/useGetMicrosoftToken';
import { ensureFolderAndUploadFile } from '../onedrive/graphFolderUpload';
import { projectDriveSegments } from '../proyectos/file-names';

/* ──────────────────────────── Subida a OneDrive ───────────────────────── */

/** Lo que queda listo para insertar en `chat_attachment`. */
export interface UploadedChatAttachment {
  file_name: string;
  content_type: string | null;
  size_bytes: number;
  onedrive_item_id: string;
  web_url: string | null;
}

/**
 * Sube los adjuntos de un mensaje a OneDrive y devuelve las filas listas para
 * crearse junto con el mensaje.
 *
 * ORDEN DELIBERADO: primero OneDrive —que es una operación externa y NO transaccional— y solo si
 * todo salió bien se escribe en la base, dentro de una única transacción con el
 * mensaje. Si algo aquí falla, esta función lanza y la ruta responde error sin
 * haber creado el mensaje: `chat_attachment.id_message` es NOT NULL y no
 * queremos filas huérfanas ni mensajes a medias.
 *
 * Contrapartida asumida: si el tercer archivo falla, los dos primeros quedan
 * subidos en OneDrive sin referencia en la base. Es basura inerte —nadie puede
 * llegar a ella desde la aplicación— y es exactamente el mismo compromiso que
 * ya acepta el SGD. La alternativa (borrarlos por Graph en el camino de error)
 * agrega llamadas que también pueden fallar.
 */
export async function uploadChatAttachments(
  conversationId: number,
  files: ChatAttachmentCandidate[],
  at: Date = new Date()
): Promise<UploadedChatAttachment[]> {
  if (files.length === 0) return [];

  const token = await getMicrosoftToken();
  if (!token) throw new Error('No se pudo obtener el token de Microsoft Graph');

  const segments = buildChatAttachmentFolderSegments(conversationId, at);
  const uploaded: UploadedChatAttachment[] = [];

  for (const file of files) {
    const storedName = buildStoredAttachmentName(file.fileName);
    const item = await ensureFolderAndUploadFile(
      token,
      segments,
      storedName,
      file.blob,
      file.contentType ?? undefined
    );

    uploaded.push({
      file_name: file.fileName,
      content_type: file.contentType,
      size_bytes: file.size,
      onedrive_item_id: item.id,
      web_url: typeof item.webUrl === 'string' ? item.webUrl : null,
    });
  }

  return uploaded;
}

/**
 * Archivos de un PROYECTO del chat (base de conocimiento del hilo, F1
 * 2026-10-17). Misma subida que los adjuntos, en su propia carpeta:
 * CHAT-AGENTES/proyectos/<id_project>. Mismo orden deliberado: primero
 * OneDrive y, solo si todo salió bien, la base.
 */
export async function uploadProjectFiles(
  idProject: number,
  files: ChatAttachmentCandidate[],
  /** Project folder of the files (2026-12-21): OneDrive mirrors it under the project folder. */
  folder: string | null = null
): Promise<UploadedChatAttachment[]> {
  if (files.length === 0) return [];

  const token = await getMicrosoftToken();
  if (!token) throw new Error('No se pudo obtener el token de Microsoft Graph');

  const segments = projectDriveSegments(idProject, folder);
  const uploaded: UploadedChatAttachment[] = [];

  for (const file of files) {
    const item = await ensureFolderAndUploadFile(
      token,
      segments,
      buildStoredAttachmentName(file.fileName),
      file.blob,
      file.contentType ?? undefined
    );
    uploaded.push({
      file_name: file.fileName,
      content_type: file.contentType,
      size_bytes: file.size,
      onedrive_item_id: item.id,
      web_url: typeof item.webUrl === 'string' ? item.webUrl : null,
    });
  }

  return uploaded;
}

/* ─────────────────────────── Descarga desde Graph ─────────────────────── */

export interface ChatAttachmentContent {
  /** Cuerpo en streaming, tal como lo entrega Graph. */
  stream: ReadableStream<Uint8Array> | null;
  contentLength: string | null;
  /** 206 si se pidió un rango y Graph lo respetó; 200 en los demás casos. */
  status: number;
  /** `Content-Range` de la respuesta parcial (visor de audio y video). */
  contentRange: string | null;
}

/**
 * Descarga el contenido de un adjunto desde OneDrive por su `onedrive_item_id`.
 *
 * Devuelve el STREAM, no un Buffer: un archivo de 25 MB no tiene por qué pasar
 * entero por la memoria del proceso para reenviarse. `fetch` sigue por su
 * cuenta el 302 que Graph responde hacia la URL preautenticada, así que esa URL
 * jamás sale del servidor — que es justo lo que se quiere: si se le devolviera
 * al navegador, cualquiera con ese enlace bajaría el archivo sin sesión.
 */
/** Esperas entre intentos de descarga (ms): 3 intentos en total. */
export const ESPERAS_REINTENTO_MS = [400, 1200];

/**
 * Corre `pedir` y lo repite si falla la red (excepción) o Microsoft responde
 * 429/5xx. Devuelve la última respuesta; si el último intento lanza, relanza.
 */
export async function conReintento(
  pedir: () => Promise<Response>,
  esperas: number[] = ESPERAS_REINTENTO_MS,
  dormir: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<Response> {
  for (let intento = 0; ; intento++) {
    const ultimo = intento >= esperas.length;
    try {
      const res = await pedir();
      if (ultimo || !(res.status === 429 || res.status >= 500)) return res;
      await res.body?.cancel().catch(() => undefined);
    } catch (error) {
      if (ultimo) throw error;
    }
    console.warn(`[chat/attachments] reintento ${intento + 1} de descarga desde OneDrive`);
    await dormir(esperas[intento]);
  }
}

export async function downloadChatAttachment(
  onedriveItemId: string,
  /**
   * Rango de bytes (`bytes=0-1048575`) para el reproductor de audio y video del
   * visor (2026-10-22): así un video grande se reproduce en streaming y se
   * puede adelantar sin bajarlo entero. La URL firmada de Graph lo respeta.
   */
  range?: string | null
): Promise<ChatAttachmentContent | null> {
  const graphBase = (process.env.MICROSOFTGRAPHUSERROUTE || '').toString();
  if (!graphBase) {
    console.error('[chat/attachments] MICROSOFTGRAPHUSERROUTE no está configurado.');
    return null;
  }

  // Reintento (2026-11-12): serfarma05 pierde a ratos la conexión con
  // Microsoft (ConnectTimeoutError a 150.171.4x.10:443 → «fetch failed») y la
  // ruta respondía 500. Ahora se reintenta y, si igual falla, se devuelve null
  // para que la ruta conteste 502 («no se pudo recuperar el archivo»).
  let response: Response;
  try {
    response = await conReintento(async () => {
      const token = await getMicrosoftToken();
      if (!token) throw new Error('sin token de Microsoft Graph');
      return fetch(`${graphBase}items/${encodeURIComponent(onedriveItemId)}/content`, {
        headers: range ? { Authorization: `Bearer ${token}`, Range: range } : { Authorization: `Bearer ${token}` },
      });
    });
  } catch (error) {
    console.error(`[chat/attachments] OneDrive no respondió al descargar el item ${onedriveItemId}:`, error);
    return null;
  }

  if (!response.ok) {
    console.error(
      `[chat/attachments] no se pudo descargar el item ${onedriveItemId} de OneDrive (HTTP ${response.status})`
    );
    return null;
  }

  return {
    stream: response.body,
    contentLength: response.headers.get('content-length'),
    status: response.status,
    contentRange: response.headers.get('content-range'),
  };
}
