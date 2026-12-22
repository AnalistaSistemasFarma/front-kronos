/**
 * Database access of "Mis tableros" (server only). Tables from
 * prisma/manual/2026-12-10-my-dashboards-*.sql; reads of SynerLink data go
 * through the shared mssql pool with READ UNCOMMITTED and LOCK_TIMEOUT.
 */
import 'server-only';
import { createHash } from 'node:crypto';
import { prisma } from '../prisma';
import { getPool, sql } from '../mssqlPool';
import { sapGetAll, sapGetText, sapLogin, sapLogout } from '../sap/serviceLayer';
import { endpointListo } from '../dashboards/venta-diaria/access';
import type { AuditEvent } from './resolve';
import type { VersionInfo } from './live';
import type { SqlQuery } from './sources/my-requests';
import type { SourceRuntime } from './sources/registry';
import type { AccessRule, CatalogEntry, UserFacts, Viewer } from './types';
import { refreshCatalogSources } from '../data-catalog/loader';
import { activeCatalogSource } from '../data-catalog/registry-layer';
import { baseCatalogEntry } from '../data-catalog/entry';
import { CODE_SOURCE_REGISTRY } from './sources/registry';
import { currentSlice } from './loading/context';

/** Menu subprocess that enables "Mis tableros" for a person (granted per user in Administración → Usuarios). */
export const MY_DASHBOARDS_URL = '/process/my-dashboards';
/** SynerLink workflow created for the GSS company by the seed script. */
export const SHARE_PROCESS_NAME = 'Solicitud para compartir tablero';
export const SHARE_COMPANY_NAME = 'GSS';

const READ = 'SET NOCOUNT ON; SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; SET LOCK_TIMEOUT 3000;';

export function specHash(spec: string): string {
  return createHash('sha256').update(spec, 'utf8').digest('hex');
}

function splitList(value: string | null | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export async function getViewerByEmail(email: string): Promise<Viewer | null> {
  const rows = await prisma.$queryRaw<Array<{ id: string; email: string; role: string | null; isActive: boolean | null }>>`
    SELECT TOP 1 id, email, role, isActive FROM [user]
     WHERE LOWER(LTRIM(RTRIM(email))) = LOWER(LTRIM(RTRIM(${email})))`;
  const u = rows[0];
  if (!u || u.isActive === false) return null;
  return getViewerById(u.id);
}

export async function getViewerById(userId: string): Promise<Viewer | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, role: true, isActive: true, companyUsers: { select: { id_company: true } } },
  });
  if (!user || user.isActive === false) return null;
  return {
    userId: user.id,
    email: user.email ?? '',
    role: user.role ?? null,
    companyIds: [...new Set(user.companyUsers.map((c) => c.id_company))],
  };
}

export async function getUserFacts(viewer: Viewer): Promise<UserFacts> {
  const [departments, subprocesses] = await Promise.all([
    prisma.departmentUser.findMany({ where: { id_user: viewer.userId }, select: { id_department: true } }),
    prisma.subprocessUserCompany.findMany({
      where: { companyUser: { id_user: viewer.userId } },
      select: { id_subprocess: true, companyUser: { select: { id_company: true } } },
    }),
  ]);
  return {
    userId: viewer.userId,
    role: viewer.role,
    companyIds: viewer.companyIds,
    departmentIds: departments.map((d) => d.id_department),
    subprocesses: subprocesses.map((s) => ({ companyId: s.companyUser.id_company, subprocessId: s.id_subprocess })),
  };
}

