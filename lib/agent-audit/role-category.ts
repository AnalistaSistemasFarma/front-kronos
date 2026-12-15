/**
 * AGENT AUDIT → STAFF TYPE BY ROLE (requested by Nicolás Rivera, 2026-12-03, project 21 conv 165).
 *
 * Pure rules (no DB, no network):
 *   - Default classification of a job title (role) into one of four staff types.
 *   - Effective category = catalog override (specific company > '*' = every company) or the default rule.
 *   - Normalization of national ID / tax ID numbers to match SAP business partners (FederalTaxID) with the HR base.
 */

export const ROLE_CATEGORIES = ["office", "plant", "quality_lab", "field_sales"] as const;
export type RoleCategory = (typeof ROLE_CATEGORIES)[number];
/** Hires that could not be matched to a role in the HR base. */
export type HireCategory = RoleCategory | "unclassified";
export const HIRE_CATEGORIES: HireCategory[] = [...ROLE_CATEGORIES, "unclassified"];

/** UI labels (Spanish). */
export const ROLE_CATEGORY_LABELS: Record<HireCategory, string> = {
  office: "Administrativo",
  plant: "Planta",
  quality_lab: "Calidad y laboratorio",
  field_sales: "Comercial de campo",
  unclassified: "Sin clasificar",
};

/** Catalog rows whose company_key is this value apply to every company. */
export const ALL_COMPANIES_KEY = "*";

export const isRoleCategory = (v: unknown): v is RoleCategory => typeof v === "string" && (ROLE_CATEGORIES as readonly string[]).includes(v);

/** Upper case, no accents, only letters/digits separated by single spaces. */
export function normalizeRole(text: unknown): string {
  return String(text ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

const MANAGER_PREFIXES = ["GERENTE", "SUBGERENTE", "DIRECTOR", "JEFE", "COORDINADOR"];
const MANAGER_PLANT_WORDS = ["PRODUCCION", "PLANTA", "MANTENIMIENTO"];
const PLANT_WORDS = [
  "PRODUCCION",
  "FABRICACION",
  "AUTOCLAVE",
  "ALMACEN",
  "MANTENIMIENTO",
  "OPERARIO",
  "EMPAQUE",
  "ENVASE",
  "FINALES DE LINEA",
  "CONTROLES EN PROCESO",
  "SERVICIOS GENERALES",
  "TECNICO DE SERVICIOS",
  "CONDUCTOR",
  "BODEG",
  "MANUFACTURA",
  "PLANTA",
];
const QUALITY_WORDS = [
  "CALIDAD",
  "MICROBIOLOG",
  "VALIDACION",
  "ESTABILIDAD",
  "LABORATORIO",
  "CALIBRACION",
  "METROLOG",
  "INSPECTOR",
  "INVESTIGACION Y DESARROLLO",
  "REGULATORI",
  "FARMACOVIGILANCIA",
  "TECNOVIGILANCIA",
  "QUIMICA",
];
const FIELD_SALES_WORDS = [
  "REPRESENTANTE DE VENTAS",
  "ASESOR COMERCIAL",
  "VISITADOR",
  "EJECUTIVO DE VENTAS",
  "TRANSFERENCISTA",
  "PROMOCION",
  "INGENIERO BIOMEDICO",
  "ESPECIALISTA DE PRODUCTO",
];

/** Default staff type of a role (rule order matters: managers, plant, quality/lab, field sales, office). */
export function defaultRoleCategory(role: string): RoleCategory {
  const r = normalizeRole(role);
  const has = (words: string[]) => words.some((w) => r.includes(w));
  if (MANAGER_PREFIXES.some((p) => r === p || r.startsWith(`${p} `)) && !has(MANAGER_PLANT_WORDS)) return "office";
  if (has(PLANT_WORDS)) return "plant";
  if (has(QUALITY_WORDS)) return "quality_lab";
  if (has(FIELD_SALES_WORDS) || /\bKAM\b/.test(r)) return "field_sales";
  return "office";
}

export interface RoleOverride {
  companyKey: string;
  role: string;
  category: RoleCategory;
}

/** Lookup of catalog overrides: specific company first, then '*'. */
export class RoleCategoryResolver {
  private readonly map = new Map<string, RoleCategory>();

  constructor(overrides: RoleOverride[] = []) {
    for (const o of overrides) {
      if (!isRoleCategory(o.category)) continue;
      const role = normalizeRole(o.role);
      if (!role) continue;
      this.map.set(`${o.companyKey || ALL_COMPANIES_KEY}|${role}`, o.category);
    }
  }

  /** Effective category and where it comes from. */
  resolve(companyKey: string, role: string): { category: RoleCategory; source: "company" | "all" | "rule" } {
    const r = normalizeRole(role);
    const own = this.map.get(`${companyKey}|${r}`);
    if (own) return { category: own, source: "company" };
    const all = this.map.get(`${ALL_COMPANIES_KEY}|${r}`);
    if (all) return { category: all, source: "all" };
    return { category: defaultRoleCategory(r), source: "rule" };
  }

  category(companyKey: string, role: string): RoleCategory {
    return this.resolve(companyKey, role).category;
  }
}

/**
 * National ID / tax ID to a comparable key: no dots, spaces or hyphens; a trailing «-D» check digit (NIT) is
 * dropped; a short letter prefix (CC, NIT…) before the digits is dropped; leading zeros are dropped.
 * Returns '' when nothing usable remains.
 */
export function normalizeTaxId(raw: unknown): string {
  let t = String(raw ?? "")
    .toUpperCase()
    .trim();
  if (!t) return "";
  const dash = t.match(/^(.*\d)\s*-\s*\d$/);
  if (dash) t = dash[1];
  t = t.replace(/[^A-Z0-9]/g, "");
  const prefixed = t.match(/^[A-Z]{1,3}(\d{5,})$/);
  if (prefixed) t = prefixed[1];
  if (/^\d+$/.test(t)) t = t.replace(/^0+/, "");
  return t.length >= 5 ? t : "";
}

export interface RoleCategoryInput {
  companyKey: string;
  role: string;
  category: RoleCategory | null;
}

/** Strict validation of the catalog POST body: exactly these three fields, nothing else. */
export function parseRoleCategoryInput(body: unknown): { ok: true; value: RoleCategoryInput } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Cuerpo no válido." };
  const b = body as Record<string, unknown>;
  const extra = Object.keys(b).filter((k) => !["companyKey", "role", "category"].includes(k));
  if (extra.length) return { ok: false, error: "Campos no permitidos." };
  if (typeof b.companyKey !== "string" || !/^(\*|[A-Z0-9][A-Z0-9 ]{0,29})$/.test(b.companyKey)) return { ok: false, error: "Empresa no válida." };
  if (typeof b.role !== "string" || b.role.length > 200) return { ok: false, error: "Cargo no válido." };
  const role = normalizeRole(b.role);
  if (!role) return { ok: false, error: "Cargo no válido." };
  if (b.category !== null && !isRoleCategory(b.category)) return { ok: false, error: "Categoría no válida." };
  return { ok: true, value: { companyKey: b.companyKey, role, category: b.category as RoleCategory | null } };
}
