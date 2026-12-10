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
 * Enabled per key ONLY: each tool is registered only when the key's allowedTools lists it explicitly
 * (keys without allowedTools never get them). dashboard_save also needs the key's agentCode.
 * The owner must be an active user with the "Mis tableros" subprocess and a company inside the key scope.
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
} from './dashboardsPolicy.js';
import { buildCatalogPolicy, type CatalogFieldRow, type CatalogRuleRow, type CatalogSourcePolicy, type CatalogSourceRow } from './dataCatalogPolicy.js';

export const DASHBOARD_TOOLS = ['dashboard_sources_list', 'dashboard_get', 'dashboard_save'] as const;
export const MY_DASHBOARDS_URL = '/process/my-dashboards';

interface Ctx {
  scope: AuthScope;
  audit: AuditLogger;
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

/** Resolves the owner and checks: active, "Mis tableros" subprocess, a company inside the key scope. */
export async function resolveOwner(scope: AuthScope, args: { ownerEmail?: string; ownerUserId?: string }): Promise<Owner> {
  const email = args.ownerEmail?.trim().toLowerCase();
  const id = args.ownerUserId?.trim();
  if (!email && !id) throw new DashboardRejection('indique ownerEmail u ownerUserId');
  const users = await queryReadOnly<{ id: string; email: string; name: string | null; role: string | null; isActive: boolean | null }>(
    email
      ? Prisma.sql`SELECT TOP 1 id, email, name, role, isActive FROM [user] WHERE LOWER(LTRIM(RTRIM(email))) = ${email}`
      : Prisma.sql`SELECT TOP 1 id, email, name, role, isActive FROM [user] WHERE id = ${id}`
  );
  const u = users[0];
  if (!u || u.isActive === false) throw new DashboardRejection('la persona no existe o está inactiva en SynerLink');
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
  if (!scope.allCompanies && !companyIds.some((c) => scope.companyIds.includes(c))) {
    throw new DashboardRejection('la persona no pertenece a ninguna empresa del alcance de esta llave');
  }
  if (!subprocesses.some((s) => (s.subprocess_url ?? '').trim().toLowerCase() === MY_DASHBOARDS_URL)) {
    throw new DashboardRejection('la persona no tiene habilitado Mis tableros');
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

export async function ownerAllowedSources(owner: Owner, catalogKeys: ReadonlySet<string> = new Set()): Promise<CatalogRow[]> {
  const [catalog, rules] = await Promise.all([
    queryReadOnly<CatalogRow>(Prisma.sql`
      SELECT id_data_source, source_key, label, description, owner_area, company_scope, id_company, active FROM data_source`),
    queryReadOnly<AccessRuleRow>(Prisma.sql`
      SELECT id_data_source, id_company, id_department, id_subprocess, user_role, id_user FROM data_source_access`),
  ]);
  return allowedSources(catalog, rules, owner.facts, catalogKeys);
}

function textResult(data: unknown, isError = false) {
  return { ...(isError ? { isError: true } : {}), content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] };
}

const ownerArgs = {
  ownerEmail: z.string().trim().email().max(255).optional().describe('Correo de la persona dueña del tablero (preferido).'),
  ownerUserId: z.string().trim().min(1).max(255).optional().describe('Id de usuario de la persona dueña (si no hay correo).'),
};

export function registerDashboardTools(server: McpServer, ctx: Ctx): void {
  const allowed = new Set(ctx.scope.allowedTools ?? []);
  const base = (tool: string, params: unknown) => ({
    ts: new Date().toISOString(),
    agent: ctx.scope.agent,
    role: ctx.scope.role,
    companyIds: ctx.scope.companyIds,
    tool,
    params,
  });

  if (allowed.has('dashboard_sources_list')) {
    server.tool(
      'dashboard_sources_list',
      'Mis tableros (LECTURA). Devuelve SOLO los orígenes de datos que la persona dueña puede usar en sus tableros personales, con sus parámetros, y la guía del lenguaje de la página. Úselo antes de dashboard_save.',
      ownerArgs,
      async (args) => {
        const audit = base('dashboard_sources_list', args);
        try {
          const owner = await resolveOwner(ctx.scope, args);
          const policies = await ownerCatalogPolicies(owner);
          const sources = await ownerAllowedSources(owner, new Set(policies.keys()));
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

  if (allowed.has('dashboard_get')) {
    server.tool(
      'dashboard_get',
      'Mis tableros (LECTURA). Devuelve la definición ACTUAL (OpenUI Lang) y las últimas versiones de un tablero de la persona dueña, para editarlo: cambie la definición y guárdela con dashboard_save (pageId) como una versión NUEVA. No devuelve datos.',
      {
        ...ownerArgs,
        pageId: z.number().int().positive().describe('Id del tablero (el número de /process/my-dashboards/<id>).'),
      },
      async (args) => {
        const audit = base('dashboard_get', { ownerEmail: args.ownerEmail, ownerUserId: args.ownerUserId, pageId: args.pageId });
        try {
          const owner = await resolveOwner(ctx.scope, args);
          const pages = await queryReadOnly<{ id_page: number; title: string; owner_user_id: string; status: string; current_version_id: number | null; theme: string | null }>(Prisma.sql`
            SELECT id_page, title, owner_user_id, status, current_version_id, theme FROM generated_page WHERE id_page = ${args.pageId}`);
          const page = pages[0];
          if (!page || page.status !== 'active' || page.owner_user_id !== owner.id) throw new DashboardRejection('el tablero no existe o no es de esa persona');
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

  if (allowed.has('dashboard_save') && ctx.scope.agentCode) {
    server.tool(
      'dashboard_save',
      'Mis tableros (ESCRITURA acotada). Valida la definición (OpenUI Lang con Stack, SourceTable, SourceChart, SourceStat, PivotTable, Slicer y DateRange) y que cada origen de datos esté permitido para la persona dueña, y la guarda como tablero PRIVADO de esa persona. No guarda datos: al abrir el tablero, SynerLink consulta los datos con los permisos de quien lo ve. Para compartirlo, la persona usa Compartir en SynerLink (crea una solicitud). Devuelve el enlace /process/my-dashboards/<id>.',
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
        const audit = base('dashboard_save', { ownerEmail: args.ownerEmail, ownerUserId: args.ownerUserId, title: args.title, pageId: args.pageId, characters: args.definition.length });
        try {
          const owner = await resolveOwner(ctx.scope, args);
          const title = cleanTitle(args.title);
          if (!title) throw new DashboardRejection('falta el título');
          const spec = args.definition.replace(/\r\n/g, '\n').trim();
          const policies = await ownerCatalogPolicies(owner);
          const sources = await ownerAllowedSources(owner, new Set(policies.keys()));
          const check = checkPageDefinition(spec, new Set(sources.map((s) => s.source_key)), {
            params: Object.fromEntries([...policies].map(([k, p]) => [k, p.schema])),
            models: Object.fromEntries([...policies].map(([k, p]) => [k, p.model])),
          });
          if (!check.ok) throw new DashboardRejection(check.reason);
          const themeCheck = checkThemeKey(args.theme, owner.companyNames);
          if (!themeCheck.ok) throw new DashboardRejection(themeCheck.reason);
          const theme = themeCheck.theme;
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
                OUTPUT INSERTED.id_page VALUES (${title}, ${owner.id}, ${ctx.scope.agentCode}, N'active', ${theme})`);
              pageId = Number(created[0]?.id_page);
            }
            const last = await tx.$queryRaw<{ v: number | null }[]>(Prisma.sql`SELECT MAX(version) AS v FROM generated_page_version WHERE id_page = ${pageId}`);
            const version = Number(last[0]?.v ?? 0) + 1;
            const hash = createHash('sha256').update(spec, 'utf8').digest('hex');
            const v = await tx.$queryRaw<{ id_version: number }[]>(Prisma.sql`
              INSERT INTO generated_page_version (id_page, version, spec, spec_hash, library_version, created_by, created_by_agent)
              OUTPUT INSERTED.id_version VALUES (${pageId}, ${version}, ${spec}, ${hash}, ${PAGE_LIBRARY_VERSION}, ${owner.id}, ${ctx.scope.agentCode})`);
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
              VALUES (N'save', ${pageId}, ${owner.id}, ${ctx.scope.agentCode}, ${`mcp v${version} ${check.sourceKeys.join(',')}`.slice(0, 400)})`);
            return { pageId, version };
          });
          await ctx.audit.log({ ...audit, outcome: 'ok', rows: 1 });
          return textResult({
            pageId: saved.pageId,
            version: saved.version,
            title,
            owner: { email: owner.email, name: owner.name },
            sources: check.sourceKeys,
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
