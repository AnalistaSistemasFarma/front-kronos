/**
 * Reglas de subida de adjuntos que dependen del DISPOSITIVO y del proxy.
 *
 * Por qué existe (2026-10-16, "adjuntar no funciona en algunos dispositivos"):
 *
 *  1. TIPO DE ARCHIVO. El navegador llena `File.type` según lo que le diga el
 *     sistema operativo o la app que entrega el archivo. En Android (Drive,
 *     WhatsApp, gestores de archivos) y en Windows sin Office instalado llega
 *     vacío (`''`) o como `application/octet-stream` aunque el archivo sea un
 *     .pdf o un .xlsx perfectamente válido. Validar SOLO por MIME rechazaba esos
 *     archivos en el navegador, sin que la petición llegara nunca al servidor.
 *     La regla ahora es: vale si la EXTENSIÓN está permitida o si el MIME lo está.
 *
 *  2. SIZE. Two limits apply before a route sees the body: the Next.js middleware
 *     (30 MB, `middlewareClientMaxBodySize` in next.config.ts), which is the real one,
 *     and IIS (64 MB, `maxAllowedContentLength` in deploy/iis/web.config), which stays
 *     above it. Phone photos and videos reach 30 MB easily. The browser limit is a
 *     little lower (28 MB) to leave room for the multipart envelope.
 *
 * Isomórfico: no importa nada de servidor, lo pueden usar componentes y pruebas.
 */

/** Request size allowed by IIS (`maxAllowedContentLength` in deploy/iis/web.config). */
export const IIS_MAX_REQUEST_BYTES = 64 * 1024 * 1024;

/** Request size allowed by the Next.js middleware (`middlewareClientMaxBodySize` in next.config.ts). */
export const MIDDLEWARE_MAX_REQUEST_BYTES = 30 * 1024 * 1024;

/** Tope por petición que se valida en el navegador (margen para el multipart). */
export const MAX_UPLOAD_REQUEST_BYTES = 28 * 1024 * 1024;

/**
 * Largest corrected PDF that the validation panel sends to Orion.
 * It travels as base64 inside JSON (33 % larger) and goes through the middleware
 * (`MIDDLEWARE_MAX_REQUEST_BYTES`). Above that limit Next cuts the body silently and
 * the route answered a confusing 400. 21 MB are 29,360,128 bytes in base64, which
 * leaves about 2 MB for the rest of the JSON.
 */
export const MAX_ORION_CORRECTION_PDF_BYTES = 21 * 1024 * 1024;

/** Longitud máxima del base64 de ese PDF (lo valida el servidor). */
export const MAX_ORION_CORRECTION_PDF_BASE64_LENGTH = Math.ceil(MAX_ORION_CORRECTION_PDF_BYTES / 3) * 4;

/** Extensiones permitidas en los adjuntos de solicitudes y tickets. */
export const REQUEST_ATTACHMENT_EXTENSIONS: readonly string[] = [
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'png',
  'jpg',
  'jpeg',
  'txt',
];

/** MIME equivalentes (los que reportan los navegadores cuando sí lo conocen). */
export const REQUEST_ATTACHMENT_MIME_TYPES: readonly string[] = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'text/plain',
];

/**
 * Valor del atributo `accept` del input: extensiones Y MIME. Con solo
 * extensiones, algunos selectores de Android dejan en gris archivos válidos
 * cuando el proveedor los reporta con otro MIME; con ambos se ven todos.
 */
export const REQUEST_ATTACHMENT_ACCEPT = [
  ...REQUEST_ATTACHMENT_EXTENSIONS.map((ext) => `.${ext}`),
  ...REQUEST_ATTACHMENT_MIME_TYPES,
].join(',');

/** Extensión en minúsculas, sin el punto. Cadena vacía si no tiene. */
export function fileExtension(name: string | null | undefined): string {
  const clean = String(name ?? '').trim();
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot === clean.length - 1) return '';
  return clean.slice(dot + 1).toLowerCase();
}

/**
 * ¿El archivo es de un tipo permitido? Basta con que lo sea la extensión o el
 * MIME: un `type` vacío u `octet-stream` no descarta un .pdf.
 */
export function isAllowedRequestAttachment(file: { name: string; type?: string | null }): boolean {
  if (REQUEST_ATTACHMENT_EXTENSIONS.includes(fileExtension(file.name))) return true;
  const mime = String(file.type ?? '').toLowerCase().trim();
  return mime !== '' && REQUEST_ATTACHMENT_MIME_TYPES.includes(mime);
}

/** Tamaño legible (MB con un decimal). */
export function formatUploadMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Mensaje para una respuesta de error que NO trae JSON (la genera IIS/ARR, no
 * la app). Devuelve null si el estado no es de los que conocemos.
 */
export function proxyUploadErrorMessage(status: number): string | null {
  if (status === 413 || status === 404) {
    return `El archivo supera el tamaño que admite el servidor (máx. ${formatUploadMb(
      MAX_UPLOAD_REQUEST_BYTES
    )} por envío).`;
  }
  if (status === 502 || status === 503 || status === 504) {
    return 'El servidor no respondió a tiempo. Intente de nuevo en un momento.';
  }
  return null;
}
