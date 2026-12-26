/**
 * Use cases of "Mis tableros" (open, save, share, decide). Every function
 * receives its dependencies, so the API routes pass the database ones
 * (./server.ts) and the tests pass fakes.
 *
 * Security model agreed with Nicolás Rivera (2026-12-10):
 *   1. pages are private to the owner;
 *   2. a page stores only a definition that references data sources by key;
 *   3. data is read live with the VIEWER's identity and permissions;
 *   4. sources come from an approved catalog with access rules and allowed columns;
 *   5. "Compartir" does not share: it opens a SynerLink request and adds PENDING rows;
 *      an administrator approves them;
 *   6. page views and source queries are audited;
 *   7. limits: rows per source (catalog), sources per page, pages per owner, request rate.
 */
import { allowedSourceKeys } from './access-rules';
import { builderSourceOf, type BuilderSource } from './builder';
import { cleanTitle, PAGE_LIBRARY_VERSION, parsePageDefinition, validatePageDefinition } from './definition';
import { resolvePageTree, type AuditEvent } from './resolve';
import { checkPageFilter, checkSourceParams, SOURCE_REGISTRY, type SourceRuntime } from './sources/registry';
import {
  estimatedQueries,
  parseDashboardState,
  resolveInteractive,
  type DashboardEvent,
  type FactCache,
  type InteractiveResult,
} from './interactive';
import { QueryValidationError } from './model';
import type { ChatUiNode } from '../chat/openui/parse';
import type { AccessRule, CatalogEntry, UserFacts, Viewer } from './types';
import type { PageSummary, PageVersionRow, PendingShare, StoredPage } from './db';
import { canRestoreVersion, previousVersion, type VersionInfo } from './live';
import { allowedThemes, checkTheme, type ThemeKey } from './themes';
import { collectFilterNodes, collectSourceNodes, type PageNode } from './definition';
import { estimateLoad, loadAdvice, type CostSource, type LoadEstimate, type LoadStat } from './load-cost';
import type { SliceLoader } from './loading/slice-loader';
import { brandText } from '../brand/config';

export const MY_DASHBOARDS_LIMITS = {
  /** Source queries per viewer per minute (each SourceTable/Chart/Stat is one query). */
  queriesPerMinute: 120,
  /** Saves per owner per minute (app + MCP). */
  savesPerMinute: 10,
  pagesPerOwner: 30,
  shareTargetsPerRequest: 10,
  /** Excel exports per viewer per minute. */
  exportsPerMinute: 5,
} as const;

export interface MyDashboardsDeps {
  hasMenuAccess(userId: string): Promise<boolean>;
  getUserFacts(viewer: Viewer): Promise<UserFacts>;
  loadCatalog(): Promise<{ catalog: Map<string, CatalogEntry>; rules: AccessRule[] }>;
  runtime(): SourceRuntime;
  logEvent(e: AuditEvent): Promise<void>;
  countRecentEvents(userId: string, events: string[], seconds: number): Promise<number>;
  listPagesForViewer(userId: string): Promise<PageSummary[]>;
  getPage(pageId: number): Promise<StoredPage | null>;
  canViewPage(page: StoredPage, userId: string): Promise<boolean>;
  countOwnerPages(userId: string): Promise<number>;
  savePageVersion(input: {
    pageId: number | null;
    ownerUserId: string;
    title: string;
    spec: string;
    sourceKeys: string[];
    libraryVersion: string;
    createdBy: string;
    agentCode: string | null;
    theme?: string | null;
  }): Promise<{ pageId: number; version: number }>;
  archivePage(pageId: number): Promise<void>;
  getCurrentVersionInfo(pageId: number): Promise<VersionInfo | null>;
  listPageVersions(pageId: number): Promise<PageVersionRow[]>;
  setCurrentVersion(pageId: number, idVersion: number): Promise<boolean>;
  /** Company names of a person (company_user): the brand themes they may choose. */
  ownerCompanyNames(userId: string): Promise<string[]>;
  setPageTheme(pageId: number, theme: string): Promise<void>;
  findShareProcess(): Promise<{ processId: number; companyId: number } | null>;
  findActiveUsersByEmail(emails: string[]): Promise<Array<{ id: string; email: string; name: string | null }>>;
  existingShares(pageId: number): Promise<Array<{ granteeUserId: string; status: string }>>;
  createShareRequest(input: { companyId: number; processId: number; requesterId: string; subject: string; description: string }): Promise<number>;
  insertPendingShares(pageId: number, granteeIds: string[], requestId: number, requestedBy: string): Promise<void>;
  listPendingShares(): Promise<PendingShare[]>;
  decideShare(accessId: number, decision: 'active' | 'rejected', decidedBy: string): Promise<boolean>;
  isAdmin(email: string): Promise<boolean>;
  /**
   * Catalog as THIS viewer sees it (optional): catalog sources add their 'sensitive' fields only
   * for viewers with an explicit grant (lib/data-catalog/entry.ts).
   */
  viewerCatalog?(catalog: Map<string, CatalogEntry>, rules: AccessRule[], facts: UserFacts): Map<string, CatalogEntry>;
  /** Short per-viewer fact cache for the interactive view (optional). */
  factCache?: FactCache;
  /** Loads SAP sources company by company, with stored results shared by every process (optional). */
  slices?: SliceLoader;
  /** Stamp of the installed catalog, part of the key of a stored result. */
  catalogStamp?(): string;
  /** Measured cost of the sources, for the design guard (optional). */
  loadStats?(sourceKeys: string[]): Promise<LoadStat[]>;
}

