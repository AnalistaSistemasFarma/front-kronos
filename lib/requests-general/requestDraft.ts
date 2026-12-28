import { ORION_SIGNATURE_FIELD_TYPE } from '../orion/fieldType';
import { TABLE_FIELD_TYPE } from './tableField';
import type { FieldValue, FieldValues, FormField, RequestFormData } from './requestForm';

/**
 * Unfinished request kept on the phone (2026-12-26). One draft for each person and company, only on this device;
 * attachments and signatures are never stored. It ends when the request is created, with «Descartar», when the person
 * signs out (lib/auth/logout.ts) and after a week. A session that ends by inactivity keeps it: the same person finds
 * the text after signing in again, and anybody else who opens the form removes it.
 */
const PREFIX = 'kronos:request-draft:';
const VERSION = 1;
export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type DraftOwner = { userId: string; companyId: string };
export type RequestDraft = { data: Omit<RequestFormData, 'company'>; values: FieldValues };

const userPrefix = (userId: string) => `${PREFIX}${encodeURIComponent(userId)}:`;
/** Null without a person or a company: a draft is never saved in a shared key. */
export const draftKey = ({ userId, companyId }: DraftOwner): string | null => (userId && companyId ? `${userPrefix(userId)}${encodeURIComponent(companyId)}` : null);

const textOf = (value: unknown) => (typeof value === 'string' ? value : '');

export function hasDraftContent({ data, values }: RequestDraft): boolean {
  const description = data.descripcion; // english-check-ignore: legacy API field
  return Boolean(data.subject.trim() || description.trim() || data.url.trim()) || Object.keys(values).length > 0;
}

/** False when the device did not keep it (private window, full storage). An empty form removes the draft. */
export function saveDraft(owner: DraftOwner, draft: RequestDraft, now = Date.now()): boolean {
  const key = draftKey(owner);
  if (!key) return false;
  try {
    if (hasDraftContent(draft)) localStorage.setItem(key, JSON.stringify({ version: VERSION, savedAt: now, data: draft.data, values: draft.values }));
    else localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function loadDraft(owner: DraftOwner, now = Date.now()): RequestDraft | null {
  const key = draftKey(owner);
  if (!key) return null;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as { version?: unknown; savedAt?: unknown; data?: Record<string, unknown>; values?: unknown } | null;
    if (!saved) return null;
    const age = now - Number(saved.savedAt);
    if (saved.version !== VERSION || !(age < DRAFT_MAX_AGE_MS) || !saved.data) {
      localStorage.removeItem(key);
      return null;
    }
    const { data } = saved;
    const draft: RequestDraft = {
      data: {
        subject: textOf(data.subject),
        category: textOf(data.category),
        process: textOf(data.process),
        descripcion: textOf(data.descripcion), // english-check-ignore: legacy API field
        url: textOf(data.url),
      },
      values: saved.values && typeof saved.values === 'object' ? (saved.values as FieldValues) : {},
    };
    return hasDraftContent(draft) ? draft : null;
  } catch {
    return null;
  }
}

export function removeDraft(owner: DraftOwner): void {
  const key = draftKey(owner);
  if (!key) return;
  try {
    localStorage.removeItem(key);
  } catch {
    // Without storage there is no draft either.
  }
}

/** Removes the drafts of everybody, or of everybody but one person. */
export function clearRequestDrafts(exceptUserId?: string): void {
  try {
    const keep = exceptUserId ? userPrefix(exceptUserId) : null;
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key): key is string => key !== null);
    for (const key of keys) if (key.startsWith(PREFIX) && !(keep && key.startsWith(keep))) localStorage.removeItem(key);
  } catch {
    // Without storage there are no drafts.
  }
}

/** Answers that may be stored: never those of a signature. */
export function storableValues(fields: FormField[], values: FieldValues): FieldValues {
  const signatures = new Set(fields.filter((f) => f.field_type === ORION_SIGNATURE_FIELD_TYPE).map((f) => String(f.id)));
  return Object.fromEntries(Object.entries(values).filter(([id]) => !signatures.has(id)));
}

/** Saved answers that still fit the fields of the process: the form may have changed since then. */
export function restorableValues(fields: FormField[], saved: FieldValues): FieldValues {
  const values: FieldValues = {};
  for (const field of fields) {
    const value: FieldValue | null | undefined = saved[field.id];
    if (value === undefined || value === null || value === '' || field.field_type === ORION_SIGNATURE_FIELD_TYPE) continue;
    if (field.field_type === 'select') {
      if (field.options.some((option) => option.id === value)) values[field.id] = value;
    } else if (field.field_type === TABLE_FIELD_TYPE) {
      if (Array.isArray(value)) values[field.id] = value;
    } else if (typeof value === 'string' || typeof value === 'number') {
      values[field.id] = value;
    }
  }
  return values;
}
