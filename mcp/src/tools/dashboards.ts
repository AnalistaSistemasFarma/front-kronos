/**
 * "Mis tableros" tools (pilot 2026-12-10, Nicolás Rivera, SynerLink conv 6 msgs 1698–1712).
 *
 *   dashboard_sources_list (READ)  — data sources the OWNER may use, with their parameters.
 *   dashboard_get (READ)           — current definition and recent versions of a page the
 *                                    OWNER owns, so an agent can edit it ("Editar con IA", 2026-12-10).
 *   dashboard_save (WRITE, narrow) — validates a page definition against the component allowlist
 *                                    AND the sources the OWNER may use, then saves it as a PRIVATE
 *                                    page of the owner (generated_page + version + sources) and audits it.
 *
 * The agent never chooses whose data is shown: a page only stores the definition; the app reads the
 * data live with the identity of whoever opens the page. Sharing is not possible from here (the owner
 * asks for it in SynerLink, which creates a request).
 *
 * WHO (2026-12-15): the owner is the AUTHOR of the chat message the agent is answering
 * (conversation_id + message_id, verified by resolverTurnoProyectos exactly like the project tools and
 * kronos_create_sales_offer_draft). The model never types whose dashboard it touches.
 *
 * WHICH KEYS (2026-12-15): by default every key with an agentCode gets the three tools (dashboard_save
 * only when the client may write; see withDefaultDashboardTools in src/auth.ts), plus the historic
 * unrestricted file keys (their agent code falls back to the key name). MCP_DASHBOARD_TOOLS_DEFAULT=off
 * turns the default off; then only keys that list them explicitly (with agentCode) get them.
 * The owner must be an active user with the "Mis tableros" subprocess and a company inside the key scope.
 * Rejections explain in Spanish what is missing (subprocess, company, or the access rule of a source).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AuditLogger } from '../audit.js';
import type { AuthScope } from '../auth.js';
import { Prisma, queryReadOnly } from '../db.js';
import { executeWrite } from '../write.js';
import {
  allowedSources,
  checkPageDefinition,
  cleanTitle,
  PAGE_LIBRARY_VERSION,
  PAGE_POLICY,
  pageGuide,
  SOURCE_MODELS,
  SOURCE_PARAMS_HELP,
  THEME_KEYS,
  checkThemeKey,
  type AccessRuleRow,
  type CatalogRow,
  type OwnerFacts,
  ruleMatches,
  SOURCE_PARAMS,
  explainSourceDenial,
  type AccessNames,
  type SourceDenial,
} from './dashboardsPolicy.js';
import { codigoAgente, ProyectosRechazo } from '../proyectos/nucleo.js';
import { resolverTurnoProyectos } from '../proyectos/turno.js';
import { dashboardToolsDefaultOn, DASHBOARD_TOOL_NAMES } from '../auth.js';
import { estimateLoad, loadAdvice, type CostNode, type CostSource, type LoadEstimate, type LoadStat } from './dashboardLoadCost.js';
import { buildCatalogPolicy, type CatalogFieldRow, type CatalogRuleRow, type CatalogSourcePolicy, type CatalogSourceRow } from './dataCatalogPolicy.js';

export const DASHBOARD_TOOLS = DASHBOARD_TOOL_NAMES;
export const MY_DASHBOARDS_URL = '/process/my-dashboards';

/** Resolves the person of the chat turn (injectable for tests). */
export type TurnResolver = (scope: AuthScope, idConversation: number, idMessage: number) => Promise<{ concesion: { idUser: string } }>;

interface Ctx {
  scope: AuthScope;
  audit: AuditLogger;
  resolveTurn?: TurnResolver;
}

/**
 * Is a dashboard tool registered for this key? Restricted keys: listed in allowedTools (explicitly or by
 * the default grant) and with agentCode. Unrestricted historic file keys: by the default switch, when the
 * key names an agent (agentCode or its name).
 */
export function dashboardToolEnabled(scope: AuthScope, tool: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (scope.allowedTools) return scope.allowedTools.includes(tool) && Boolean(scope.agentCode);
  return dashboardToolsDefaultOn(env) && Boolean(codigoAgente(scope));
}

export class DashboardRejection extends Error {}