export class MyDashboardsError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function requireMenu(deps: MyDashboardsDeps, viewer: Viewer): Promise<void> {
  if (!(await deps.hasMenuAccess(viewer.userId))) throw new MyDashboardsError('No tiene habilitado "Mis tableros".', 403);
}

/** Sources the user may use (catalog + access rules), for the editor and dashboard_sources_list. */
export async function listAllowedSources(deps: MyDashboardsDeps, viewer: Viewer): Promise<CatalogEntry[]> {
  const [{ catalog, rules }, facts] = await Promise.all([deps.loadCatalog(), deps.getUserFacts(viewer)]);
  const keys = allowedSourceKeys([...catalog.values()], rules, facts);
  // Only sources the engine can serve (code, or a valid catalog source).
  return [...catalog.values()].filter((e) => keys.has(e.key) && SOURCE_REGISTRY.has(e.key));
}

/**
 * Sources for the visual builder (2026-12-14): the allowed ones, each with the dimensions and
 * measures THIS viewer may see (sensitive fields only with an explicit grant, as when the page opens).
 */
export async function listBuilderSources(deps: MyDashboardsDeps, viewer: Viewer): Promise<BuilderSource[]> {
  const [{ catalog, rules }, facts] = await Promise.all([deps.loadCatalog(), deps.getUserFacts(viewer)]);
  const keys = allowedSourceKeys([...catalog.values()], rules, facts);
  const viewerCatalog = deps.viewerCatalog ? deps.viewerCatalog(catalog, rules, facts) : catalog;
  return [...viewerCatalog.values()]
    .filter((e) => keys.has(e.key) && SOURCE_REGISTRY.has(e.key))
    .map((e) => builderSourceOf(e, SOURCE_REGISTRY.get(e.key)?.model));
}

export async function listPages(deps: MyDashboardsDeps, viewer: Viewer) {
  await requireMenu(deps, viewer);
  return deps.listPagesForViewer(viewer.userId);
}

