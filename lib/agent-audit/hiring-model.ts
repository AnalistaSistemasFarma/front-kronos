/**
 * AUDITORÍA DE AGENTES → CONTRATACIÓN DEL GRUPO VS IA (Nicolás Rivera, 2026-11-30, project 21 conv 165).
 *
 * Pure rules (no DB, no network):
 *   - Monthly hires per company = SAP B1 business partners of the EMPLOYEE group created that month
 *     (CreateDate), leaving out the days of each company's initial load into SAP.
 *   - Cumulative lines: hires since the start month, AI agents (fleet history constant + catalog in the DB)
 *     and people who work with agents (first message to an agent).
 *   - Coverage per company (HR base vs people with an agent) and roles with 2+ people. Roles held by a single
 *     person are NEVER listed (they identify the person): they are folded into one total per company.
 */
import { companyKey } from "./adoption-model";

/** First month of the monthly chart. */
export const HIRING_START_MONTH = "2025-01";

export interface HiringCompany {
  key: string;
  label: string;
  /** SAP B1 business partner group of the company's employees. */
  groupCode: number;
}

/** Employee BP group per company (SAP B1 OCRG). */
export const HIRING_COMPANIES: HiringCompany[] = [
  { key: "FARMALOGICA", label: "Farmalógica", groupCode: 112 },
  { key: "RYAN", label: "Ryan", groupCode: 106 },
  { key: "GSS", label: "GSS", groupCode: 103 },
  { key: "OLP", label: "OLP", groupCode: 103 },
  { key: "KELAB", label: "Kelab", groupCode: 102 },
  { key: "ABAMIA", label: "Abamia", groupCode: 102 },
  { key: "MEDITRACK", label: "Meditrack", groupCode: 107 },
];

/** Days when a company loaded its whole workforce into SAP at go-live: those rows are not hires. */
export const INITIAL_LOAD_DAYS: Record<string, string[]> = {
  RYAN: ["2022-01-25"],
  GSS: ["2026-03-05", "2026-03-06"],
  OLP: ["2025-11-13"],
  KELAB: ["2026-06-04"],
  ABAMIA: ["2025-05-24"],
};

/**
 * Cumulative AI agents per month BEFORE the agent catalog existed in the DB (dbo.agent.created_at starts in
 * Sep 2026): approximate creation dates of the Telegram fleet. Shown as «aproximado (flota)».
 */
export const FLEET_AGENTS_CUMULATIVE: Record<string, number> = {
  "2026-04": 11,
  "2026-05": 21,
  "2026-06": 26,
  "2026-07": 32,
  "2026-08": 35,
  "2026-09": 49,
  "2026-10": 54,
  "2026-11": 66,
};

/* ----------------------------------------------------------------- months */