interface Owner {
  id: string;
  email: string;
  name: string | null;
  facts: OwnerFacts;
  /** Company names (company_user): the brand themes the owner may choose. */
  companyNames: string[];
}

/**
 * Resolves the owner (by user id, from the verified chat turn) and checks: active, a company inside the
 * key scope and the "Mis tableros" subprocess.
 */
export async function resolveOwner(scope: AuthScope, userId: string): Promise<Owner> {
  const id = String(userId ?? '').trim();
  if (!id) throw new DashboardRejection('no pude identificar a la persona que le escribe');
  const users = await queryReadOnly<{ id: string; email: string; name: string | null; role: string | null; isActive: boolean | null }>(
    Prisma.sql`SELECT TOP 1 id, email, name, role, isActive FROM [user] WHERE id = ${id}`
  );
  const u = users[0];
  if (!u || u.isActive === false) throw new DashboardRejection('la persona que le escribe no existe o está inactiva en SynerLink');
  const [companies, departments, subprocesses] = await Promise.all([
    queryReadOnly<{ id_company: number; company: string }>(Prisma.sql`
      SELECT cu.id_company, c.company FROM company_user cu INNER JOIN company c ON c.id_company = cu.id_company WHERE cu.id_user = ${u.id}`),
    queryReadOnly<{ id_department: number }>(Prisma.sql`SELECT id_department FROM department_user WHERE id_user = ${u.id}`),
    queryReadOnly<{ id_subprocess: number; id_company: number; subprocess_url: string | null }>(Prisma.sql`
      SELECT suc.id_subprocess, cu.id_company, s.subprocess_url
        FROM subprocess_user_company suc
        INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
        INNER JOIN subprocess s ON s.id_subprocess = suc.id_subprocess
       WHERE cu.id_user = ${u.id}`),
  ]);
  const companyIds = [...new Set(companies.map((c) => Number(c.id_company)))];
  const companyList = [...new Set(companies.map((c) => String(c.company ?? '').trim()).filter(Boolean))].join(', ') || 'ninguna';
  if (!scope.allCompanies && !companyIds.some((c) => scope.companyIds.includes(c))) {
    throw new DashboardRejection(
      `la llave de este asistente no incluye ninguna empresa de la persona (empresas de la persona: ${companyList}). Un administrador de SynerLink debe agregar la empresa en Permisos API del asistente.`
    );
  }
  if (!subprocesses.some((s) => (s.subprocess_url ?? '').trim().toLowerCase() === MY_DASHBOARDS_URL)) {
    throw new DashboardRejection(
      `a la persona le falta el subproceso Mis tableros (${MY_DASHBOARDS_URL}) en su empresa (${companyList}). Pídalo a un administrador de SynerLink.`
    );
  }
  return {
    id: u.id,
    email: u.email,
    name: u.name?.trim() ?? null,
    companyNames: [...new Set(companies.map((c) => String(c.company ?? '').trim()).filter(Boolean))],
    facts: {
      userId: u.id,
      role: u.role,
      companyIds,
      departmentIds: departments.map((d) => Number(d.id_department)),
      subprocesses: subprocesses.map((s) => ({ companyId: Number(s.id_company), subprocessId: Number(s.id_subprocess) })),
    },
  };
}

/**
 * Catalog sources ("Catálogo de datos", 2026-12-10) the app would serve, as the OWNER sees them:
 * fields, params and model built from data_catalog_* rows; 'sensitive' fields only when a
 * data_source_access row that matches the owner has can_view_sensitive = 1. A key that is also
 * a code source is included only with override_code. Without the tables: none (code sources only).
 */
