import "server-only";
import { sql, withMssqlPool } from "../mssqlPool";
import { prisma } from "../prisma";
import { sapGetAll, sapLogin, sapLogout } from "../sap/serviceLayer";
import type { AuditScope } from "../chat/audit-access";
import { leerBasePersonal } from "../portal/base-personal";
import { companyKey } from "./adoption-model";
import {
  HIRING_COMPANIES,
  HIRING_START_MONTH,
  buildMonthlySeries,
  coverageByCompany,
  hiresByMonth,
  monthOf,
  monthRange,
  roleOpportunities,
  type CoverageRow,
  type MonthPoint,
  type RoleRow,
  type SingleRoleTotals,
} from "./hiring-model";

/**
 * AUDITORÍA DE AGENTES → CONTRATACIÓN DEL GRUPO VS IA (Nicolás Rivera, 2026-11-30). ALL READ-ONLY.
 *
 * Sources:
 *   - SAP B1 Service Layer of each company (the active row of dbo.sap_endpoints, same as the other SAP readers):
 *     only Login, GET BusinessPartners (employee group, CreateDate) and Logout. A company whose SAP fails is shown
 *     as «sin datos» without breaking the rest.
 *   - KRONOSDB: dbo.agent (catalog), agent → subprocess_user_company → company_user → [user] (people with an
 *     agent), chat_message (first message to an agent; AI use in the last 60 days).
 *   - HR «BASE PERSONAL» (lib/portal/base-personal.ts) for coverage and roles.
 */

const TTL_MS = 6 * 60 * 60_000;
const AI_RECENT_DAYS = 60;

interface RawHiring {
  hires: Record<string, Record<string, number> | null>;
  agentDates: string[];
  firstUse: { date: string; companies: number[] }[];
  agentPeople: { email: string; companies: number[] }[];
  aiRecent: { email: string; companies: number[] }[];
  companies: { id: number; key: string }[];
  base: { empresa: string; area: string; cargo: string; correo: string }[] | null;
  loadedAt: number;
}

let cache: RawHiring | null = null;
let inflight: Promise<RawHiring> | null = null;

const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").slice(0, 10));
const ids = (v: unknown) =>
  String(v ?? "")
    .split(",")
    .map((x) => Number(x))
    .filter((x) => Number.isInteger(x) && x > 0);

/** Employee business partners created since the start month, per company key. null = SAP not available. */
async function readSapHires(companies: { id: number; key: string }[]): Promise<RawHiring["hires"]> {
  const out: RawHiring["hires"] = {};
  await Promise.all(
    HIRING_COMPANIES.map(async (hc) => {
      out[hc.key] = null;
      const company = companies.find((c) => c.key === hc.key);
      if (!company) return;
      try {
        const endpoints = await prisma.sap_endpoints.findMany({ where: { id_company: company.id } });
        const ep = endpoints.find((e) => e.is_active) ?? null;
        if (!ep?.base_url) return;
        const session = await sapLogin({ baseUrl: ep.base_url, username: ep.username ?? "", password: ep.password ?? "", companyDB: ep.client ?? "" });
        try {
          const filter = encodeURIComponent(`GroupCode eq ${hc.groupCode} and CreateDate ge '${HIRING_START_MONTH}-01'`);
          const rows = await sapGetAll<{ CreateDate?: string }>(session, `BusinessPartners?$filter=${filter}&$select=CreateDate`, { cap: 5000 });
          out[hc.key] = hiresByMonth(rows.map((r) => String(r.CreateDate ?? "")), hc.key);
        } finally {
          await sapLogout(session).catch(() => undefined);
        }
      } catch (e) {
        console.warn(`[auditoria/contratacion] SAP ${hc.key}:`, (e as Error).message);
      }
    }),
  );
  return out;
}