export const monthOf = (d: Date | string): string =>
  typeof d === "string" ? d.slice(0, 7) : `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/** Every month from `from` to `to` (YYYY-MM, both inclusive). */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  for (let cur = from; cur <= to; ) {
    out.push(cur);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    cur = `${y}-${String(m).padStart(2, "0")}`;
  }
  return out;
}

/* ------------------------------------------------------------------ hires */

/**
 * Hires per month of one company from the CreateDate of its employee business partners. Initial-load days
 * and months before `fromMonth` are left out.
 */
export function hiresByMonth(createDates: string[], key: string, fromMonth = HIRING_START_MONTH): Record<string, number> {
  const excluded = new Set(INITIAL_LOAD_DAYS[key] ?? []);
  const out: Record<string, number> = {};
  for (const raw of createDates) {
    const d = String(raw ?? "").slice(0, 10);
    if (d.length !== 10 || excluded.has(d)) continue;
    const month = d.slice(0, 7);
    if (month < fromMonth) continue;
    out[month] = (out[month] ?? 0) + 1;
  }
  return out;
}

/** Cumulative count, per month, of events (ISO dates) up to the end of each month. Earlier events count. */
export function cumulativeByMonth(months: string[], dates: string[]): number[] {
  const sorted = dates.map((d) => monthOf(d)).sort();
  let i = 0;
  return months.map((m) => {
    while (i < sorted.length && sorted[i] <= m) i += 1;
    return i;
  });
}

/**
 * Cumulative agents per month: the fleet constant (carried forward) until the DB catalog has data; from the
 * first month with DB data, max(constant, DB count). Months before the fleet started are null.
 * `approx` is true when the value comes from the constant.
 */
export function agentsCumulative(
  months: string[],
  dbCreatedAt: string[],
  fleet: Record<string, number> = FLEET_AGENTS_CUMULATIVE,
): { value: number | null; approx: boolean }[] {
  const db = cumulativeByMonth(months, dbCreatedAt);
  const firstDbMonth = dbCreatedAt.length ? dbCreatedAt.map((d) => monthOf(d)).sort()[0] : null;
  const fleetMonths = Object.keys(fleet).sort();
  return months.map((m, i) => {
    const lastFleet = [...fleetMonths].reverse().find((f) => f <= m);
    const fleetValue = lastFleet ? fleet[lastFleet] : null;
    const hasDb = firstDbMonth !== null && firstDbMonth <= m;
    if (!hasDb) return { value: fleetValue, approx: fleetValue !== null };
    if (fleetValue === null || db[i] >= fleetValue) return { value: db[i], approx: false };
    return { value: fleetValue, approx: true };
  });
}

export interface MonthPoint {
  month: string;
  /** Hires per company key (null = no SAP data for that company). */
  hires: Record<string, number | null>;
  totalHires: number;
  cumulativeHires: number;
  cumulativeAgents: number | null;
  agentsApprox: boolean;
  cumulativePeopleAi: number;
}

export function buildMonthlySeries(
  months: string[],
  hires: Record<string, Record<string, number> | null>,
  agentDates: string[],
  firstUseDates: string[],
): MonthPoint[] {
  const agents = agentsCumulative(months, agentDates);
  const people = cumulativeByMonth(months, firstUseDates);
  let running = 0;
  return months.map((month, i) => {
    const row: Record<string, number | null> = {};
    let total = 0;
    for (const [key, byMonth] of Object.entries(hires)) {
      row[key] = byMonth ? byMonth[month] ?? 0 : null;
      total += row[key] ?? 0;
    }
    running += total;
    return {
      month,
      hires: row,
      totalHires: total,
      cumulativeHires: running,
      cumulativeAgents: agents[i].value,
      agentsApprox: agents[i].approx,
      cumulativePeopleAi: people[i],
    };
  });
}

/* --------------------------------------------------------------- coverage */

export interface BasePerson {
  empresa: string;
  area: string;
  cargo: string;
  correo: string;
}

const email = (v: unknown) => String(v ?? "").trim().toLowerCase();
const norm = (t: unknown) =>
  String(t ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();

export interface CoverageRow {
  companyKey: string;
  people: number;
  withAgent: number;
}

/**
 * People in the HR base vs people with an agent assigned, per company (matched by corporate e-mail).
 * `outsideBase` = people with an agent whose e-mail is not in the base.
 */
export function coverageByCompany(base: BasePerson[], agentEmails: Set<string>): { rows: CoverageRow[]; outsideBase: number } {
  const map = new Map<string, CoverageRow>();
  const inBase = new Set<string>();
  for (const p of base) {
    const key = companyKey(p.empresa) || "SIN EMPRESA";
    const row = map.get(key) ?? { companyKey: key, people: 0, withAgent: 0 };
    row.people += 1;
    const e = email(p.correo);
    if (e) inBase.add(e);
    if (e && agentEmails.has(e)) row.withAgent += 1;
    map.set(key, row);
  }
  const outsideBase = [...agentEmails].filter((e) => !inBase.has(e)).length;
  return { rows: [...map.values()].sort((a, b) => b.people - a.people), outsideBase };
}

/* ------------------------------------------------------------------ roles */

/** Words that mark plant/field roles (production, maintenance, labs, field sales…). Checked on area and role. */
export const OPERATIONAL_KEYWORDS = [
  "PRODUCCION",
  "MANTENIMIENTO",
  "MICROBIOLOGIA",
  "INSPECCION",
  "INSPECTOR",
  "OPERARIO",
  "OPERADOR",
  "PLANTA",
  "ENVASE",
  "EMPAQUE",
  "ACONDICIONAMIENTO",
  "VISITADOR",
  "REPRESENTANTE DE VENTAS",
  "ASESOR COMERCIAL",
  "VENDEDOR",
  "CONDUCTOR",
  "MENSAJERO",
  "SERVICIOS GENERALES",
  "ASEO",
];

export function isOperationalRole(area: string, role: string): boolean {
  const text = ` ${norm(area)} | ${norm(role)} `;
  return OPERATIONAL_KEYWORDS.some((k) => text.includes(k));
}

export interface RoleRow {
  companyKey: string;
  area: string;
  role: string;
  people: number;
  withAgent: number;
  usingAi: number;
  operational: boolean;
}

export interface SingleRoleTotals {
  companyKey: string;
  roles: number;
  withAgent: number;
  usingAi: number;
}

/**
 * Roles (company · area · role) with 2+ people: office roles first, then by uncovered people. Roles held by one
 * person are only returned as totals per company (never listed). No names leave this function.
 */
export function roleOpportunities(
  base: BasePerson[],
  agentEmails: Set<string>,
  aiEmails: Set<string>,
): { roles: RoleRow[]; singles: SingleRoleTotals[] } {
  const map = new Map<string, RoleRow>();
  for (const p of base) {
    const key = companyKey(p.empresa) || "SIN EMPRESA";
    const area = norm(p.area) || "SIN AREA";
    const role = norm(p.cargo);
    if (!role) continue;
    const id = `${key}|${area}|${role}`;
    const row = map.get(id) ?? { companyKey: key, area, role, people: 0, withAgent: 0, usingAi: 0, operational: isOperationalRole(area, role) };
    const e = email(p.correo);
    row.people += 1;
    if (e && agentEmails.has(e)) row.withAgent += 1;
    if (e && aiEmails.has(e)) row.usingAi += 1;
    map.set(id, row);
  }
  const roles: RoleRow[] = [];
  const singles = new Map<string, SingleRoleTotals>();
  for (const r of map.values()) {
    if (r.people >= 2) {
      roles.push(r);
      continue;
    }
    const s = singles.get(r.companyKey) ?? { companyKey: r.companyKey, roles: 0, withAgent: 0, usingAi: 0 };
    s.roles += 1;
    s.withAgent += r.withAgent;
    s.usingAi += r.usingAi;
    singles.set(r.companyKey, s);
  }
  roles.sort(
    (a, b) =>
      Number(a.operational) - Number(b.operational) ||
      b.people - b.withAgent - (a.people - a.withAgent) ||
      b.people - a.people ||
      a.companyKey.localeCompare(b.companyKey) ||
      a.role.localeCompare(b.role),
  );
  return { roles, singles: [...singles.values()].sort((a, b) => b.roles - a.roles) };
}
