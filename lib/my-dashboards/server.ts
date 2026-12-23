/**
 * Database-backed dependencies of "Mis tableros" for the API routes (server only).
 */
import 'server-only';
import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../app/api/auth/[...nextauth]/route';
import { checkAdminPrivileges } from '../access-control';
import { createGeneralRequest } from '../requests-general/createGeneralRequest';
import { isProcessBlockedError } from '../requests-general/processBlock';
import * as db from './db';
import { memoryFactCache, type FactCache } from './interactive';
import { createSliceLoader, type SliceLoader } from './loading/slice-loader';
import { runInSliceContext } from './loading/context';
import { describeLoadError } from './loading/errors';
import { dbLaneLease, dbSliceStore, readLoadStats } from './loading/store-db';
import { catalogStamp, installedCatalogSource } from '../data-catalog/registry-layer';
import { entriesForViewer } from '../data-catalog/entry';
import type { BuiltCatalogSource } from '../data-catalog/source-factory';
import { MyDashboardsError, type MyDashboardsDeps } from './service';
import type { Viewer } from './types';

declare global {
  // One per process: every route bundle must share the same loads in flight.
  var __dashboardSliceLoader: SliceLoader | undefined;
}

export const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export const dbDeps: MyDashboardsDeps = {
  hasMenuAccess: db.hasMenuAccess,
  getUserFacts: db.getUserFacts,
  loadCatalog: db.loadCatalog,
  runtime: db.sourceRuntime,
  logEvent: db.logEvent,
  countRecentEvents: db.countRecentEvents,
  listPagesForViewer: db.listPagesForViewer,
  getPage: db.getPage,
  canViewPage: db.canViewPage,
  countOwnerPages: db.countOwnerPages,
  savePageVersion: db.savePageVersion,
  archivePage: db.archivePage,
  getCurrentVersionInfo: db.getCurrentVersionInfo,
  listPageVersions: db.listPageVersions,
  setCurrentVersion: db.setCurrentVersion,
  ownerCompanyNames: db.ownerCompanyNames,
  setPageTheme: db.setPageTheme,
  findShareProcess: db.findShareProcess,
  findActiveUsersByEmail: db.findActiveUsersByEmail,
  existingShares: db.existingShares,
  async createShareRequest(input) {
    const { id_request } = await createGeneralRequest({
      company: input.companyId,
      subject: input.subject,
      descripcion: input.description,
      process: input.processId,
      createdby: input.requesterId,
      url: '/process/my-dashboards',
      formValues: [],
    }).catch((e: unknown) => {
      if (isProcessBlockedError(e)) throw new MyDashboardsError(e.message, e.status);
      throw e;
    });
    return Number(id_request);
  },
  insertPendingShares: db.insertPendingShares,
  listPendingShares: db.listPendingShares,
  decideShare: db.decideShare,
  isAdmin: checkAdminPrivileges,
  viewerCatalog(catalog, rules, facts) {
    const built = new Map<string, BuiltCatalogSource>();
    for (const key of catalog.keys()) {
      const b = installedCatalogSource(key);
      if (b) built.set(key, b);
    }
    return built.size ? entriesForViewer(catalog, built, rules, facts) : catalog;
  },
  // Sources that filter by person (SQL views) are cached 2 minutes per viewer + source + window ("Actualizar" skips it). The key carries the
  // catalog stamp: any change in "Catálogo de datos" (fields, rules, access) misses the old entries at once.
  factCache: stampedFactCache(memoryFactCache(120_000, 40)),
  slices: (globalThis.__dashboardSliceLoader ??= createSliceLoader({
    store: dbSliceStore,
    lease: dbLaneLease,
    runInContext: runInSliceContext,
    describe: describeLoadError,
    beforeRelease: db.closeLaneSession,
  })),
  catalogStamp: () => catalogStamp() ?? '-',
  loadStats: readLoadStats,
};

function stampedFactCache(inner: FactCache): FactCache {
  const prefix = () => `${catalogStamp() ?? '-'}#`;
  return {
    get: (key) => inner.get(prefix() + key),
    put: (key, value) => inner.put(prefix() + key, value),
  };
}

/** Viewer of the current session, or null (401). */
export async function sessionViewer(): Promise<Viewer | null> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return null;
  return db.getViewerByEmail(email);
}

/** Maps errors to JSON responses without leaking internals. */
export function errorResponse(error: unknown, scope: string): NextResponse {
  if (error instanceof MyDashboardsError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE });
  }
  console.error(`[my-dashboards] ${scope}:`, error instanceof Error ? error.message : error);
  return NextResponse.json({ error: 'Error interno' }, { status: 500, headers: NO_STORE });
}

export function parseId(value: string): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}