/** The person has the "Mis tableros" subprocess in at least one company. */
export async function hasMenuAccess(userId: string): Promise<boolean> {
  const row = await prisma.subprocessUserCompany.findFirst({
    where: { companyUser: { id_user: userId }, subprocess: { subprocess_url: MY_DASHBOARDS_URL } },
    select: { id_subprocess_user_company: true },
  });
  return Boolean(row);
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

/** Access rows that grant sensitive catalog fields (column added by 2026-12-10-data-catalog; absent = none). */
let sensitiveColumnMissingUntil = 0;
async function sensitiveGrantIds(): Promise<Set<number>> {
  if (Date.now() < sensitiveColumnMissingUntil) return new Set();
  try {
    const rows = await prisma.$queryRaw<Array<{ id: number }>>`
      SELECT id_data_source_access AS id FROM dbo.data_source_access WITH (NOLOCK) WHERE can_view_sensitive = 1`;
    return new Set(rows.map((r) => r.id));
  } catch {
    sensitiveColumnMissingUntil = Date.now() + 5 * 60_000; // database without the catalog script
    return new Set();
  }
}

export async function loadCatalog(): Promise<{ catalog: Map<string, CatalogEntry>; rules: AccessRule[] }> {
  const [sources, access, sensitive] = await Promise.all([
    prisma.dataSource.findMany(),
    prisma.dataSourceAccess.findMany(),
    sensitiveGrantIds(),
    // Catalog sources ("Catálogo de datos") are rebuilt only when an administrator changed them.
    refreshCatalogSources(),
  ]);
  const catalog = new Map<string, CatalogEntry>();
  for (const s of sources) {
    catalog.set(s.source_key, {
      id: s.id_data_source,
      key: s.source_key,
      label: s.label,
      description: s.description,
      ownerArea: s.owner_area,
      companyScope: s.company_scope === 'fixed' ? 'fixed' : 'viewer',
      companyId: s.id_company,
      allowedColumns: splitList(s.allowed_columns),
      excludedColumns: splitList(s.excluded_columns),
      rowFilter: s.row_filter,
      maxRows: s.max_rows,
      active: s.active,
    });
    // A catalog source: the visible columns come from its fields (sensitive ones per viewer, see entry.ts).
    const built = activeCatalogSource(s.source_key, CODE_SOURCE_REGISTRY.has(s.source_key));
    if (built) catalog.set(s.source_key, baseCatalogEntry(catalog.get(s.source_key)!, built));
  }
  const rules: AccessRule[] = access.map((a) => ({
    sourceId: a.id_data_source,
    companyId: a.id_company,
    departmentId: a.id_department,
    subprocessId: a.id_subprocess,
    userRole: a.user_role,
    userId: a.id_user,
    canViewSensitive: sensitive.has(a.id_data_source_access),
  }));
  return { catalog, rules };
}

// ---------------------------------------------------------------------------
// Runtime for the source resolvers
// ---------------------------------------------------------------------------

async function runReadQuery(q: SqlQuery): Promise<Array<Record<string, unknown>>> {
  const pool = await getPool();
  const request = pool.request();
  for (const input of q.inputs) {
    request.input(input.name, input.type === 'int' ? sql.Int : sql.NVarChar(255), input.value);
  }
  const result = await request.query(q.text);
  return (result.recordset ?? []) as Array<Record<string, unknown>>;
}

/** Lane of a Service Layer: its host and port. Reads of one lane never overlap (./loading/slice-loader.ts). */
export function sapLaneOf(baseUrl: string): string {
  try {
    return `sap:${new URL(baseUrl).host.toLowerCase()}`;
  } catch {
    return 'sap:unknown';
  }
}

/**
 * Companies with an active Service Layer endpoint (catalog sap_documents origins), with the lane of
 * their server and the company database that answers (part of the key of a stored result).
 */
export async function sapCompanies(): Promise<Array<{ id: number; name: string; lane: string; backend: string }>> {
  const rows = await prisma.company.findMany({ select: { id_company: true, company: true, sap_endpoints: true } });
  return rows.flatMap((c) => {
    const creds = endpointListo(c.sap_endpoints);
    if (!creds) return [];
    const lane = sapLaneOf(creds.baseUrl);
    return [{ id: c.id_company, name: (c.company ?? '').trim(), lane, backend: `${lane}|${creds.companyDB}` }];
  });
}

export function sapSourcesEnabled(): boolean {
  return (process.env.MY_DASHBOARDS_SAP_SOURCES ?? 'on').trim().toLowerCase() !== 'off';
}

/** Limits of one Service Layer request of a dashboard (login, or one page of 500 rows). */
const SAP_LOGIN_TIMEOUT_MS = 20_000;
const SAP_PAGE_TIMEOUT_MS = 45_000;
const SESSION_IDLE_MS = 60_000;

/**
 * Dashboard reads of ONE Service Layer server run ONE AT A TIME. Verified in PRUEBAS (2026-12-10):
 * concurrent sessions of the same SAP user on different company databases of the same Service
 * Layer sometimes answered with the OTHER company's documents. This queue covers the process; the
 * dashboards also hold a lease in the database, which covers the other processes.
 *
 * One open session at a time per server, reused by consecutive reads of the SAME company (a page
 * reads a company with several GETs: lookups, headers, lines, bases). Asking for another company,
 * or 60 s without use, logs it out first.
 */
interface SapLane {
  queue: Promise<unknown>;
  open: { companyId: number; session: Awaited<ReturnType<typeof sapLogin>>; usedAt: number } | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
}
declare global {
  // One per process: every route bundle must share the same queues.
  var __dashboardSapLanes: Map<string, SapLane> | undefined;
}
const sapLanes = (globalThis.__dashboardSapLanes ??= new Map<string, SapLane>());

function sapLane(name: string): SapLane {
  let lane = sapLanes.get(name);
  if (!lane) sapLanes.set(name, (lane = { queue: Promise.resolve(), open: null, idleTimer: null }));
  return lane;
}

async function closeOpenSession(lane: SapLane): Promise<void> {
  const s = lane.open;
  lane.open = null;
  // A server that does not answer must not hold the lane while it logs out.
  if (s) await Promise.race([sapLogout(s.session).catch(() => undefined), new Promise((r) => setTimeout(r, 5_000))]);
}

/** Logs the reused session out after SESSION_IDLE_MS without reads (through the same queue). */
function scheduleIdleLogout(lane: SapLane): void {
  if (lane.idleTimer) clearTimeout(lane.idleTimer);
  lane.idleTimer = setTimeout(() => {
    lane.idleTimer = null;
    lane.queue = lane.queue.then(async () => {
      if (lane.open && Date.now() - lane.open.usedAt >= SESSION_IDLE_MS) await closeOpenSession(lane);
    });
  }, SESSION_IDLE_MS + 1_000);
  lane.idleTimer.unref?.();
}

/** Closes the session of a lane before other processes may read it. */
export async function closeLaneSession(name: string): Promise<void> {
  const lane = sapLanes.get(name);
  if (!lane) return;
  const closing = lane.queue.then(() => closeOpenSession(lane));
  lane.queue = closing.catch(() => undefined);
  await closing;
}

/** The Service Layer did not answer the login: nothing else on that server will. */
export class SapLoginError extends Error {
  constructor(readonly original: unknown) {
    super(original instanceof Error ? original.message : String(original));
  }
}

/** Runs one read with the (reused) session of a company, through the queue of its server. */
async function withCompanySession<R>(companyId: number, read: (session: Awaited<ReturnType<typeof sapLogin>>) => Promise<R>): Promise<R> {
  const slice = currentSlice();
  const company = await prisma.company.findUnique({ where: { id_company: companyId }, select: { sap_endpoints: true } });
  const creds = company ? endpointListo(company.sap_endpoints) : null;
  if (!creds) throw new Error('company without an active Service Layer endpoint');
  const lane = sapLane(sapLaneOf(creds.baseUrl));
  const run = async (): Promise<R> => {
    slice?.checkpoint();
    if (lane.open && (lane.open.companyId !== companyId || Date.now() - lane.open.usedAt > SESSION_IDLE_MS)) await closeOpenSession(lane);
    if (!lane.open) {
      const session = await sapLogin(creds, { timeoutMs: SAP_LOGIN_TIMEOUT_MS, signal: slice?.signal }).catch((error: unknown) => {
        throw new SapLoginError(error);
      });
      lane.open = { companyId, session, usedAt: Date.now() };
    }
    const current = lane.open;
    try {
      return await read(current.session);
    } catch (error) {
      // A failed read may leave the session unusable (expired, 401): start clean next time.
      await closeOpenSession(lane);
      throw error;
    } finally {
      if (lane.open === current) current.usedAt = Date.now();
    }
  };
  const result = lane.queue.then(run, run);
  lane.queue = result.catch(() => undefined);
  scheduleIdleLogout(lane);
  return result;
}

export async function companySapGetAll<T>(companyId: number, path: string, cap: number): Promise<T[]> {
  const slice = currentSlice();
  return withCompanySession(companyId, (session) =>
    sapGetAll<T>(session, path, { cap, timeoutMs: SAP_PAGE_TIMEOUT_MS, signal: slice?.signal, beforePage: slice?.checkpoint })
  );
}

/** Raw text GET of a company (e.g. view.svc/$metadata), same queue and session. */
export async function companySapGetText(companyId: number, path: string): Promise<string> {
  return withCompanySession(companyId, (session) => sapGetText(session, path));
}

export function sourceRuntime(): SourceRuntime {
  return {
    query: runReadQuery,
    sapGetAll: companySapGetAll,
    sapCompanies,
    sapEnabled: (process.env.MY_DASHBOARDS_SAP_SOURCES ?? 'on').trim().toLowerCase() !== 'off',
  };
}

// ---------------------------------------------------------------------------
// Audit and rate limit
// ---------------------------------------------------------------------------

/** Never throws: an audit failure must not break the page, but it is reported in the server log. */
export async function logEvent(e: AuditEvent): Promise<void> {
  try {
    await prisma.dataSourceQueryLog.create({
      data: {
        event: e.event,
        id_page: e.pageId,
        source_key: e.sourceKey,
        viewer_user_id: e.viewerUserId,
        agent_code: e.agentCode ?? null,
        id_company: e.companyId ?? null,
        row_count: e.rowCount ?? null,
        duration_ms: e.durationMs ?? null,
        detail: e.detail ? e.detail.slice(0, 400) : null,
      },
    });
  } catch (error) {
    console.error('[my-dashboards] audit log failed:', error instanceof Error ? error.message : error);
  }
}

export async function countRecentEvents(userId: string, events: string[], seconds: number): Promise<number> {
  const pool = await getPool();
  const request = pool.request().input('u', sql.NVarChar(255), userId).input('s', sql.Int, seconds);
  events.forEach((e, i) => request.input(`e${i}`, sql.NVarChar(20), e));
  const r = await request.query(`${READ}
    SELECT COUNT(*) AS n FROM dbo.data_source_query_log
     WHERE viewer_user_id = @u AND event IN (${events.map((_, i) => `@e${i}`).join(', ')})
       AND created_at >= DATEADD(second, -@s, SYSUTCDATETIME());`);
  return Number(r.recordset?.[0]?.n ?? 0);
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

export interface PageSummary {
  id: number;
  title: string;
  ownerUserId: string;
  ownerName: string | null;
  isOwner: boolean;
  authorAgentCode: string | null;
  updatedAt: string;
  version: number | null;
}

export async function listPagesForViewer(userId: string): Promise<PageSummary[]> {
  const pages = await prisma.generatedPage.findMany({
    where: {
      status: 'active',
      OR: [{ owner_user_id: userId }, { access: { some: { grantee_user_id: userId, status: 'active' } } }],
    },
    orderBy: { updated_at: 'desc' },
    take: 100,
    select: {
      id_page: true,
      title: true,
      owner_user_id: true,
      author_agent_code: true,
      updated_at: true,
      versions: { orderBy: { version: 'desc' }, take: 1, select: { version: true } },
    },
  });
  const ownerIds = [...new Set(pages.map((p) => p.owner_user_id))];
  const owners = ownerIds.length
    ? await prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } })
    : [];
  const names = new Map(owners.map((o) => [o.id, o.name?.trim() ?? null]));
  return pages.map((p) => ({
    id: p.id_page,
    title: p.title,
    ownerUserId: p.owner_user_id,
    ownerName: names.get(p.owner_user_id) ?? null,
    isOwner: p.owner_user_id === userId,
    authorAgentCode: p.author_agent_code,
    updatedAt: p.updated_at.toISOString(),
    version: p.versions[0]?.version ?? null,
  }));
}

