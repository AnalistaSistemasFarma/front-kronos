import { leerEntornoDispositivo, type EntornoDispositivo } from './compartir';
import { extensionDe, tipoDeVisor, urlVistaAdjunto } from './visor';

/** Pure rules of the file card shown inside a chat message (2026-12-26). */

export type FileKind = 'text' | 'code' | 'sheet' | 'slides' | 'image' | 'audio' | 'video' | 'archive' | 'other';

export interface FileTypeInfo {
  kind: FileKind;
  /** Plain name for people: «PDF», «Word», «Texto TXT». */
  label: string;
  /** Short text under the icon, or null when the type is unknown. */
  badge: string | null;
}

const ARCHIVES = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz']);
const WORD = new Set(['doc', 'docx', 'docm', 'dotx']);
const EXCEL = new Set(['xls', 'xlsx', 'xlsm', 'xlsb']);
const POWERPOINT = new Set(['ppt', 'pptx', 'pps', 'ppsx']);

/** Extension to use when the name has none, from the declared type. */
const EXTENSION_BY_TYPE: Record<string, string> = {
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'text/markdown': 'md',
  'application/json': 'json',
  'application/zip': 'zip',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

export function describeFileType(contentType: string | null | undefined, fileName: string | null | undefined): FileTypeInfo {
  const declared = (contentType ?? '').split(';')[0].trim().toLowerCase();
  const raw = extensionDe(fileName) || EXTENSION_BY_TYPE[declared] || '';
  const ext = raw === 'jpeg' ? 'jpg' : raw;
  const upper = ext.toUpperCase();
  const badge = ext && ext.length <= 5 ? upper : null;
  const named = (kind: FileKind, name: string): FileTypeInfo => ({ kind, label: badge ? `${name} ${badge}` : name, badge });

  if (ext === 'pdf') return { kind: 'text', label: 'PDF', badge };
  if (WORD.has(ext)) return { kind: 'text', label: 'Word', badge };
  if (EXCEL.has(ext)) return { kind: 'sheet', label: 'Excel', badge };
  if (POWERPOINT.has(ext)) return { kind: 'slides', label: 'PowerPoint', badge };
  if (ext === 'ods' || ext === 'csv' || ext === 'tsv') return named('sheet', 'Tabla');
  if (ext === 'odp') return named('slides', 'Presentación');
  if (ext === 'odt' || ext === 'rtf') return named('text', 'Documento');
  if (ext === 'svg') return named('image', 'Imagen');
  if (ARCHIVES.has(ext)) return named('archive', 'Comprimido');

  switch (tipoDeVisor(contentType, fileName)) {
    case 'imagen':
      return named('image', 'Imagen');
    case 'audio':
      return named('audio', 'Audio');
    case 'video':
      return named('video', 'Video');
    case 'markdown':
      return named('text', 'Texto');
    case 'texto':
      return ['', 'txt', 'log', 'ini'].includes(ext) ? named('text', 'Texto') : named('code', 'Código');
    default:
      return named('other', 'Archivo');
  }
}

/** Size in Colombian format: «34,5 KB». Empty when it is unknown. */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  // 1023.95 would round to «1.024,0»: move to the next unit first.
  while (unit < units.length - 1 && value >= (unit === 0 ? 1024 : 1023.95)) {
    value /= 1024;
    unit += 1;
  }
  return `${(Math.round(value * 10) / 10).toString().replace('.', ',')} ${units[unit]}`;
}

/** Characters of the base name kept next to the extension when the middle is cut. */
const TAIL_CHARS = 4;
const SHORT_NAME = 12;

/**
 * Splits a name so the START can be cut with «…» while the end and the
 * extension stay visible. `start + end` is always the full name.
 */
export function splitFileName(fileName: string): { start: string; end: string } {
  if (fileName.length <= SHORT_NAME) return { start: fileName, end: '' };
  const dot = fileName.lastIndexOf('.');
  const hasExtension = dot > 0 && fileName.length - dot <= 6;
  const chars = Array.from(fileName);
  const keep = (hasExtension ? Array.from(fileName.slice(dot)).length : 0) + TAIL_CHARS;
  return { start: chars.slice(0, -keep).join(''), end: chars.slice(-keep).join('') };
}

/** True when the viewer can show the file (otherwise the card only downloads). */
export function canPreviewFile(file: { contentType: string | null; fileName: string; downloadUrl: string }): boolean {
  return tipoDeVisor(file.contentType, file.fileName) !== 'ninguno' && urlVistaAdjunto(file.downloadUrl) !== null;
}

/** iPhone or iPad, also when iPadOS says it is a Mac. */
export function isAppleMobile(device: Pick<EntornoDispositivo, 'userAgent' | 'maxTouchPoints'>): boolean {
  if (/iPhone|iPad|iPod/i.test(device.userAgent)) return true;
  return /Macintosh/i.test(device.userAgent) && device.maxTouchPoints > 1;
}

/**
 * The app installed on an iPhone or iPad home screen. It has no browser bar:
 * opening the file there covers the app and leaves no way back, so the card
 * uses the system sheet («Guardar en Archivos») instead.
 */
export function isInstalledAppleApp(): boolean {
  const device = leerEntornoDispositivo();
  if (!device || typeof window === 'undefined' || !isAppleMobile(device)) return false;
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true;
  return window.matchMedia?.('(display-mode: standalone)').matches ?? false;
}