/** Opens a page for the viewer: access check, rate limit, live resolution with the VIEWER identity, audit. */
export async function openPage(deps: MyDashboardsDeps, viewer: Viewer, pageId: number): Promise<{ page: StoredPage; tree: ChatUiNode; isOwner: boolean }> {
  await requireMenu(deps, viewer);
  const page = await deps.getPage(pageId);
  if (!page || !(await deps.canViewPage(page, viewer.userId))) {
    await deps.logEvent({ event: 'denied', pageId, sourceKey: null, viewerUserId: viewer.userId, detail: 'page' });
    throw new MyDashboardsError('No tiene acceso a este tablero.', 403);
  }
  const parsed = parsePageDefinition(page.spec ?? '');
  if (!parsed.ok) throw new MyDashboardsError('La definición del tablero no es válida.', 422);
  const recent = await deps.countRecentEvents(viewer.userId, ['query'], 60);
  if (recent + parsed.sources.length > MY_DASHBOARDS_LIMITS.queriesPerMinute) {
    await deps.logEvent({ event: 'rate_limited', pageId, sourceKey: null, viewerUserId: viewer.userId, detail: `recent ${recent}` });
    throw new MyDashboardsError('Demasiadas consultas en el último minuto. Espere un momento y vuelva a abrir el tablero.', 429);
  }
  const [{ catalog, rules }, facts] = await Promise.all([deps.loadCatalog(), deps.getUserFacts(viewer)]);
  const allowed = allowedSourceKeys([...catalog.values()], rules, facts);
  const viewerCatalog = deps.viewerCatalog ? deps.viewerCatalog(catalog, rules, facts) : catalog;
  await deps.logEvent({ event: 'page_view', pageId, sourceKey: null, viewerUserId: viewer.userId, detail: `v${page.version ?? 0}` });
  const tree = await resolvePageTree(viewer, parsed.root, {
    catalog: viewerCatalog,
    allowedKeys: allowed,
    runtime: deps.runtime(),
    log: deps.logEvent,
    pageId,
  });
  return { page, tree, isOwner: page.ownerUserId === viewer.userId };
}

/**
 * Cost of a first load of a page for a person: only the sources read company by company count.
 * Never blocks a save by itself: an estimate that cannot be made is null.
 */