export interface StoredPage {
  id: number;
  title: string;
  ownerUserId: string;
  status: string;
  authorAgentCode: string | null;
  spec: string | null;
  version: number | null;
  updatedAt: string;
  /** Company brand theme key (NULL = GSS). */
  theme: string | null;
}

export async function getPage(pageId: number): Promise<StoredPage | null> {
  const page = await prisma.generatedPage.findUnique({ where: { id_page: pageId } });
  if (!page) return null;
  const version = page.current_version_id
    ? await prisma.generatedPageVersion.findUnique({ where: { id_version: page.current_version_id } })
    : null;
  return {
    id: page.id_page,
    title: page.title,
    ownerUserId: page.owner_user_id,
    status: page.status,
    authorAgentCode: page.author_agent_code,
    spec: version?.spec ?? null,
    version: version?.version ?? null,
    updatedAt: page.updated_at.toISOString(),
    theme: page.theme ?? null,
  };
}

/** Owner, or an ACTIVE share for the viewer. Archived pages are invisible. */
export async function canViewPage(page: StoredPage, userId: string): Promise<boolean> {
  if (page.status !== 'active') return false;
  if (page.ownerUserId === userId) return true;
  const share = await prisma.generatedPageAccess.findFirst({
    where: { id_page: page.id, grantee_user_id: userId, status: 'active' },
    select: { id_page_access: true },
  });
  return Boolean(share);
}

