/**
 * Pure rules of pharmacovigilance case management: case statuses, classification,
 * interaction events and e-mail templates. No database access (unit tested).
 * Keys are English; labels are UI copy.
 */

export type CaseStatus = {
  key: string;
  label: string;
  color: string;
  closed: boolean;
};

export const CASE_STATUSES: CaseStatus[] = [
  { key: 'received', label: 'Recibido', color: 'blue', closed: false },
  { key: 'in_review', label: 'En revisión', color: 'cyan', closed: false },
  { key: 'info_requested', label: 'Requiere más información', color: 'yellow', closed: false },
  { key: 'investigating', label: 'En investigación', color: 'grape', closed: false },
  { key: 'sent_to_manufacturer', label: 'Enviado al fabricante', color: 'orange', closed: false },
  { key: 'closed_valid', label: 'Cerrado — caso procedente', color: 'teal', closed: true },
  { key: 'closed_invalid', label: 'Cerrado — caso no procedente', color: 'gray', closed: true },
];

export const DEFAULT_CASE_STATUS = 'received';

export function caseStatusOf(key: string | null | undefined): CaseStatus {
  return CASE_STATUSES.find((s) => s.key === key) ?? CASE_STATUSES[0];
}

export function isCaseStatusKey(key: unknown): key is string {
  return typeof key === 'string' && CASE_STATUSES.some((s) => s.key === key);
}

export const CLASSIFICATIONS = [
  { key: 'unclassified', label: 'Sin clasificar', color: 'gray' },
  { key: 'serious', label: 'Serio', color: 'red' },
  { key: 'non_serious', label: 'No serio', color: 'green' },
] as const;

export type ClassificationKey = (typeof CLASSIFICATIONS)[number]['key'];

export function isClassificationKey(key: unknown): key is ClassificationKey {
  return typeof key === 'string' && CLASSIFICATIONS.some((c) => c.key === key);
}

export function classificationOf(key: string | null | undefined) {
  return CLASSIFICATIONS.find((c) => c.key === key) ?? CLASSIFICATIONS[0];
}

export type EventType = 'received' | 'status' | 'note' | 'email_out' | 'email_in' | 'classification' | 'dossier';
export type Visibility = 'reporter' | 'internal';
export type Channel = 'system' | 'web' | 'email' | 'internal';

export type CaseEvent = {
  id: number;
  type: EventType;
  statusKey: string | null;
  visibility: Visibility;
  channel: Channel;
  message: string | null;
  emailTo: string | null;
  emailSubject: string | null;
  createdByName: string | null;
  createdAt: string;
};

/** Short label of an event for the history and the dossier (UI copy). */
export function eventTitle(e: Pick<CaseEvent, 'type' | 'statusKey'>): string {
  switch (e.type) {
    case 'received':
      return 'Reporte recibido';
    case 'status':
      return `Cambio de estado: ${caseStatusOf(e.statusKey).label}`;
    case 'note':
      return 'Nota';
    case 'email_out':
      return 'Correo enviado al reportante';
    case 'email_in':
      return 'Respuesta recibida por correo';
    case 'classification':
      return 'Clasificación del caso';
    case 'dossier':
      return 'Expediente descargado';
    default:
      return 'Evento';
  }
}

/** Text limits for messages typed by the team. */
export const MAX_MESSAGE_CHARS = 8000;
export const MAX_SUBJECT_CHARS = 250;

export function cleanMessage(value: unknown, max = MAX_MESSAGE_CHARS): string {
  const raw = typeof value === 'string' ? value : '';
  let s = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c === 9 || c === 10 || (c >= 32 && c !== 127)) s += raw[i];
  }
  return s.trim().slice(0, max);
}

/** Basic e-mail check for the reporter address (the mail module validates again before sending). */
export function isEmailAddress(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 254) return false;
  const at = value.indexOf('@');
  if (at < 1 || at !== value.lastIndexOf('@')) return false;
  const domain = value.slice(at + 1);
  return domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.') && !/\s/.test(value);
}

/** Variables available in the e-mail templates. */
export const TEMPLATE_VARIABLES: { key: string; label: string }[] = [
  { key: 'radicado', label: 'Radicado del caso' },
  { key: 'reportante', label: 'Nombre del reportante' },
  { key: 'empresa', label: 'Empresa' },
  { key: 'medicamento', label: 'Medicamento o producto' },
  { key: 'fecha_recepcion', label: 'Fecha de recepción' },
  { key: 'estado', label: 'Estado actual del caso' },
  { key: 'responsable', label: 'Responsable del caso (contacto de la empresa)' },
];

/** Replaces {{variable}} with its value; unknown variables stay as they are. */
export function renderTemplate(text: string, values: Record<string, string | null | undefined>): string {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (match, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) return match;
    return values[key] ?? '';
  });
}

/** Counts per case status (every status present, zero when empty). */
export function countByStatus(keys: (string | null | undefined)[]): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(CASE_STATUSES.map((s) => [s.key, 0]));
  for (const k of keys) out[caseStatusOf(k).key] += 1;
  return out;
}

/** «YYYY-MM» buckets of the last `months` months, oldest first, with their counts. */
export function countByMonth(dates: Date[], now: Date, months = 12): { month: string; count: number }[] {
  const buckets: { month: string; count: number }[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    buckets.push({ month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, count: 0 });
  }
  const index = new Map(buckets.map((b, i) => [b.month, i]));
  for (const date of dates) {
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const i = index.get(key);
    if (i !== undefined) buckets[i].count += 1;
  }
  return buckets;
}
