import { TABLE_FIELD_TYPE, parseTableValue } from './tableField';
import { ORION_SIGNATURE_FIELD_TYPE } from '../orion/fieldType';
import { restorableValues } from './requestDraft';
import type { FieldValues, FormField } from './requestForm';
import type { ProcessOption } from './processSearch';

/**
 * Memory of the request form (2026-12-30): what the person asks for the most and what they wrote the last time,
 * read from their own requests. Nothing new is stored.
 */

/** A request of the person, as «Mis solicitudes» lists it. */
export type PastRequest = {
  id: number;
  id_company: number;
  id_category: number;
  process: string;
  subject: string;
  description?: string | null;
  url?: string | null;
  created_at: string;
};

export type ProcessSuggestion = ProcessOption & {
  /** Requests of this process in the company. */
  uses: number;
  /** Date of the latest one. */
  lastAt: string;
};

/** Days after which a use counts half: a process used a lot long ago comes after one used this month. */
const RECENT_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

const keyOf = (categoryId: string | number, process: string) => `${categoryId}|${process}`;
const timeOf = (date: string) => {
  const time = Date.parse(date);
  return Number.isNaN(time) ? 0 : time;
};

/** Processes the person uses the most in this company, recent uses first, the latest when they tie. */
export function suggestProcesses(processes: ProcessOption[], requests: PastRequest[], companyId: string, max = 4, now = Date.now()): ProcessSuggestion[] {
  const stats = new Map<string, { uses: number; score: number; lastAt: string }>();
  for (const r of requests) {
    if (String(r.id_company) !== companyId) continue;
    const key = keyOf(r.id_category, r.process);
    const entry = stats.get(key) ?? { uses: 0, score: 0, lastAt: '' };
    entry.uses += 1;
    entry.score += now - timeOf(r.created_at) <= RECENT_DAYS * DAY_MS ? 1 : 0.5;
    if (timeOf(r.created_at) > timeOf(entry.lastAt)) entry.lastAt = r.created_at;
    stats.set(key, entry);
  }
  const byKey = new Map(processes.map((p) => [keyOf(p.categoryId, p.name), p]));
  return [...stats]
    .sort(([, a], [, b]) => b.score - a.score || timeOf(b.lastAt) - timeOf(a.lastAt))
    .flatMap(([key, s]) => {
      const process = byKey.get(key);
      return process ? [{ ...process, uses: s.uses, lastAt: s.lastAt }] : [];
    })
    .slice(0, max);
}

/** The latest request of the person for this process in this company. */
export function lastRequestOf(requests: PastRequest[], companyId: string, process: Pick<ProcessOption, 'categoryId' | 'name'>): PastRequest | null {
  let last: PastRequest | null = null;
  for (const r of requests) {
    if (String(r.id_company) !== companyId || keyOf(r.id_category, r.process) !== keyOf(process.categoryId, process.name)) continue;
    if (!last || timeOf(r.created_at) > timeOf(last.created_at) || (timeOf(r.created_at) === timeOf(last.created_at) && r.id > last.id)) last = r;
  }
  return last;
}

/** A saved answer, as /api/requests-general/request-form-values returns it. */
export type SavedFieldValue = {
  id_form_field: number;
  field_type?: string | null;
  id_option?: number | null;
  value_text?: string | null;
};

/** Answers of an earlier request that still fit the fields of the process today. */
export function valuesFromSaved(fields: FormField[], saved: SavedFieldValue[]): FieldValues {
  const raw: FieldValues = {};
  const typeOf = new Map(fields.map((f) => [f.id, f.field_type]));
  for (const row of saved) {
    const type = typeOf.get(row.id_form_field);
    if (!type) continue;
    if (type === 'select') {
      if (row.id_option) raw[row.id_form_field] = row.id_option;
    } else if (type === TABLE_FIELD_TYPE) {
      const rows = parseTableValue(row.value_text).rows;
      if (rows.length > 0) raw[row.id_form_field] = rows;
    } else if (row.value_text) {
      raw[row.id_form_field] = row.value_text;
    }
  }
  return restorableValues(fields, raw);
}

/** Only what is still empty: what the person already wrote is never replaced. */
export function fillEmpty(current: FieldValues, proposed: FieldValues): FieldValues {
  const next: FieldValues = { ...current };
  for (const [id, value] of Object.entries(proposed)) {
    const now = next[Number(id)];
    if (now === undefined || now === '' || (Array.isArray(now) && now.length === 0)) next[Number(id)] = value;
  }
  return next;
}

/** «hoy», «ayer», «hace 5 días», «hace 3 meses». */
export function agoText(date: string, now = Date.now()): string {
  const time = timeOf(date);
  if (!time) return '';
  const days = Math.floor((now - time) / DAY_MS);
  if (days <= 0) return 'hoy';
  if (days === 1) return 'ayer';
  if (days < 30) return `hace ${days} días`;
  const months = Math.floor(days / 30);
  if (months < 12) return months === 1 ? 'hace 1 mes' : `hace ${months} meses`;
  const years = Math.floor(days / 365);
  return years <= 1 ? 'hace 1 año' : `hace ${years} años`;
}

/** What the form of a process will ask for, shown before choosing it. */
export type ProcessPreview = {
  description?: string;
  /** null = could not be read, which is not the same as asking for none. */
  documents: { label: string; required: boolean; conditional: boolean }[] | null;
  /** Labels of the fields, the required ones first; null = could not be read. */
  fields: string[] | null;
  uses: number;
  lastAt: string;
};

/** Built from the answers of process-files and process-fields (null when one failed), and from the requests of the person. */
export function previewOf(
  process: Pick<ProcessOption, 'categoryId' | 'name' | 'description'>,
  files: { file_label: string; required: boolean | number; conditions?: number[] | null }[] | null,
  fields: { field_label: string; field_type?: string | null; required: boolean | number }[] | null,
  requests: PastRequest[],
  companyId: string
): ProcessPreview {
  let uses = 0;
  let lastAt = '';
  for (const r of requests) {
    if (String(r.id_company) !== companyId || keyOf(r.id_category, r.process) !== keyOf(process.categoryId, process.name)) continue;
    uses += 1;
    if (timeOf(r.created_at) > timeOf(lastAt)) lastAt = r.created_at;
  }
  const shownFields = fields?.filter((f) => f.field_type !== ORION_SIGNATURE_FIELD_TYPE);
  return {
    description: process.description?.trim() || undefined,
    documents: files?.map((f) => ({ label: f.file_label, required: Boolean(f.required), conditional: (f.conditions?.length ?? 0) > 0 })) ?? null,
    fields: shownFields ? [...shownFields.filter((f) => f.required), ...shownFields.filter((f) => !f.required)].map((f) => f.field_label) : null,
    uses,
    lastAt,
  };
}