export async function countOwnerPages(userId: string): Promise<number> {
  return prisma.generatedPage.count({ where: { owner_user_id: userId, status: 'active' } });
}

/** Creates a page (pageId null) or a new version of an owned page, in one transaction. */
export async function savePageVersion(input: {
  pageId: number | null;
  ownerUserId: string;
  title: string;
  spec: string;
  sourceKeys: string[];
  libraryVersion: string;
  createdBy: string;
  agentCode: string | null;
  /** Brand theme already validated against the owner's companies; null = keep the current one. */
  theme?: string | null;
}): Promise<{ pageId: number; version: number }> {
  return prisma.$transaction(async (tx) => {
    let pageId = input.pageId;
    if (pageId === null) {
      const page = await tx.generatedPage.create({
        data: { title: input.title, owner_user_id: input.ownerUserId, author_agent_code: input.agentCode, status: 'active', theme: input.theme ?? null },
      });
      pageId = page.id_page;
    }
    const last = await tx.generatedPageVersion.findFirst({ where: { id_page: pageId }, orderBy: { version: 'desc' }, select: { version: true } });
    const versionNumber = (last?.version ?? 0) + 1;
    const version = await tx.generatedPageVersion.create({
      data: {
        id_page: pageId,
        version: versionNumber,
        spec: input.spec,
        spec_hash: specHash(input.spec),
        library_version: input.libraryVersion,
        created_by: input.createdBy,
        created_by_agent: input.agentCode,
        sources: { create: input.sourceKeys.map((k) => ({ source_key: k })) },
      },
    });
    await tx.generatedPage.update({
      where: { id_page: pageId },
      data: { current_version_id: version.id_version, title: input.title, updated_at: new Date(), ...(input.theme ? { theme: input.theme } : {}) },
    });
    return { pageId, version: versionNumber };
  });
}