export async function ownerCatalogPolicies(owner: Owner): Promise<Map<string, CatalogSourcePolicy>> {
  try {
    const [sources, fields, rules, grants] = await Promise.all([
      queryReadOnly<CatalogSourceRow>(Prisma.sql`
        SELECT cs.id_data_source, ds.source_key, ds.max_rows, cs.max_lookback_months, cs.date_column, cs.override_code
          FROM data_catalog_source cs INNER JOIN data_source ds ON ds.id_data_source = cs.id_data_source
         WHERE ds.active = 1`),
      queryReadOnly<CatalogFieldRow>(Prisma.sql`
        SELECT id_data_source, field_key, label, kind, data_type, allowed_aggs, default_agg, sensitivity, is_filterable, is_groupable,
               is_list, hierarchies, derivation, format, sort_order
          FROM data_catalog_field ORDER BY id_data_source, sort_order, id_field`),
      queryReadOnly<CatalogRuleRow>(Prisma.sql`SELECT id_data_source, rule_type, rule_key FROM data_catalog_row_rule`),
      queryReadOnly<AccessRuleRow>(Prisma.sql`
        SELECT id_data_source, id_company, id_department, id_subprocess, user_role, id_user FROM data_source_access WHERE can_view_sensitive = 1`),
    ]);
    const out = new Map<string, CatalogSourcePolicy>();
    for (const src of sources) {
      if (SOURCE_PARAMS[src.source_key] && !src.override_code) continue;
      const granted = grants.some((g) => g.id_data_source === src.id_data_source && ruleMatches(g, owner.facts));
      out.set(src.source_key, buildCatalogPolicy(src, fields, rules, granted));
    }
    return out;
  } catch {
    return new Map();
  }
}

/** Longest window of the SAP families that read less than their lookback (lib/data-catalog/sap-documents.ts). */
const FAMILY_MAX_MONTHS: Record<string, number> = { purchases: 12, sales: 12 };

/**
 * Cost of a first load for the owner, as the app computes it (lib/my-dashboards/service.ts): only
 * the sources read company by company (SAP documents, SAP and Nexo GSS views, olp_sales_summary).
 * null when it cannot be computed: the estimate never blocks a save by failing.
 */
async function estimateFor(owner: Owner, page: { nodes: CostNode[]; dateRange: { dimension: string; months: number } | null }, sources: readonly CatalogRow[]): Promise<LoadEstimate | null> {
  try {
    const keys = new Set(page.nodes.map((n) => n.source));
    const [origins, rules, endpoints] = await Promise.all([
      queryReadOnly<{ id_data_source: number; origin_type: string; origin_object: string; max_lookback_months: number; date_column: string | null }>(Prisma.sql`
        SELECT id_data_source, origin_type, origin_object, max_lookback_months, date_column FROM data_catalog_source`),
      queryReadOnly<{ id_data_source: number; rule_type: string; mapping: string | null }>(Prisma.sql`
        SELECT id_data_source, rule_type, mapping FROM data_catalog_row_rule WHERE rule_type = N'company'`),
      queryReadOnly<{ id_company: number }>(Prisma.sql`
        SELECT DISTINCT id_company FROM sap_endpoints WHERE is_active = 1 AND client IS NOT NULL AND client <> N''`),
    ]);
    const withSap = new Set(endpoints.map((e) => Number(e.id_company)));
    const mine = owner.facts.companyIds.filter((c) => withSap.has(c));
    const costSources: CostSource[] = [];
    for (const s of sources) {
      if (!keys.has(s.source_key)) continue;
      const origin = origins.find((o) => o.id_data_source === s.id_data_source);
      // purchase_cycle answers from its own stored rows (lib/data-catalog/purchase-cycle-store.ts), not from SAP.
      if (origin ? origin.origin_type === 'sql_view' || origin.origin_object === 'purchase_cycle' : s.source_key !== 'olp_sales_summary') continue;
      let companyIds = s.company_scope === 'fixed' ? mine.filter((c) => c === s.id_company) : mine;
      for (const r of rules) {
        if (r.id_data_source !== s.id_data_source || !r.mapping) continue;
        const only = (JSON.parse(r.mapping) as { companies?: number[] }).companies;
        if (only?.length) companyIds = companyIds.filter((c) => only.includes(c));
      }
      const maxMonths = origin ? Math.min(origin.max_lookback_months, FAMILY_MAX_MONTHS[origin.origin_object] ?? origin.max_lookback_months) : 12;
      costSources.push({ key: s.source_key, label: s.label, companyIds, maxMonths, listMonths: Math.min(12, maxMonths), dateDimension: !origin || origin.date_column ? 'date' : null });
    }
    let stats: LoadStat[] = [];
    if (costSources.length > 0) {
      stats = await queryReadOnly<{ source_key: string; id_company: number; ms_per_month: number }>(Prisma.sql`
        SELECT source_key, id_company, ms_per_month FROM dashboard_load_stat WHERE source_key IN (${Prisma.join(costSources.map((s) => s.key))})`)
        .then((rows) => rows.map((r) => ({ source: r.source_key, companyId: Number(r.id_company), msPerMonth: Number(r.ms_per_month) })))
        .catch(() => []); // no history table yet: typical values
    }
    return estimateLoad(page.nodes, page.dateRange, costSources, stats);
  } catch (err) {
    console.error('[dashboard_save] load estimate', (err as Error).message);
    return null;
  }
}

