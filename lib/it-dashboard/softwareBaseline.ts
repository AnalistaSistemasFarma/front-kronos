import { SOFTWARE_CATEGORIES, type SoftwareCategory } from './software';

/**
 * Dashboard TI - «Línea Base» button of Software (2026-12-23, Cristian Baldion): reference
 * list of the software to install, in two sections (table it_software_baseline). Records are
 * typed by hand or copied from the software registered for each company; the copy is
 * independent, so editing or deleting it never changes the original. Pure helpers.
 */

export const BASELINE_SECTIONS = [
  { value: 'baseline', label: 'Línea Base' },
  { value: 'specialized', label: 'Software Especializado' },
] as const;
export type BaselineSection = (typeof BASELINE_SECTIONS)[number]['value'];
export const isBaselineSection = (v: unknown): v is BaselineSection => BASELINE_SECTIONS.some((s) => s.value === v);

export const BASELINE_LIMITS = { name: 300, provider: 100, version: 100, notes: 500 } as const;
/** Max records copied in one import. */
export const MAX_BASELINE_IMPORT = 200;

export interface BaselineInput {
  section: BaselineSection;
  /** Null: applies to every company. */
  companyId: number | null;
  name: string;
  provider: string;
  version: string;
  category: SoftwareCategory | '';
  notes: string;
}

export interface BaselineItem extends BaselineInput {
  id: number;
  company: string;
}

const asText = (v: unknown) => (v == null ? '' : String(v).trim());

export function validateBaselineInput(body: unknown): { ok: true; value: BaselineInput } | { ok: false; error: string } {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (!isBaselineSection(src.section)) return { ok: false, error: 'Elija la sección.' };
  const rawCompany = asText(src.companyId);
  const companyId = rawCompany ? Number(rawCompany) : null;
  if (companyId != null && (!Number.isSafeInteger(companyId) || companyId <= 0)) return { ok: false, error: 'Empresa no válida.' };
  const name = asText(src.name);
  if (!name) return { ok: false, error: 'Escriba el nombre del software.' };
  const category = asText(src.category);
  if (category && !SOFTWARE_CATEGORIES.some((c) => c.value === category)) return { ok: false, error: 'Categoría no válida.' };
  const value: BaselineInput = {
    section: src.section,
    companyId,
    name,
    provider: asText(src.provider),
    version: asText(src.version),
    category: category as SoftwareCategory | '',
    notes: asText(src.notes),
  };
  for (const [key, label] of [['name', 'El nombre'], ['provider', 'El proveedor'], ['version', 'La versión'], ['notes', 'Las observaciones']] as const) {
    if (value[key].length > BASELINE_LIMITS[key]) return { ok: false, error: `${label}: máximo ${BASELINE_LIMITS[key]} caracteres.` };
  }
  return { ok: true, value };
}

/** Ids of the records to import: positive, unique and at most MAX_BASELINE_IMPORT. Null when not valid. */
export function parseImportIds(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const ids = [...new Set(value.map(Number))];
  if (!ids.length || ids.length > MAX_BASELINE_IMPORT || ids.some((n) => !Number.isSafeInteger(n) || n <= 0)) return null;
  return ids;
}

type Identity = { section: BaselineSection; companyId: number | null; name: string };

/** Same section, company and name (ignoring case and accents, like the database) is the same record. */
export const baselineKey = (v: Identity) =>
  `${v.section}|${v.companyId ?? 0}|${v.name.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()}`;

type SourceSoftware = { kind: string; companyId: number | null; description: string; provider: string; version: string; category: SoftwareCategory | '' };

/** Copies of the registered software for a section, leaving out what is already there and what is not software. */
export function toImport(source: SourceSoftware[], existing: Identity[], section: BaselineSection): BaselineInput[] {
  const seen = new Set(existing.map(baselineKey));
  const out: BaselineInput[] = [];
  for (const s of source) {
    if (s.kind !== 'software') continue;
    const item: BaselineInput = {
      section,
      companyId: s.companyId,
      name: s.description,
      provider: s.provider,
      version: s.version,
      category: s.category,
      notes: '',
    };
    const key = baselineKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
