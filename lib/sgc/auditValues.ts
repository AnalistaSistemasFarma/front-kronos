/**
 * COMPANY AUDIT TRAIL (COD-11, OQ-12) — old and new values of an audit entry.
 *
 * sgc.audit_log stores the state before and after each change as JSON
 * (before_json, after_json). These pure helpers turn both into a compact,
 * human-readable diff (only the changed fields, "field: value") for the
 * screen and the CSV/Excel export, plus the full JSON for the detailed view.
 * Keys that could hold a secret are always masked.
 */

/** Max fields listed in the compact view; the rest is summarized. */
export const SGC_AUDIT_VALUE_MAX_LINES = 12;
/** Max characters of one value in the compact view. */
export const SGC_AUDIT_VALUE_MAX_CHARS = 160;
/** Max characters of the full JSON (below the 32,767 limit of an Excel cell). */
export const SGC_AUDIT_FULL_JSON_MAX_CHARS = 32_000;
export const SGC_AUDIT_VALUE_MASK = '[oculto]';
/** Separator of the compact lines in CSV/Excel cells (one line per field on screen). */
export const SGC_AUDIT_VALUE_CELL_SEPARATOR = '; ';

const MAX_DEPTH = 4;
const SENSITIVE_KEY = /(password|passwd|contrase(n|ñ)a|secret|token|^pin$|^otp$|api_?key|authorization|cookie|credential)/i;
const ABSENT = Symbol('absent');
type Parsed = unknown | typeof ABSENT;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Masks the values of keys that could hold a secret, at any depth. */
export function redactAuditValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactAuditValue);
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = SENSITIVE_KEY.test(k) ? SGC_AUDIT_VALUE_MASK : redactAuditValue(v);
  return out;
}

/** Stored JSON to a value (masked). Empty means "no value"; text that is not JSON is kept as text. */
function parse(raw: string | null | undefined): Parsed {
  if (raw === null || raw === undefined || raw.trim() === '') return ABSENT;
  try {
    return redactAuditValue(JSON.parse(raw));
  } catch {
    return raw;
  }
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** One value as short text. */
export function formatAuditValue(v: unknown): string {
  if (v === null || v === undefined) return '(vacío)';
  if (typeof v === 'string') return truncate(v === '' ? '""' : v, SGC_AUDIT_VALUE_MAX_CHARS);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return truncate(JSON.stringify(v), SGC_AUDIT_VALUE_MAX_CHARS);
}

/** Flattens nested objects to dotted paths ("a.b"); arrays and deep values are leaves. */
function flatten(value: unknown, prefix = '', depth = 0, out = new Map<string, unknown>()): Map<string, unknown> {
  if (isPlainObject(value) && depth < MAX_DEPTH && Object.keys(value).length > 0) {
    for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, depth + 1, out);
  } else {
    out.set(prefix, value);
  }
  return out;
}

function line(key: string, value: string): string {
  return key ? `${key}: ${value}` : value;
}

function cap(lines: string[]): string[] {
  if (lines.length <= SGC_AUDIT_VALUE_MAX_LINES) return lines;
  // The last visible line becomes the summary, so at least 2 fields are hidden.
  const rest = lines.length - (SGC_AUDIT_VALUE_MAX_LINES - 1);
  return [...lines.slice(0, SGC_AUDIT_VALUE_MAX_LINES - 1), `… y ${rest} campos más`];
}

export interface SgcAuditValueChanges {
  /** Lines of the old value (empty when there was no old value). */
  before: string[];
  /** Lines of the new value (empty when there is no new value). */
  after: string[];
}

/**
 * Compact diff of before_json and after_json.
 * - Both present: only the fields that changed ("field: old" / "field: new").
 * - Only one present (creation, deletion, event): all its fields.
 * - Neither: both empty.
 */
export function auditValueChanges(beforeRaw: string | null | undefined, afterRaw: string | null | undefined): SgcAuditValueChanges {
  const b = parse(beforeRaw);
  const a = parse(afterRaw);
  const fb = b === ABSENT ? null : flatten(b);
  const fa = a === ABSENT ? null : flatten(a);
  const all = (m: Map<string, unknown> | null) => (m ? cap([...m].map(([k, v]) => line(k, formatAuditValue(v)))) : []);
  if (!fb || !fa) return { before: all(fb), after: all(fa) };

  const keys = [...fb.keys(), ...[...fa.keys()].filter((k) => !fb.has(k))];
  const changed = keys.filter((k) => !fb.has(k) || !fa.has(k) || JSON.stringify(fb.get(k)) !== JSON.stringify(fa.get(k)));
  if (changed.length === 0) return { before: ['(sin cambios)'], after: ['(sin cambios)'] };
  return {
    before: cap(changed.map((k) => line(k, fb.has(k) ? formatAuditValue(fb.get(k)) : '(no existía)'))),
    after: cap(changed.map((k) => line(k, fa.has(k) ? formatAuditValue(fa.get(k)) : '(eliminado)'))),
  };
}

/** The full stored value (masked, compact JSON) for the detailed view and the export; null if absent. */
export function auditValueFullJson(raw: string | null | undefined): string | null {
  const v = parse(raw);
  if (v === ABSENT) return null;
  return truncate(typeof v === 'string' ? v : JSON.stringify(v), SGC_AUDIT_FULL_JSON_MAX_CHARS);
}

/** Indented JSON for the detailed view (text that is not JSON is returned as is). */
export function prettyAuditJson(json: string | null): string {
  if (json === null) return '';
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
}