/** Definition in effect of a page the owner owns, or null. */
async function currentSpec(owner: Owner, pageId: number): Promise<string | null> {
  const rows = await queryReadOnly<{ spec: string }>(Prisma.sql`
    SELECT v.spec FROM generated_page p INNER JOIN generated_page_version v ON v.id_version = p.current_version_id
     WHERE p.id_page = ${pageId} AND p.owner_user_id = ${owner.id}`);
  return rows[0]?.spec ?? null;
}

export interface OwnerSources {
  allowed: CatalogRow[];
  /** Sources that exist (active, served by the app) but the owner may not use, with the missing rule. */
  denied: SourceDenial[];
}

/** Names of the companies, departments and subprocesses referenced by the access rules. */
async function accessNames(catalog: readonly CatalogRow[], rules: readonly AccessRuleRow[]): Promise<AccessNames> {
  const ids = (xs: (number | null)[]) => [...new Set(xs.filter((x): x is number => x !== null).map(Number))];
  const companyIds = ids([...rules.map((r) => r.id_company), ...catalog.map((c) => c.id_company)]);
  const departmentIds = ids(rules.map((r) => r.id_department));
  const subprocessIds = ids(rules.map((r) => r.id_subprocess));
  const [companies, departments, subprocesses] = await Promise.all([
    companyIds.length
      ? queryReadOnly<{ id: number; name: string }>(Prisma.sql`SELECT id_company AS id, company AS name FROM company WHERE id_company IN (${Prisma.join(companyIds)})`)
      : Promise.resolve([]),
    departmentIds.length
      ? queryReadOnly<{ id: number; name: string }>(Prisma.sql`SELECT id_department AS id, department AS name FROM department WHERE id_department IN (${Prisma.join(departmentIds)})`)
      : Promise.resolve([]),
    subprocessIds.length
      ? queryReadOnly<{ id: number; name: string }>(Prisma.sql`SELECT id_subprocess AS id, subprocess AS name FROM subprocess WHERE id_subprocess IN (${Prisma.join(subprocessIds)})`)
      : Promise.resolve([]),
  ]);
  const toMap = (rows: { id: number; name: string }[]) => new Map(rows.map((r) => [Number(r.id), String(r.name ?? '')]));
  return { companies: toMap(companies), departments: toMap(departments), subprocesses: toMap(subprocesses) };
}

export async function ownerSources(owner: Owner, catalogKeys: ReadonlySet<string> = new Set()): Promise<OwnerSources> {
  const [catalog, rules] = await Promise.all([
    queryReadOnly<CatalogRow>(Prisma.sql`
      SELECT id_data_source, source_key, label, description, owner_area, company_scope, id_company, active FROM data_source`),
    queryReadOnly<AccessRuleRow>(Prisma.sql`
      SELECT id_data_source, id_company, id_department, id_subprocess, user_role, id_user FROM data_source_access`),
  ]);
  const allowed = allowedSources(catalog, rules, owner.facts, catalogKeys);
  const allowedKeys = new Set(allowed.map((s) => s.source_key));
  const candidates = catalog.filter((c) => !allowedKeys.has(c.source_key));
  let denied: SourceDenial[] = [];
  if (candidates.length > 0) {
    const names = await accessNames(candidates, rules.filter((r) => candidates.some((c) => c.id_data_source === r.id_data_source)));
    denied = candidates
      .map((c) => explainSourceDenial(c, rules, owner.facts, names, catalogKeys))
      .filter((d): d is SourceDenial => d !== null);
  }
  return { allowed, denied };
}

export async function ownerAllowedSources(owner: Owner, catalogKeys: ReadonlySet<string> = new Set()): Promise<CatalogRow[]> {
  return (await ownerSources(owner, catalogKeys)).allowed;
}