async function readKronos() {
  const r = await withMssqlPool((pool) =>
    pool
      .request()
      .input("days", sql.Int, AI_RECENT_DAYS)
      .query(`
        -- SQL Server 2016: no STRING_AGG.
        SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
        SELECT a.created_at FROM dbo.agent a WHERE a.is_active = 1 AND a.created_at IS NOT NULL;

        SELECT f.first_at,
               STUFF((SELECT ',' + CAST(cu.id_company AS varchar(12)) FROM dbo.company_user cu WHERE cu.id_user = f.id_user FOR XML PATH('')), 1, 1, '') AS companies
        FROM (
          SELECT m.id_user_author AS id_user, MIN(m.created_at) AS first_at
          FROM dbo.chat_message m
          JOIN dbo.chat_conversation c ON c.id = m.id_conversation
          WHERE m.role = 'user' AND m.event_type IS NULL AND m.id_user_author IS NOT NULL
            AND c.kind IN ('direct', 'group', 'project')
          GROUP BY m.id_user_author
        ) f;

        SELECT DISTINCT LOWER(LTRIM(RTRIM(u.email))) AS email, cu.id_company
        FROM dbo.agent a
        JOIN dbo.subprocess_user_company suc ON suc.id_subprocess = a.id_subprocess
        JOIN dbo.company_user cu ON cu.id_company_user = suc.id_company_user
        JOIN dbo.[user] u ON u.id = cu.id_user
        WHERE a.is_active = 1 AND u.isActive = 1 AND u.email IS NOT NULL;

        SELECT DISTINCT LOWER(LTRIM(RTRIM(u.email))) AS email, cu.id_company
        FROM dbo.chat_message m
        JOIN dbo.chat_conversation c ON c.id = m.id_conversation
        JOIN dbo.[user] u ON u.id = m.id_user_author
        LEFT JOIN dbo.company_user cu ON cu.id_user = u.id
        WHERE m.role = 'user' AND m.event_type IS NULL AND c.kind IN ('direct', 'group', 'project')
          AND m.created_at >= DATEADD(day, -@days, SYSUTCDATETIME()) AND u.email IS NOT NULL;

        SELECT id_company, RTRIM(company) AS company FROM dbo.company WHERE company <> 'PRUEBAS';
      `),
  );
  const [a, f, ap, ai, c] = r.recordsets as unknown as Record<string, unknown>[][];
  const groupByEmail = (rows: Record<string, unknown>[]) => {
    const m = new Map<string, number[]>();
    for (const x of rows) {
      const e = String(x.email ?? "");
      if (!e) continue;
      const list = m.get(e) ?? [];
      if (x.id_company !== null && x.id_company !== undefined) list.push(Number(x.id_company));
      m.set(e, list);
    }
    return [...m.entries()].map(([email, companies]) => ({ email, companies }));
  };
  return {
    agentDates: a.map((x) => day(x.created_at)),
    firstUse: f.map((x) => ({ date: day(x.first_at), companies: ids(x.companies) })),
    agentPeople: groupByEmail(ap),
    aiRecent: groupByEmail(ai),
    companies: c.map((x) => ({ id: Number(x.id_company), key: companyKey(String(x.company)) })),
  };
}

async function load(force: boolean): Promise<RawHiring> {
  if (!force && cache && Date.now() - cache.loadedAt < TTL_MS) return cache;
  if (inflight) return inflight;
  inflight = (async () => {
    const [kronos, base] = await Promise.all([
      readKronos(),
      leerBasePersonal().catch((e) => {
        console.warn("[auditoria/contratacion] BASE PERSONAL:", (e as Error).message);
        return null;
      }),
    ]);
    const hires = await readSapHires(kronos.companies);
    cache = { ...kronos, hires, base, loadedAt: Date.now() };
    return cache;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

export interface HiringDto {
  generatedAt: string;
  startMonth: string;
  companies: { key: string; label: string; sapAvailable: boolean }[];
  series: MonthPoint[];
  coverage: { rows: CoverageRow[]; outsideBase: number; total: { people: number; withAgent: number } } | null;
  roles: RoleRow[];
  singleRoles: SingleRoleTotals[];
  aiRecentDays: number;
}

export async function readHiring(scope: AuditScope, companyId: number | null, force = false): Promise<HiringDto> {
  const raw = await load(force);
  const allowedIds = raw.companies.filter((c) => scope.all || scope.companyIds.includes(c.id)).map((c) => c.id);
  const ids = companyId !== null && allowedIds.includes(companyId) ? [companyId] : allowedIds;
  const keys = new Set(raw.companies.filter((c) => ids.includes(c.id)).map((c) => c.key));
  const inScope = (companies: number[]) => companies.some((c) => ids.includes(c));

  const hiring = HIRING_COMPANIES.filter((c) => keys.has(c.key));
  const months = monthRange(HIRING_START_MONTH, monthOf(new Date()));
  const series = buildMonthlySeries(
    months,
    Object.fromEntries(hiring.map((c) => [c.key, raw.hires[c.key] ?? null])),
    raw.agentDates,
    raw.firstUse.filter((u) => inScope(u.companies)).map((u) => u.date),
  );

  const agentEmails = new Set(raw.agentPeople.filter((p) => inScope(p.companies)).map((p) => p.email));
  const aiEmails = new Set(raw.aiRecent.filter((p) => inScope(p.companies)).map((p) => p.email));
  const base = raw.base?.filter((p) => keys.has(companyKey(p.empresa))) ?? null;
  const cov = base ? coverageByCompany(base, agentEmails) : null;
  const roles = base ? roleOpportunities(base, agentEmails, aiEmails) : { roles: [], singles: [] };

  return {
    generatedAt: new Date(raw.loadedAt).toISOString(),
    startMonth: HIRING_START_MONTH,
    companies: hiring.map((c) => ({ key: c.key, label: c.label, sapAvailable: raw.hires[c.key] != null })),
    series,
    coverage: cov
      ? {
          ...cov,
          total: { people: cov.rows.reduce((s, r) => s + r.people, 0), withAgent: cov.rows.reduce((s, r) => s + r.withAgent, 0) },
        }
      : null,
    roles: roles.roles,
    singleRoles: roles.singles,
    aiRecentDays: AI_RECENT_DAYS,
  };
}
