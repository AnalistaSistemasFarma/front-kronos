/**
 * Database-backed dependencies of the admin screen "Catálogo de datos" (server only).
 */
import 'server-only';
import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../app/api/auth/[...nextauth]/route';
import * as mdb from '../my-dashboards/db';
import { CODE_SOURCE_REGISTRY } from '../my-dashboards/sources/registry';
import { CatalogAdminError, type Admin, type CatalogAdminDeps } from './admin';
import { listConnections } from './connections';
import { catalogRuntime } from './loader';
import * as db from './db';
import { invalidateCatalogSources } from './registry-layer';

export const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export const catalogAdminDeps: CatalogAdminDeps = {
  canManage: db.canManageCatalog,
  connections: listConnections,
  listViews: db.listViews,
  viewColumns: db.viewColumns,
  loadConfigs: db.loadCatalogConfigs,
  loadCatalog: mdb.loadCatalog,
  codeSourceKeys: () => [...CODE_SOURCE_REGISTRY.keys()],
  createSource: db.createSource,
  suggestFields: db.suggestFields,
  updateSource: db.updateSource,
  replaceFields: db.replaceFields,
  replaceRules: db.replaceRules,
  listAccess: db.listAccess,
  replaceAccess: db.replaceAccess,
  listChanges: db.listChanges,
  logPreview: db.logPreview,
  invalidate: invalidateCatalogSources,
  viewerByEmail: mdb.getViewerByEmail,
  userFacts: mdb.getUserFacts,
  runtime: catalogRuntime(),
  listValueMap: db.listValueMap,
  saveValueMapRow: db.saveValueMapRow,
  deleteValueMapRow: db.deleteValueMapRow,
  sapCompanies: mdb.sapCompanies,
};

/** Administrator of the current session (id + email), or null (401). */
export async function sessionAdmin(): Promise<Admin | null> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return null;
  const viewer = await mdb.getViewerByEmail(email);
  return viewer ? { userId: viewer.userId, email: viewer.email || email } : null;
}

export function catalogErrorResponse(error: unknown, scope: string): NextResponse {
  if (error instanceof CatalogAdminError) return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE });
  if (error instanceof db.CatalogConflictError) return NextResponse.json({ error: error.message }, { status: 409, headers: NO_STORE });
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[data-catalog] ${scope}:`, message);
  if (/Invalid object name 'dbo\.data_catalog|Invalid column name 'can_view_sensitive'/i.test(message)) {
    return NextResponse.json({ error: 'Falta aplicar en esta base el script del catálogo de datos (2026-12-10-data-catalog).' }, { status: 503, headers: NO_STORE });
  }
  return NextResponse.json({ error: 'Error interno' }, { status: 500, headers: NO_STORE });
}

export function parseSourceId(value: string): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}