/** Spanish rejection for a definition that uses sources the owner may not use. */
export function deniedSourcesMessage(keys: readonly string[], denied: readonly SourceDenial[]): string {
  const parts = keys.map((key) => {
    const d = denied.find((x) => x.key === key);
    if (!d) return `la fuente "${key}" no existe en el Catálogo de datos o no está activa`;
    return `la persona no tiene permiso a la fuente "${d.label}" (${d.key}): ${d.reason}`;
  });
  return `${parts.join('. ')}. Pídalo a un administrador de SynerLink (Catálogo de datos > acceso de la fuente) o use solo las fuentes de dashboard_sources_list.`;
}

/** The person of the turn: from the verified chat message, never from a typed e-mail. */
async function turnOwner(ctx: Ctx, args: { conversation_id: number; message_id: number }): Promise<Owner> {
  let idUser: string;
  try {
    const turn = await (ctx.resolveTurn ?? resolverTurnoProyectos)(ctx.scope, args.conversation_id, args.message_id);
    idUser = turn.concesion.idUser;
  } catch (err) {
    if (err instanceof ProyectosRechazo) throw new DashboardRejection(err.message);
    throw err;
  }
  return resolveOwner(ctx.scope, idUser);
}

function textResult(data: unknown, isError = false) {
  return { ...(isError ? { isError: true } : {}), content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] };
}

const ownerArgs = {
  conversation_id: z.number().int().positive().describe('conversation_id EXACTO del mensaje que está atendiendo (cabecera del canal de SynerLink). La persona dueña es el autor de ese mensaje.'),
  message_id: z.number().int().positive().describe('message_id EXACTO del mensaje que está atendiendo. Nunca escriba un correo: el servidor deduce la persona del mensaje.'),
};