export async function archivePage(pageId: number): Promise<void> {
  await prisma.generatedPage.update({ where: { id_page: pageId }, data: { status: 'archived', updated_at: new Date() } });
}

// ---------------------------------------------------------------------------
// Brand theme
// ---------------------------------------------------------------------------

/** Names of the companies of a person (company_user), for the brand themes they may choose. */
export async function ownerCompanyNames(userId: string): Promise<string[]> {
  const rows = await prisma.companyUser.findMany({ where: { id_user: userId }, select: { company: { select: { company: true } } } });
  return [...new Set(rows.map((r) => r.company.company.trim()))];
}

export async function setPageTheme(pageId: number, theme: string): Promise<void> {
  await prisma.generatedPage.update({ where: { id_page: pageId }, data: { theme, updated_at: new Date() } });
}

/** Logo URL stored for a company (company.company_logo), for brands without a logo file in the repo. */
export async function companyLogoByName(names: readonly string[]): Promise<string | null> {
  if (names.length === 0) return null;
  const wanted = new Set(names.map((n) => n.trim().toUpperCase()));
  // Small table; names in the database may carry stray spaces ("LABORATORIOS RYAN ").
  const rows = await prisma.company.findMany({ where: { company_logo: { not: null } }, select: { company: true, company_logo: true } });
  const url = rows
    .filter((r) => wanted.has(r.company.trim().toUpperCase()))
    .map((r) => r.company_logo?.trim())
    .find((u) => u && /^https:\/\/[^\s"'<>]+$/.test(u));
  return url ?? null;
}

// ---------------------------------------------------------------------------
// Versions ("Editar con IA": live update and undo)
// ---------------------------------------------------------------------------

export interface PageVersionRow {
  idVersion: number;
  version: number;
  createdAt: string;
  createdByName: string | null;
  createdByAgent: string | null;
}

/** Light read for the 3 s polling: current version id, number and author agent (no spec). */
export async function getCurrentVersionInfo(pageId: number): Promise<VersionInfo | null> {
  const page = await prisma.generatedPage.findUnique({ where: { id_page: pageId }, select: { current_version_id: true } });
  if (!page) return null;
  const v = page.current_version_id
    ? await prisma.generatedPageVersion.findUnique({
        where: { id_version: page.current_version_id },
        select: { version: true, created_by_agent: true, created_at: true },
      })
    : null;
  return {
    currentVersionId: page.current_version_id ?? null,
    version: v?.version ?? null,
    createdByAgent: v?.created_by_agent ?? null,
    createdAt: v?.created_at.toISOString() ?? null,
  };
}

export async function listPageVersions(pageId: number, take = 50): Promise<PageVersionRow[]> {
  const rows = await prisma.generatedPageVersion.findMany({
    where: { id_page: pageId },
    orderBy: { version: 'desc' },
    take,
    select: { id_version: true, version: true, created_at: true, created_by: true, created_by_agent: true },
  });
  const ids = [...new Set(rows.map((r) => r.created_by))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const names = new Map(users.map((u) => [u.id, u.name?.trim() ?? null]));
  return rows.map((r) => ({
    idVersion: r.id_version,
    version: r.version,
    createdAt: r.created_at.toISOString(),
    createdByName: names.get(r.created_by) ?? null,
    createdByAgent: r.created_by_agent,
  }));
}

/** Points the page at one of ITS versions (undo / restore). False when the version is not of that page. */
export async function setCurrentVersion(pageId: number, idVersion: number): Promise<boolean> {
  const v = await prisma.generatedPageVersion.findFirst({ where: { id_version: idVersion, id_page: pageId }, select: { id_version: true } });
  if (!v) return false;
  await prisma.generatedPage.update({ where: { id_page: pageId }, data: { current_version_id: idVersion, updated_at: new Date() } });
  return true;
}

// ---------------------------------------------------------------------------
// Sharing
// ---------------------------------------------------------------------------

export async function findShareProcess(): Promise<{ processId: number; companyId: number } | null> {
  const rows = await prisma.$queryRaw<Array<{ id: number; id_company: number }>>`
    SELECT TOP 1 pc.id, ccr.id_company
      FROM process_category pc
      INNER JOIN company_category_request ccr ON ccr.id_category_request = pc.id_category_request
      INNER JOIN company c ON c.id_company = ccr.id_company
     WHERE pc.active = 1 AND LTRIM(RTRIM(pc.process)) = ${SHARE_PROCESS_NAME} AND LTRIM(RTRIM(c.company)) = ${SHARE_COMPANY_NAME}
     ORDER BY pc.id`;
  const r = rows[0];
  return r ? { processId: Number(r.id), companyId: Number(r.id_company) } : null;
}

export async function findActiveUsersByEmail(emails: string[]): Promise<Array<{ id: string; email: string; name: string | null }>> {
  if (emails.length === 0) return [];
  const users = await prisma.user.findMany({
    where: { email: { in: emails }, isActive: true },
    select: { id: true, email: true, name: true },
  });
  return users.map((u) => ({ id: u.id, email: u.email ?? '', name: u.name?.trim() ?? null }));
}

export async function existingShares(pageId: number): Promise<Array<{ granteeUserId: string; status: string }>> {
  const rows = await prisma.generatedPageAccess.findMany({
    where: { id_page: pageId, status: { in: ['pending', 'active'] } },
    select: { grantee_user_id: true, status: true },
  });
  return rows.map((r) => ({ granteeUserId: r.grantee_user_id, status: r.status }));
}

export async function insertPendingShares(pageId: number, granteeIds: string[], requestId: number, requestedBy: string): Promise<void> {
  await prisma.generatedPageAccess.createMany({
    data: granteeIds.map((g) => ({
      id_page: pageId,
      grantee_user_id: g,
      status: 'pending',
      id_request_general: requestId,
      requested_by: requestedBy,
    })),
  });
}

export interface PendingShare {
  accessId: number;
  pageId: number;
  pageTitle: string;
  granteeName: string | null;
  granteeEmail: string | null;
  requestedByName: string | null;
  requestId: number | null;
  createdAt: string;
}

export async function listPendingShares(): Promise<PendingShare[]> {
  const rows = await prisma.generatedPageAccess.findMany({
    where: { status: 'pending' },
    orderBy: { created_at: 'asc' },
    take: 100,
    select: { id_page_access: true, id_page: true, grantee_user_id: true, requested_by: true, id_request_general: true, created_at: true, page: { select: { title: true } } },
  });
  const ids = [...new Set(rows.flatMap((r) => [r.grantee_user_id, r.requested_by]))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  return rows.map((r) => ({
    accessId: r.id_page_access,
    pageId: r.id_page,
    pageTitle: r.page.title,
    granteeName: byId.get(r.grantee_user_id)?.name?.trim() ?? null,
    granteeEmail: byId.get(r.grantee_user_id)?.email ?? null,
    requestedByName: byId.get(r.requested_by)?.name?.trim() ?? null,
    requestId: r.id_request_general,
    createdAt: r.created_at.toISOString(),
  }));
}

/** pending -> active | rejected. Returns false when the row is not pending anymore. */
export async function decideShare(accessId: number, decision: 'active' | 'rejected', decidedBy: string): Promise<boolean> {
  const r = await prisma.generatedPageAccess.updateMany({
    where: { id_page_access: accessId, status: 'pending' },
    data: { status: decision, decided_by: decidedBy, decided_at: new Date() },
  });
  return r.count === 1;
}