async function estimateFor(deps: MyDashboardsDeps, owner: Viewer, root: PageNode, entries: ReadonlyMap<string, CatalogEntry>): Promise<LoadEstimate | null> {
  try {
    const nodes = collectSourceNodes(root);
    const runtime = deps.runtime();
    const sources: CostSource[] = [];
    for (const key of new Set(nodes.map((n) => n.source))) {
      const def = SOURCE_REGISTRY.get(key);
      const entry = entries.get(key);
      const companies = def?.model && entry && def.companySlices ? await def.companySlices(owner, entry, runtime) : null;
      if (!def?.model || !entry || !companies) continue;
      sources.push({
        key,
        label: entry.label,
        companyIds: companies.map((c) => c.id),
        maxMonths: def.model.maxMonths,
        listMonths: Math.min(12, def.model.maxMonths),
        dateDimension: def.model.dateDimension,
      });
    }
    const date = collectFilterNodes(root).find((f) => f.filter === 'date');
    const stats = (await deps.loadStats?.(sources.map((s) => s.key))) ?? [];
    return estimateLoad(nodes, date ? { dimension: date.dimension, months: date.months ?? 6 } : null, sources, stats);
  } catch (error) {
    console.error('[my-dashboards] load estimate:', error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * Saves a private page for `owner` (new page when pageId is null, else a new version of an OWNED page).
 * Validates the allowlist and that every referenced source is allowed FOR THE OWNER.
 * Used by the app API (owner = session user) and by the kronos MCP dashboard_save (owner = person the agent serves).
 */
export async function savePage(
  deps: MyDashboardsDeps,
  owner: Viewer,
  input: { pageId: number | null; title: unknown; spec: unknown; agentCode: string | null; theme?: unknown }
): Promise<{ pageId: number; version: number; sourceKeys: string[]; estimate: LoadEstimate | null; warning: string | null }> {
  await requireMenu(deps, owner);
  let previousSpec: string | null = null;
  const title = cleanTitle(input.title);
  if (!title) throw new MyDashboardsError('Escriba un título para el tablero.', 400);
  if (typeof input.spec !== 'string' || !input.spec.trim()) throw new MyDashboardsError('Falta la definición del tablero.', 400);
  const spec = input.spec.replace(/\r\n/g, '\n').trim();
  const recentSaves = await deps.countRecentEvents(owner.userId, ['save'], 60);
  if (recentSaves >= MY_DASHBOARDS_LIMITS.savesPerMinute) throw new MyDashboardsError('Demasiados guardados seguidos. Espere un minuto.', 429);
  if (input.pageId !== null) {
    const page = await deps.getPage(input.pageId);
    if (!page || page.status !== 'active' || page.ownerUserId !== owner.userId) throw new MyDashboardsError('Solo el dueño puede cambiar este tablero.', 403);
    previousSpec = page.spec;
  } else if ((await deps.countOwnerPages(owner.userId)) >= MY_DASHBOARDS_LIMITS.pagesPerOwner) {
    throw new MyDashboardsError(`Tiene el máximo de ${MY_DASHBOARDS_LIMITS.pagesPerOwner} tableros activos.`, 409);
  }
  let theme: ThemeKey | null = null;
  if (input.theme !== undefined && input.theme !== null && input.theme !== '') {
    const themeCheck = checkTheme(input.theme, await deps.ownerCompanyNames(owner.userId));
    if (!themeCheck.ok) throw new MyDashboardsError(`No se puede usar esa línea gráfica: ${themeCheck.reason}.`, themeCheck.status);
    theme = themeCheck.theme;
  }
  const sources = await listAllowedSources(deps, owner);
  const check = validatePageDefinition(spec, {
    allowedSourceKeys: new Set(sources.map((s) => s.key)),
    checkParams: checkSourceParams,
    checkFilter: checkPageFilter,
  });
  if (!check.ok) {
    await deps.logEvent({ event: 'denied', pageId: input.pageId, sourceKey: null, viewerUserId: owner.userId, agentCode: input.agentCode, detail: `save: ${check.reason}` });
    throw new MyDashboardsError(
      check.status === 403 ? `La definición usa un origen de datos que el dueño no puede usar (${check.reason}).` : `La definición no es válida: ${check.reason}.`,
      check.status
    );
  }
  const entries = new Map(sources.map((s) => [s.key, s]));
  const parsed = parsePageDefinition(spec);
  const estimate = parsed.ok ? await estimateFor(deps, owner, parsed.root, entries) : null;
  const warning = estimate ? loadAdvice(estimate) : null;
  if (estimate?.level === 'heavy') {
    // A page that was already heavy may be changed as long as it does not get heavier.
    const before = previousSpec ? parsePageDefinition(previousSpec) : null;
    const current = before?.ok ? await estimateFor(deps, owner, before.root, entries) : null;
    if (!current || estimate.seconds > current.seconds) {
      await deps.logEvent({ event: 'denied', pageId: input.pageId, sourceKey: null, viewerUserId: owner.userId, agentCode: input.agentCode, detail: `save: heavy ${estimate.seconds}s` });
      throw new MyDashboardsError(`El tablero no se guardó porque es demasiado pesado. ${warning}`, 422);
    }
  }
  const saved = await deps.savePageVersion({
    pageId: input.pageId,
    ownerUserId: owner.userId,
    title,
    spec,
    sourceKeys: check.sourceKeys,
    libraryVersion: PAGE_LIBRARY_VERSION,
    createdBy: owner.userId,
    agentCode: input.agentCode,
    theme,
  });
  await deps.logEvent({ event: 'save', pageId: saved.pageId, sourceKey: null, viewerUserId: owner.userId, agentCode: input.agentCode, detail: `v${saved.version} ${check.sourceKeys.join(',')}` });
  return { ...saved, sourceKeys: check.sourceKeys, estimate, warning };
}

/** Page meta for the interactive view (no data resolution). */
export async function openPageMeta(deps: MyDashboardsDeps, viewer: Viewer, pageId: number): Promise<{ page: StoredPage; isOwner: boolean }> {
  await requireMenu(deps, viewer);
  const page = await deps.getPage(pageId);
  if (!page || !(await deps.canViewPage(page, viewer.userId))) {
    await deps.logEvent({ event: 'denied', pageId, sourceKey: null, viewerUserId: viewer.userId, detail: 'page' });
    throw new MyDashboardsError('No tiene acceso a este tablero.', 403);
  }
  await deps.logEvent({ event: 'page_view', pageId, sourceKey: null, viewerUserId: viewer.userId, detail: `v${page.version ?? 0} interactive` });
  return { page, isOwner: page.ownerUserId === viewer.userId };
}

/**
 * Interactive view / export of a page: the browser state (filters, cross-filters,
 * date range, drill, pivot) is validated against the source models and the data
 * is resolved NOW with the VIEWER's identity. Same access checks as openPage.
 */
export async function queryPage(
  deps: MyDashboardsDeps,
  viewer: Viewer,
  pageId: number,
  rawState: unknown,
  mode: 'view' | 'export' = 'view',
  progress: { onEvent?: (event: DashboardEvent) => void; signal?: AbortSignal } = {}
): Promise<InteractiveResult & { page: StoredPage }> {
  await requireMenu(deps, viewer);
  const page = await deps.getPage(pageId);
  if (!page || !(await deps.canViewPage(page, viewer.userId))) {
    await deps.logEvent({ event: 'denied', pageId, sourceKey: null, viewerUserId: viewer.userId, detail: mode === 'export' ? 'export page' : 'page' });
    throw new MyDashboardsError('No tiene acceso a este tablero.', 403);
  }
  const parsed = parsePageDefinition(page.spec ?? '');
  if (!parsed.ok) throw new MyDashboardsError('La definición del tablero no es válida.', 422);
  let state;
  try {
    state = parseDashboardState(rawState);
  } catch (error) {
    if (error instanceof QueryValidationError) {
      await deps.logEvent({ event: 'denied', pageId, sourceKey: null, viewerUserId: viewer.userId, detail: `state: ${error.message}`.slice(0, 400) });
      throw new MyDashboardsError('Los filtros enviados no son válidos.', 400);
    }
    throw error;
  }
  if (mode === 'export') {
    const recentExports = await deps.countRecentEvents(viewer.userId, ['export'], 60);
    if (recentExports >= MY_DASHBOARDS_LIMITS.exportsPerMinute) {
      await deps.logEvent({ event: 'rate_limited', pageId, sourceKey: null, viewerUserId: viewer.userId, detail: `export recent ${recentExports}` });
      throw new MyDashboardsError('Demasiadas exportaciones seguidas. Espere un minuto.', 429);
    }
  }
  const recent = await deps.countRecentEvents(viewer.userId, ['query'], 60);
  if (recent + estimatedQueries(parsed.root) > MY_DASHBOARDS_LIMITS.queriesPerMinute) {
    await deps.logEvent({ event: 'rate_limited', pageId, sourceKey: null, viewerUserId: viewer.userId, detail: `recent ${recent}` });
    throw new MyDashboardsError('Demasiadas consultas en el último minuto. Espere un momento y vuelva a intentar.', 429);
  }
  const [{ catalog, rules }, facts] = await Promise.all([deps.loadCatalog(), deps.getUserFacts(viewer)]);
  const allowed = allowedSourceKeys([...catalog.values()], rules, facts);
  const viewerCatalog = deps.viewerCatalog ? deps.viewerCatalog(catalog, rules, facts) : catalog;
  const result = await resolveInteractive(viewer, parsed.root, state, {
    catalog: viewerCatalog,
    allowedKeys: allowed,
    runtime: deps.runtime(),
    log: deps.logEvent,
    pageId,
    cache: deps.factCache,
    slices: deps.slices,
    stamp: deps.catalogStamp?.(),
    mode,
    ...progress,
  });
  return { ...result, page };
}

async function requireViewable(deps: MyDashboardsDeps, viewer: Viewer, pageId: number): Promise<StoredPage> {
  await requireMenu(deps, viewer);
  const page = await deps.getPage(pageId);
  if (!page || !(await deps.canViewPage(page, viewer.userId))) throw new MyDashboardsError('No tiene acceso a este tablero.', 403);
  return page;
}

/**
 * Current version of a page, for the live view (polled every 3 s while "Editar con IA" is open).
 * Same access check as opening the page; it is NOT audited (it reads no data and no definition).
 */
export async function pageVersionInfo(deps: MyDashboardsDeps, viewer: Viewer, pageId: number): Promise<VersionInfo> {
  await requireViewable(deps, viewer, pageId);
  const info = await deps.getCurrentVersionInfo(pageId);
  if (!info) throw new MyDashboardsError('No tiene acceso a este tablero.', 403);
  return info;
}

/** Version history: the owner sees every version; anyone else only learns the current one. */
export async function pageVersions(
  deps: MyDashboardsDeps,
  viewer: Viewer,
  pageId: number
): Promise<{ isOwner: boolean; current: VersionInfo; versions: PageVersionRow[]; canUndo: boolean }> {
  const page = await requireViewable(deps, viewer, pageId);
  const current = await deps.getCurrentVersionInfo(pageId);
  if (!current) throw new MyDashboardsError('No tiene acceso a este tablero.', 403);
  const isOwner = canRestoreVersion(page, viewer.userId);
  const versions = isOwner ? await deps.listPageVersions(pageId) : [];
  return { isOwner, current, versions, canUndo: isOwner && previousVersion(versions, current.currentVersionId) !== null };
}

/**
 * "Deshacer" (target 'previous') or restore a chosen version (target = id_version). Owner only.
 * It does not create a version: it moves current_version_id, so a later save (app or MCP) still
 * gets the next version number. Audited as a 'save' event ("restore vX -> vY").
 */
export async function restorePageVersion(
  deps: MyDashboardsDeps,
  viewer: Viewer,
  pageId: number,
  target: unknown
): Promise<{ idVersion: number; version: number }> {
  await requireMenu(deps, viewer);
  const page = await deps.getPage(pageId);
  if (!canRestoreVersion(page, viewer.userId)) {
    await deps.logEvent({ event: 'denied', pageId, sourceKey: null, viewerUserId: viewer.userId, detail: 'restore version' });
    throw new MyDashboardsError('Solo el dueño puede deshacer cambios de este tablero.', 403);
  }
  const recentSaves = await deps.countRecentEvents(viewer.userId, ['save'], 60);
  if (recentSaves >= MY_DASHBOARDS_LIMITS.savesPerMinute) throw new MyDashboardsError('Demasiados cambios seguidos. Espere un minuto.', 429);
  const [current, versions] = await Promise.all([deps.getCurrentVersionInfo(pageId), deps.listPageVersions(pageId)]);
  const chosen =
    target === 'previous'
      ? previousVersion(versions, current?.currentVersionId ?? null)
      : typeof target === 'number' && Number.isInteger(target)
        ? versions.find((v) => v.idVersion === target) ?? null
        : null;
  if (!chosen) throw new MyDashboardsError(target === 'previous' ? 'No hay una versión anterior.' : 'Esa versión no existe.', target === 'previous' ? 409 : 404);
  if (chosen.idVersion === current?.currentVersionId) return { idVersion: chosen.idVersion, version: chosen.version };
  if (!(await deps.setCurrentVersion(pageId, chosen.idVersion))) throw new MyDashboardsError('Esa versión no existe.', 404);
  await deps.logEvent({
    event: 'save',
    pageId,
    sourceKey: null,
    viewerUserId: viewer.userId,
    detail: `restore v${current?.version ?? '?'} -> v${chosen.version}${target === 'previous' ? ' (undo)' : ''}`,
  });
  return { idVersion: chosen.idVersion, version: chosen.version };
}

/** Brand themes the OWNER may choose for their pages (their companies). */
export async function themeOptions(deps: MyDashboardsDeps, owner: Viewer): Promise<ThemeKey[]> {
  return allowedThemes(await deps.ownerCompanyNames(owner.userId));
}

/** Changes the brand theme of an owned page ("Línea gráfica"): validated against the owner's companies. */
export async function setOwnedPageTheme(deps: MyDashboardsDeps, owner: Viewer, pageId: number, value: unknown): Promise<ThemeKey> {
  await requireMenu(deps, owner);
  const page = await deps.getPage(pageId);
  if (!page || page.status !== 'active' || page.ownerUserId !== owner.userId) throw new MyDashboardsError('Solo el dueño puede cambiar la línea gráfica.', 403);
  const check = checkTheme(value, await deps.ownerCompanyNames(owner.userId));
  if (!check.ok) {
    await deps.logEvent({ event: 'denied', pageId, sourceKey: null, viewerUserId: owner.userId, detail: `theme: ${check.reason}`.slice(0, 400) });
    throw new MyDashboardsError(`No se puede usar esa línea gráfica: ${check.reason}.`, check.status);
  }
  if (!check.theme) throw new MyDashboardsError('Elija una línea gráfica.', 400);
  await deps.setPageTheme(pageId, check.theme);
  await deps.logEvent({ event: 'save', pageId, sourceKey: null, viewerUserId: owner.userId, detail: `theme ${page.theme ?? 'gss'} -> ${check.theme}` });
  return check.theme;
}

export async function archiveOwnedPage(deps: MyDashboardsDeps, owner: Viewer, pageId: number): Promise<void> {
  await requireMenu(deps, owner);
  const page = await deps.getPage(pageId);
  if (!page || page.ownerUserId !== owner.userId) throw new MyDashboardsError('Solo el dueño puede archivar este tablero.', 403);
  await deps.archivePage(pageId);
}

function normalizeEmails(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,;]+/) : [];
  return [...new Set(list.map((e) => String(e).trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))];
}

/**
 * "Compartir": does NOT share. Creates a SynerLink request in the GSS workflow
 * "Solicitud para compartir tablero" and PENDING access rows linked to it.
 */
export async function requestShare(
  deps: MyDashboardsDeps,
  owner: Viewer,
  input: { pageId: number; emails: unknown; reason: unknown }
): Promise<{ requestId: number; pending: number; skipped: string[] }> {
  await requireMenu(deps, owner);
  const page = await deps.getPage(input.pageId);
  if (!page || page.status !== 'active' || page.ownerUserId !== owner.userId) throw new MyDashboardsError('Solo el dueño puede pedir compartir este tablero.', 403);
  const emails = normalizeEmails(input.emails).filter((e) => e !== owner.email.trim().toLowerCase());
  if (emails.length === 0) throw new MyDashboardsError(brandText('Escriba al menos un correo de SynerLink.'), 400);
  if (emails.length > MY_DASHBOARDS_LIMITS.shareTargetsPerRequest) {
    throw new MyDashboardsError(`Máximo ${MY_DASHBOARDS_LIMITS.shareTargetsPerRequest} personas por solicitud.`, 400);
  }
  const users = await deps.findActiveUsersByEmail(emails);
  const found = new Set(users.map((u) => u.email.trim().toLowerCase()));
  const skipped = emails.filter((e) => !found.has(e));
  const already = new Set((await deps.existingShares(page.id)).map((s) => s.granteeUserId));
  const targets = users.filter((u) => u.id !== owner.userId && !already.has(u.id));
  if (targets.length === 0) throw new MyDashboardsError(brandText('Esas personas no existen en SynerLink o ya tienen el tablero (o una solicitud pendiente).'), 409);
  const proc = await deps.findShareProcess();
  if (!proc) throw new MyDashboardsError('El flujo "Solicitud para compartir tablero" no está configurado.', 503);
  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 500) : '';
  const parsed = parsePageDefinition(page.spec ?? '');
  const sourceKeys = parsed.ok ? [...new Set(parsed.sources.map((s) => s.source))] : [];
  const description = [
    `Tablero #${page.id} "${page.title}" (versión ${page.version ?? 0}).`,
    `Compartir con: ${targets.map((t) => `${t.name ?? t.email} <${t.email}>`).join(', ')}.`,
    `Orígenes de datos: ${sourceKeys.join(', ') || 'ninguno'}. Cada persona verá solo SUS datos, con SUS permisos.`,
    reason ? `Motivo: ${reason}` : '',
    'Al aprobar, el administrador activa el acceso en Mis tableros > Solicitudes para compartir.',
  ]
    .filter(Boolean)
    .join('\n');
  const requestId = await deps.createShareRequest({
    companyId: proc.companyId,
    processId: proc.processId,
    requesterId: owner.userId,
    subject: `Compartir tablero "${page.title}"`.slice(0, 250),
    description: description.slice(0, 1000),
  });
  await deps.insertPendingShares(page.id, targets.map((t) => t.id), requestId, owner.userId);
  await deps.logEvent({ event: 'share', pageId: page.id, sourceKey: null, viewerUserId: owner.userId, detail: `request ${requestId}: ${targets.length} pending` });
  return { requestId, pending: targets.length, skipped };
}

export async function listShareQueue(deps: MyDashboardsDeps, viewer: Viewer): Promise<PendingShare[] | null> {
  if (!(await deps.isAdmin(viewer.email))) return null;
  return deps.listPendingShares();
}

/** Pilot approval (manual): only administrators. */
export async function decideShareRequest(deps: MyDashboardsDeps, viewer: Viewer, accessId: number, decision: unknown): Promise<void> {
  if (!(await deps.isAdmin(viewer.email))) throw new MyDashboardsError('Solo un administrador aprueba el acceso a tableros.', 403);
  if (decision !== 'approve' && decision !== 'reject') throw new MyDashboardsError('Decisión no válida.', 400);
  const ok = await deps.decideShare(accessId, decision === 'approve' ? 'active' : 'rejected', viewer.userId);
  if (!ok) throw new MyDashboardsError('Esa solicitud ya no está pendiente.', 409);
}