export function registerDashboardTools(server: McpServer, ctx: Ctx): void {
  const base = (tool: string, params: unknown) => ({
    ts: new Date().toISOString(),
    agent: ctx.scope.agent,
    role: ctx.scope.role,
    companyIds: ctx.scope.companyIds,
    tool,
    params,
  });

  if (dashboardToolEnabled(ctx.scope, 'dashboard_sources_list')) {
    server.tool(
      'dashboard_sources_list',
      'Mis tableros (LECTURA). Devuelve los orígenes de datos que la persona que le escribe puede usar en sus tableros personales, con sus parámetros, y la guía del lenguaje de la página. En deniedSources lista las fuentes que existen pero NO le están permitidas y la regla de acceso que le falta (empresa, departamento, subproceso, rol o usuario). Pase el conversation_id y el message_id del mensaje que atiende. Úselo antes de dashboard_save.',
      ownerArgs,
      async (args) => {
        const audit = base('dashboard_sources_list', args);
        try {
          const owner = await turnOwner(ctx, args);
          const policies = await ownerCatalogPolicies(owner);
          const { allowed: sources, denied } = await ownerSources(owner, new Set(policies.keys()));
          await ctx.audit.log({ ...audit, outcome: 'ok', rows: sources.length });
          return textResult({
            owner: { id: owner.id, email: owner.email, name: owner.name },
            sources: sources.map((s) => {
              const policy = policies.get(s.source_key);
              if (policy) {
                // Catalog source: every approved field, so the agent can build any chart without code.
                return {
                  key: s.source_key,
                  label: s.label,
                  description: s.description,
                  ownerArea: s.owner_area,
                  origin: 'catalog',
                  params: policy.help,
                  filterableDimensions: policy.model.filterable,
                  dateDimension: policy.model.dateDimension,
                  measures: policy.model.measureAggregations,
                  fields: policy.fields,
                  hierarchies: policy.hierarchies,
                };
              }
              return {
                key: s.source_key,
                label: s.label,
                description: s.description,
                ownerArea: s.owner_area,
                origin: 'code',
                params: SOURCE_PARAMS_HELP[s.source_key] ?? '',
                filterableDimensions: SOURCE_MODELS[s.source_key]?.filterable ?? [],
                dateDimension: SOURCE_MODELS[s.source_key]?.dateDimension ?? null,
                measures: SOURCE_MODELS[s.source_key]?.measureAggregations ?? {},
              };
            }),
            deniedSources: denied.map((d) => ({ key: d.key, label: d.label, ownerArea: d.ownerArea, reason: d.reason, missingRules: d.missingRules })),
            deniedHelp:
              'Las fuentes de deniedSources existen pero la persona no las puede usar. Si las pide, explíquele la regla que le falta y que la solicite a un administrador de SynerLink (Catálogo de datos > acceso de la fuente).',
            guide: pageGuide(),
          });
        } catch (err) {
          const rejected = err instanceof DashboardRejection;
          await ctx.audit.log({ ...audit, outcome: rejected ? 'denied' : 'error', error: (err as Error).message });
          return textResult(rejected ? `Rechazado: ${(err as Error).message}` : 'Error: no se pudieron leer los orígenes de datos.', true);
        }
      }
    );
  }

  if (dashboardToolEnabled(ctx.scope, 'dashboard_get')) {
    server.tool(
      'dashboard_get',
      'Mis tableros (LECTURA). Devuelve la definición ACTUAL (OpenUI Lang) y las últimas versiones de un tablero de la persona que le escribe (conversation_id + message_id del mensaje que atiende), para editarlo: cambie la definición y guárdela con dashboard_save (pageId) como una versión NUEVA. No devuelve datos.',
      {
        ...ownerArgs,
        pageId: z.number().int().positive().describe('Id del tablero (el número de /process/my-dashboards/<id>).'),
      },
      async (args) => {
        const audit = base('dashboard_get', { conversation_id: args.conversation_id, message_id: args.message_id, pageId: args.pageId });
        try {
          const owner = await turnOwner(ctx, args);
          const pages = await queryReadOnly<{ id_page: number; title: string; owner_user_id: string; status: string; current_version_id: number | null; theme: string | null }>(Prisma.sql`
            SELECT id_page, title, owner_user_id, status, current_version_id, theme FROM generated_page WHERE id_page = ${args.pageId}`);
          const page = pages[0];
          if (!page || page.status !== 'active' || page.owner_user_id !== owner.id) throw new DashboardRejection(`el tablero #${args.pageId} no existe o no es de la persona que le escribe`);
          const versions = await queryReadOnly<{ id_version: number; version: number; spec: string; created_by_agent: string | null; created_at: Date }>(Prisma.sql`
            SELECT TOP 10 id_version, version, spec, created_by_agent, created_at FROM generated_page_version WHERE id_page = ${page.id_page} ORDER BY version DESC`);
          const current = versions.find((v) => v.id_version === page.current_version_id) ?? null;
          await ctx.audit.log({ ...audit, outcome: 'ok', rows: 1 });
          return textResult({
            pageId: page.id_page,
            title: page.title,
            owner: { email: owner.email, name: owner.name },
            currentVersion: current ? current.version : null,
            theme: page.theme ?? 'gss',
            definition: current?.spec ?? null,
            versions: versions.map((v) => ({
              version: v.version,
              current: v.id_version === page.current_version_id,
              createdByAgent: v.created_by_agent,
              createdAt: new Date(v.created_at).toISOString(),
            })),
            url: `${MY_DASHBOARDS_URL}/${page.id_page}`,
            next: 'Para cambiarlo, envíe la definición completa modificada a dashboard_save con este pageId: se crea una versión nueva y la persona puede deshacerla.',
          });
        } catch (err) {
          const rejected = err instanceof DashboardRejection;
          await ctx.audit.log({ ...audit, outcome: rejected ? 'denied' : 'error', error: (err as Error).message });
          return textResult(rejected ? `Rechazado: ${(err as Error).message}` : 'Error: no se pudo leer el tablero.', true);
        }
      }
    );
  }

  if (dashboardToolEnabled(ctx.scope, 'dashboard_save')) {
    server.tool(
      'dashboard_save',
      'Mis tableros (ESCRITURA acotada). Valida la definición (OpenUI Lang con Stack, SourceTable, SourceChart, SourceStat, PivotTable, Slicer y DateRange) y que cada origen de datos esté permitido para la persona que le escribe (conversation_id + message_id del mensaje que atiende), y la guarda como tablero PRIVADO de esa persona. Si una fuente no le está permitida, el rechazo dice qué regla de acceso le falta. Calcula cuánto tardará la primera carga (orígenes × empresas × meses): avisa si es lenta y rechaza la definición si supera 3 minutos, con la forma de aligerarla. No guarda datos: al abrir el tablero, SynerLink consulta los datos con los permisos de quien lo ve. Para compartirlo, la persona usa Compartir en SynerLink (crea una solicitud). Devuelve el enlace /process/my-dashboards/<id>.',
      {
        ...ownerArgs,
        title: z.string().trim().min(1).max(PAGE_POLICY.maxTitleChars).describe('Título del tablero.'),
        definition: z.string().min(1).max(PAGE_POLICY.maxSpecChars).describe('Definición en OpenUI Lang (ver la guía de dashboard_sources_list).'),
        theme: z
          .enum(THEME_KEYS as [string, ...string[]])
          .optional()
          .describe('Línea gráfica (marca) del tablero: solo una empresa a la que pertenece la persona dueña (gss, olp, farmalogica, ryan, kelab, abamia, meditrack). Sin valor, se conserva la actual.'),
        pageId: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Para guardar una NUEVA VERSIÓN de un tablero existente de la misma persona (nunca sobrescribe: la persona puede deshacerla). Lea antes la definición actual con dashboard_get.'),
      },
      async (args) => {
        const audit = base('dashboard_save', {
          conversation_id: args.conversation_id,
          message_id: args.message_id,
          title: args.title,
          pageId: args.pageId,
          characters: args.definition.length,
        });
        try {
          const owner = await turnOwner(ctx, args);
          const agentCode = codigoAgente(ctx.scope);
          const title = cleanTitle(args.title);
          if (!title) throw new DashboardRejection('falta el título');
          const spec = args.definition.replace(/\r\n/g, '\n').trim();
          const policies = await ownerCatalogPolicies(owner);
          const { allowed: sources, denied } = await ownerSources(owner, new Set(policies.keys()));
          const allowedKeys = new Set(sources.map((s) => s.source_key));
          const catalogPolicies = {
            params: Object.fromEntries([...policies].map(([k, p]) => [k, p.schema])),
            models: Object.fromEntries([...policies].map(([k, p]) => [k, p.model])),
          };
          const check = checkPageDefinition(spec, allowedKeys, catalogPolicies);
          if (!check.ok && check.status === 403) {
            const used = [...spec.matchAll(/\b(?:SourceTable|SourceChart|SourceStat|PivotTable|SourceInsights)\(\s*"([a-z][a-z0-9_]{1,63})"/g)].map((m) => m[1]!);
            const deniedKeys = [...new Set(used)].filter((k) => !allowedKeys.has(k));
            throw new DashboardRejection(deniedKeys.length > 0 ? deniedSourcesMessage(deniedKeys, denied) : check.reason);
          }
          if (!check.ok) throw new DashboardRejection(`la definición no es válida: ${check.reason}`);
          const themeCheck = checkThemeKey(args.theme, owner.companyNames);
          if (!themeCheck.ok) throw new DashboardRejection(themeCheck.reason);
          const theme = themeCheck.theme;
          const estimate = await estimateFor(owner, check, sources);
          const warning = estimate ? loadAdvice(estimate) : null;
          if (estimate?.level === 'heavy') {
            // A page that was already heavy may be changed as long as it does not get heavier.
            const before = args.pageId ? await currentSpec(owner, args.pageId) : null;
            const beforeCheck = before ? checkPageDefinition(before, allowedKeys, catalogPolicies) : null;
            const current = beforeCheck?.ok ? await estimateFor(owner, beforeCheck, sources) : null;
            if (!current || estimate.seconds > current.seconds) throw new DashboardRejection(`el tablero no se guardó porque es demasiado pesado. ${warning}`);
          }
          const saved = await executeWrite(async (tx) => {
            const recent = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`
              SELECT COUNT(*) AS n FROM data_source_query_log
               WHERE viewer_user_id = ${owner.id} AND event = N'save' AND created_at >= DATEADD(second, -60, SYSUTCDATETIME())`);
            if (Number(recent[0]?.n ?? 0) >= PAGE_POLICY.savesPerMinute) throw new DashboardRejection('demasiados guardados seguidos; espere un minuto');
            let pageId = args.pageId ?? null;
            if (pageId !== null) {
              const rows = await tx.$queryRaw<{ owner_user_id: string; status: string }[]>(Prisma.sql`
                SELECT owner_user_id, status FROM generated_page WITH (UPDLOCK) WHERE id_page = ${pageId}`);
              if (!rows[0] || rows[0].owner_user_id !== owner.id || rows[0].status !== 'active') {
                throw new DashboardRejection('ese tablero no existe o no es de esa persona');
              }
            } else {
              const count = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`
                SELECT COUNT(*) AS n FROM generated_page WHERE owner_user_id = ${owner.id} AND status = N'active'`);
              if (Number(count[0]?.n ?? 0) >= PAGE_POLICY.pagesPerOwner) throw new DashboardRejection(`la persona ya tiene ${PAGE_POLICY.pagesPerOwner} tableros activos`);
              const created = await tx.$queryRaw<{ id_page: number }[]>(Prisma.sql`
                INSERT INTO generated_page (title, owner_user_id, author_agent_code, status, theme)
                OUTPUT INSERTED.id_page VALUES (${title}, ${owner.id}, ${agentCode}, N'active', ${theme})`);
              pageId = Number(created[0]?.id_page);
            }
            const last = await tx.$queryRaw<{ v: number | null }[]>(Prisma.sql`SELECT MAX(version) AS v FROM generated_page_version WHERE id_page = ${pageId}`);
            const version = Number(last[0]?.v ?? 0) + 1;
            const hash = createHash('sha256').update(spec, 'utf8').digest('hex');
            const v = await tx.$queryRaw<{ id_version: number }[]>(Prisma.sql`
              INSERT INTO generated_page_version (id_page, version, spec, spec_hash, library_version, created_by, created_by_agent)
              OUTPUT INSERTED.id_version VALUES (${pageId}, ${version}, ${spec}, ${hash}, ${PAGE_LIBRARY_VERSION}, ${owner.id}, ${agentCode})`);
            const idVersion = Number(v[0]?.id_version);
            for (const key of check.sourceKeys) {
              await tx.$executeRaw(Prisma.sql`INSERT INTO generated_page_data_source (id_version, source_key) VALUES (${idVersion}, ${key})`);
            }
            // A null parameter goes as an INT-typed NULL: COALESCE(NULL int, theme) would convert theme to INT
            // ("Conversion failed ... 'gss' to data type int"). Only touch the column when a theme was given.
            const themeSet = theme ? Prisma.sql`, theme = ${theme}` : Prisma.empty;
            await tx.$executeRaw(Prisma.sql`
              UPDATE generated_page SET current_version_id = ${idVersion}, title = ${title}, updated_at = SYSUTCDATETIME()${themeSet}
               WHERE id_page = ${pageId}`);
            await tx.$executeRaw(Prisma.sql`
              INSERT INTO data_source_query_log (event, id_page, viewer_user_id, agent_code, detail)
              VALUES (N'save', ${pageId}, ${owner.id}, ${agentCode}, ${`mcp v${version} ${check.sourceKeys.join(',')}`.slice(0, 400)})`);
            return { pageId, version };
          });
          await ctx.audit.log({ ...audit, outcome: 'ok', rows: 1 });
          return textResult({
            pageId: saved.pageId,
            version: saved.version,
            title,
            owner: { email: owner.email, name: owner.name },
            sources: check.sourceKeys,
            ...(estimate ? { firstLoad: { estimatedSeconds: estimate.seconds, level: estimate.level, measured: estimate.measured, sources: estimate.sources } } : {}),
            ...(warning ? { warning: `${warning} Explíqueselo a la persona y ofrézcale aligerarlo.` } : {}),
            ...(theme ? { theme } : {}),
            url: `/process/my-dashboards/${saved.pageId}`,
            next: 'El tablero quedó PRIVADO de la persona. Ella lo abre en Mis tableros; para compartirlo usa el botón Compartir (crea una solicitud que aprueba Tecnología).',
          });
        } catch (err) {
          const rejected = err instanceof DashboardRejection;
          await ctx.audit.log({ ...audit, outcome: rejected ? 'denied' : 'error', error: (err as Error).message });
          if (!rejected) console.error('[dashboard_save] error', (err as Error).message);
          return textResult(rejected ? `Rechazado: ${(err as Error).message}` : 'Error: no se pudo guardar el tablero.', true);
        }
      }
    );
  }
}
