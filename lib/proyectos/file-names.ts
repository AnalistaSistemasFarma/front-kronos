/**
 * RENAME and MOVE of the project files and folders (2026-12-21). Pure rules shared by the API and the page.
 *
 *   - A file name keeps the extension of the original file: "informe" or "informe.docx" for "a.pdf"
 *     becomes "informe.pdf" (the content does not change, so the type must not change either).
 *   - Names follow the OneDrive rules: no \ / : * ? " < > | # %, no control characters, they do not
 *     start or end with a dot or a space, and they fit in MAX_CHAT_ATTACHMENT_NAME_CHARS.
 *   - Two files of the same folder cannot share a name (case-insensitive, like OneDrive): the caller
 *     gets a suggestion with a " (n)" suffix.
 *   - The OneDrive copy of the project mirrors the folders: CHAT-AGENTES/proyectos/<id>/<folder path>.
 */
import { CHAT_ATTACHMENTS_ROOT, MAX_CHAT_ATTACHMENT_NAME_CHARS, isBlockedAttachmentExtension } from '../chat/attachments';
import { sanitizeOneDriveName } from '../onedriveName';
import { MAX_FOLDER_SEGMENT_CHARS } from './carpetas';
import { nombreSinChoque } from './archivos-agente';

const FORBIDDEN_NAME_CHARS = /[\u0000-\u001f\u007f\\/:*?"<>|#%]/;
export const FORBIDDEN_NAME_HINT = 'No se permiten estos caracteres: \\ / : * ? " < > | # %';

export type NameCheck = { ok: true; name: string } | { ok: false; error: string };

/** Extension with its dot (".pdf"), only when it is short and is not the whole name; "" otherwise. */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 && name.length - dot <= 12 && dot < name.length - 1 ? name.slice(dot) : '';
}

function cleanSpaces(raw: string): string {
  return raw.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/**
 * Validates the new name of a file. `currentName` gives the extension that must stay. Returns the final
 * name (with the original extension added when the person left it out or typed another one).
 */
export function validateFileName(raw: unknown, currentName: string): NameCheck {
  if (typeof raw !== 'string') return { ok: false, error: 'Escriba el nuevo nombre del archivo.' };
  let name = cleanSpaces(raw);
  if (!name) return { ok: false, error: 'Escriba el nuevo nombre del archivo.' };
  if (FORBIDDEN_NAME_CHARS.test(name)) return { ok: false, error: FORBIDDEN_NAME_HINT };
  const ext = fileExtension(currentName);
  if (ext && fileExtension(name).toLowerCase() !== ext.toLowerCase()) name = `${name}${ext}`;
  else if (ext) name = `${name.slice(0, name.length - ext.length)}${ext}`;
  const base = ext ? name.slice(0, name.length - ext.length) : name;
  if (!base.trim() || /^[.\s]/.test(name) || /[.\s]$/.test(base) || name.endsWith('.')) {
    return { ok: false, error: 'El nombre no puede empezar ni terminar con punto o espacio.' };
  }
  if (isBlockedAttachmentExtension(name)) return { ok: false, error: 'Ese tipo de archivo no está permitido.' };
  if (name.length > MAX_CHAT_ATTACHMENT_NAME_CHARS) {
    return { ok: false, error: `El nombre admite máximo ${MAX_CHAT_ATTACHMENT_NAME_CHARS} caracteres, con la extensión.` };
  }
  return { ok: true, name };
}

/** Validates the new name of a folder (one level, no "/"). */
export function validateFolderName(raw: unknown): NameCheck {
  if (typeof raw !== 'string') return { ok: false, error: 'Escriba el nuevo nombre de la carpeta.' };
  const name = cleanSpaces(raw);
  if (!name) return { ok: false, error: 'Escriba el nuevo nombre de la carpeta.' };
  if (FORBIDDEN_NAME_CHARS.test(name)) return { ok: false, error: FORBIDDEN_NAME_HINT };
  if (name === '.' || name === '..' || name.startsWith('.') || name.endsWith('.')) {
    return { ok: false, error: 'El nombre no puede empezar ni terminar con punto.' };
  }
  if (name.length > MAX_FOLDER_SEGMENT_CHARS) return { ok: false, error: `Cada carpeta admite máximo ${MAX_FOLDER_SEGMENT_CHARS} caracteres.` };
  return { ok: true, name };
}

/**
 * Free name for `name` among the names already in the target folder (`taken`, any case). Returns null when
 * `name` is free, or the first "name (n).ext" that is free.
 */
export function nameSuggestion(name: string, taken: readonly string[]): string | null {
  const set = new Set(taken.map((t) => t.toLowerCase()));
  return set.has(name.toLowerCase()) ? nombreSinChoque(name, set) : null;
}

/** New path of `path` when the folder `from` is renamed or moved to `to` (null when `path` is not inside `from`). */
export function replaceFolderPrefix(path: string | null, from: string, to: string): string | null {
  if (path === from) return to;
  if (path && path.startsWith(`${from}/`)) return `${to}${path.slice(from.length)}`;
  return null;
}

/** OneDrive segments of a project folder: CHAT-AGENTES/proyectos/<id>/<sanitized segments>. */
export function projectDriveSegments(idProject: number, folder: string | null): string[] {
  const base = [CHAT_ATTACHMENTS_ROOT, 'proyectos', String(idProject)];
  if (!folder) return base;
  return [...base, ...folder.split('/').map((s) => sanitizeOneDriveName(s) || '_')];
}

/**
 * Name of the item in OneDrive for a display name. Keeps the short unique prefix of the stored name
 * ("a1b2c3d4-informe.pdf") so two files with the same display name never overwrite each other.
 */
export function storedDriveName(displayName: string, currentStoredName: string | null, token: string): string {
  const prefix = /^([A-Za-z0-9]{1,8})-/.exec(currentStoredName ?? '')?.[1] ?? (token.replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || 'file');
  const safe = sanitizeOneDriveName(displayName) || 'archivo';
  return `${prefix}-${safe}`;
}

/** Text of a folder for the audit and the messages ("Raíz del proyecto" for the root). */
export function folderLabel(folder: string | null): string {
  return folder ? folder : 'Raíz del proyecto';
}
