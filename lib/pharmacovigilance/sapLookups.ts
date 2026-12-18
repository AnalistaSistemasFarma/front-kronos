import { odataString } from '../purchases/drafts';
import { getCompanyCustomFields } from '../articles/fields';

/**
 * SAP lookups of the PUBLIC pharmacovigilance form (no login). Pure: builds the OData paths and
 * projects the rows. Only what a reporter needs leaves the server: product name, code and
 * regulatory data, lots of the chosen product, and institution name and city.
 * Never prices, stock, balances, internal card codes, tax ids or phones: customers can be natural
 * persons, whose tax id is their national id (personal data that must not leave to an anonymous form).
 */

export const LOOKUP_MIN_CHARS = 3;
export const LOOKUP_MAX_RESULTS = 10;
export const LOOKUP_MAX_QUERY = 60;
export const BATCH_MAX_RESULTS = 30;

export type LookupKind = 'item' | 'batch' | 'institution';

export interface ItemOption {
  code: string;
  name: string;
  sanitaryRegistration: string;
  strength: string;
  route: string;
  dosageForm: string;
  presentation: string;
  activeIngredient: string;
}

export interface BatchOption {
  batch: string;
  expirationDate: string;
}

export interface InstitutionOption {
  name: string;
  city: string;
}

/** Item UDFs per company, resolved from the shared article field map (lib/articles/fields.ts). */
export interface ItemUdfs {
  sanitaryRegistration?: string;
  strength?: string;
  route?: string;
  dosageForm?: string;
  presentation?: string;
  activeIngredient?: string;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();

const UDF_LABELS: Array<[keyof ItemUdfs, string[]]> = [
  ['sanitaryRegistration', ['registro sanitario']],
  ['strength', ['concentracion']],
  ['route', ['via de administracion']],
  ['dosageForm', ['forma farmaceutica']],
  ['presentation', ['presentacion comercial']],
  ['activeIngredient', ['principio activo', 'composicion']],
];

export function itemUdfsFor(companyName: string): ItemUdfs {
  const fields = getCompanyCustomFields(companyName);
  const out: ItemUdfs = {};
  for (const [key, labels] of UDF_LABELS) {
    for (const label of labels) {
      const f = fields.find((x) => fold(x.label) === label);
      if (f && /^U_[A-Za-z0-9_]+$/.test(f.field)) {
        out[key] = f.field;
        break;
      }
    }
  }
  return out;
}

/** Trimmed, length-capped query; null when too short to search. */
export function cleanQuery(raw: unknown): string | null {
  const q = String(raw ?? '')
    // Only letters, digits and a few separators reach the OData URL (it is not URL-encoded).
    .replace(/[^\p{L}\p{N} .,\-/()]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LOOKUP_MAX_QUERY);
  return q.length >= LOOKUP_MIN_CHARS ? q : null;
}

/**
 * Client IP for the public lookup rate limit: the LAST entry of X-Forwarded-For, the one the IIS (ARR)
 * proxy writes. The first entries come from the caller and can be forged to dodge the limit.
 */
export function proxyClientIp(forwardedFor: string | null): string | null {
  const entries = String(forwardedFor ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const last = entries[entries.length - 1];
  if (!last) return null;
  if (last.startsWith('[')) {
    const end = last.indexOf(']');
    return end > 1 ? last.slice(1, end).slice(0, 64) : null;
  }
  const parts = last.split(':');
  const ip = parts.length === 2 && /^\d+$/.test(parts[1]) ? parts[0] : last;
  return ip.slice(0, 64);
}

/** Item codes as SAP uses them; anything else is rejected. */
export function cleanItemCode(raw: unknown): string | null {
  const code = String(raw ?? '').trim();
  return /^[A-Za-z0-9._-]{1,50}$/.test(code) ? code : null;
}

/** SAP (HANA) filters are case-sensitive: try the text as typed, upper case and capitalized. */
export function caseVariants(q: string): string[] {
  const lower = q.toLowerCase();
  const title = lower.replace(/(^|\s)(\p{L})/gu, (_m, sp: string, ch: string) => sp + ch.toUpperCase());
  return [...new Set([q, q.toUpperCase(), title, lower])];
}

function containsAny(field: string, q: string): string {
  return caseVariants(q)
    .map((v) => `contains(${field},${odataString(v)})`)
    .join(' or ');
}

export function itemSearchPath(q: string, udfs: ItemUdfs): string {
  const select = ['ItemCode', 'ItemName', ...Object.values(udfs).filter(Boolean)].join(',');
  const filter = `(${containsAny('ItemName', q)} or contains(ItemCode,${odataString(q.toUpperCase())})) and Frozen eq 'tNO' and SalesItem eq 'tYES'`;
  return `Items?$select=${select}&$filter=${filter}&$orderby=ItemName&$top=${LOOKUP_MAX_RESULTS}`;
}

export function batchSearchPath(itemCode: string): string {
  return `BatchNumberDetails?$select=Batch,ExpirationDate&$filter=ItemCode eq ${odataString(itemCode)}&$orderby=ExpirationDate desc&$top=${BATCH_MAX_RESULTS}`;
}

export function institutionSearchPath(q: string): string {
  const filter = `(${containsAny('CardName', q)}) and CardType eq 'cCustomer' and Valid eq 'tYES'`;
  return `BusinessPartners?$select=CardName,City&$filter=${filter}&$orderby=CardName&$top=${LOOKUP_MAX_RESULTS}`;
}

const s = (v: unknown) => (v == null ? '' : String(v).trim());
const rowsOf = (data: unknown) => ((data as { value?: Record<string, unknown>[] } | null)?.value ?? []);

export function mapItems(data: unknown, udfs: ItemUdfs): ItemOption[] {
  const udf = (r: Record<string, unknown>, k: keyof ItemUdfs) => (udfs[k] ? s(r[udfs[k] as string]) : '');
  return rowsOf(data).map((r) => ({
    code: s(r.ItemCode),
    name: s(r.ItemName),
    sanitaryRegistration: udf(r, 'sanitaryRegistration'),
    strength: udf(r, 'strength'),
    route: udf(r, 'route'),
    dosageForm: udf(r, 'dosageForm'),
    presentation: udf(r, 'presentation'),
    activeIngredient: udf(r, 'activeIngredient'),
  }));
}

export function mapBatches(data: unknown): BatchOption[] {
  const seen = new Set<string>();
  const out: BatchOption[] = [];
  for (const r of rowsOf(data)) {
    const batch = s(r.Batch);
    if (!batch || seen.has(batch)) continue;
    seen.add(batch);
    out.push({ batch, expirationDate: s(r.ExpirationDate).slice(0, 10) });
  }
  return out;
}

export function mapInstitutions(data: unknown): InstitutionOption[] {
  return rowsOf(data).map((r) => ({
    name: s(r.CardName),
    city: s(r.City),
  }));
}

/** Text written in the «Institución» answer when the reporter picks a SAP institution. */
export function institutionAnswer(i: InstitutionOption): string {
  return [i.name, i.city].filter(Boolean).join(' · ');
}

/** Best option of a select whose label matches the SAP route (e.g. «ORAL» → «Oral»). */
export function matchOption<T extends { option_label: string }>(options: T[], sapValue: string): T | null {
  const target = fold(sapValue);
  if (!target) return null;
  return (
    options.find((o) => fold(o.option_label) === target) ??
    options.find((o) => fold(o.option_label).includes(target) || target.includes(fold(o.option_label))) ??
    null
  );
}
