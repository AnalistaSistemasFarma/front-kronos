/**
 * Reglas PURAS de los adjuntos de una solicitud de compra (cotizaciones y anexos).
 * SAPSEND acepta PDF e imagenes (UploadFile del ModalCreatePurchaseRequest) y
 * nombra cada archivo `uniqueId_nombre` para no chocar con el error -10 de SAP
 * ("el archivo ya existe"). Aqui se replica y se agregan limites en servidor.
 */

export const ATTACHMENT_RULES = {
  extensions: ['.pdf', '.jpg', '.jpeg', '.png'],
  maxBytes: 10 * 1024 * 1024,
  maxFiles: 10,
} as const;

const MIME_BY_EXTENSION: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
};

/** Allowed extensions, size and count of an attachment upload. */
export interface AttachmentRules {
  extensions: readonly string[];
  maxBytes: number;
  maxFiles: number;
}

export interface IncomingFile {
  name: string;
  size: number;
}

export interface RejectedFile {
  name: string;
  reason: 'type' | 'size' | 'name' | 'empty';
  error: string;
}

function extensionOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i).toLowerCase() : '';
}

/** Valida cantidad, extension, tamano y nombre. Devuelve los rechazados (vacio = todo valido). */
export function validateAttachments(files: IncomingFile[], rules: AttachmentRules = ATTACHMENT_RULES): { error?: string; rejected: RejectedFile[] } {
  if (files.length === 0) return { error: 'No llego ningun archivo.', rejected: [] };
  if (files.length > rules.maxFiles) {
    return { error: `Maximo ${rules.maxFiles} archivos por envio.`, rejected: [] };
  }
  const rejected: RejectedFile[] = [];
  for (const f of files) {
    if (/[\\/]/.test(f.name) || f.name.trim() === '') {
      rejected.push({ name: f.name, reason: 'name', error: `'${f.name}' tiene un nombre invalido.` });
    } else if (!rules.extensions.includes(extensionOf(f.name))) {
      rejected.push({
        name: f.name,
        reason: 'type',
        error: `'${f.name}' tiene una extension no permitida. Permitidas: ${rules.extensions.join(', ')}.`,
      });
    } else if (f.size === 0) {
      rejected.push({ name: f.name, reason: 'empty', error: `'${f.name}' esta vacio.` });
    } else if (f.size > rules.maxBytes) {
      rejected.push({ name: f.name, reason: 'size', error: `'${f.name}' supera los ${Math.round(rules.maxBytes / 1024 / 1024)} MB.` });
    }
  }
  return { rejected };
}

/** Tipo MIME por extension (la validacion ya garantizo que es una permitida). */
export function mimeFor(name: string): string {
  return MIME_BY_EXTENSION[extensionOf(name)] ?? 'application/octet-stream';
}

/**
 * Nombre unico para SAP, como SAPSEND (`uniqueId_nombre`): evita el error -10
 * cuando dos solicitudes adjuntan un archivo con el mismo nombre. Se limpian
 * caracteres que SAP o el sistema de archivos del servidor no aceptan.
 */
export function uniqueSapFilename(name: string, uniqueId: string): string {
  return `${uniqueId}_${sapSafeFilename(name)}`.slice(0, 200);
}

/**
 * File name that SAP and the attachments folder accept: accents and ñ are transliterated (Cotización Ñandú ->
 * Cotizacion_Nandu), anything else that is not a letter, digit, dot or dash becomes «_», repeated separators are
 * collapsed and the extension is kept in lower case. Never empty. PURE.
 */
export function sapSafeFilename(name: string): string {
  const raw = String(name ?? '').trim();
  const dot = raw.lastIndexOf('.');
  const ext = dot > 0 ? raw.slice(dot + 1) : '';
  const base = dot > 0 ? raw.slice(0, dot) : raw;
  const ascii = (v: string) =>
    v
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/ñ/g, 'n')
      .replace(/Ñ/g, 'N')
      .replace(/[^A-Za-z0-9.-]+/g, '_')
      .replace(/[_.-]{2,}/g, (m) => m[0])
      .replace(/^[_.-]+|[_.-]+$/g, '');
  const cleanBase = ascii(base).slice(0, 150) || 'archivo';
  const cleanExt = ascii(ext).replace(/\./g, '').toLowerCase().slice(0, 10);
  return cleanExt ? `${cleanBase}.${cleanExt}` : cleanBase;
}
