import { NextRequest, NextResponse } from 'next/server';
import { pageVersionInfo, pageVersions, restorePageVersion } from '../../../../../lib/my-dashboards/service';
import { dbDeps, errorResponse, NO_STORE, parseId, sessionViewer } from '../../../../../lib/my-dashboards/server';

/**
 * Versions of a "Mis tableros" page ("Editar con IA", 2026-12-10).
 *   GET ?current=1 -> { currentVersionId, version, createdByAgent, createdAt }   (3 s polling; not audited)
 *   GET            -> { isOwner, current, versions (owner only), canUndo }
 *   POST { action: 'undo' } | { idVersion } -> moves the current version (owner only; audited)
 */
type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Tablero inválido' }, { status: 400, headers: NO_STORE });
    if (request.nextUrl.searchParams.get('current') === '1') {
      return NextResponse.json(await pageVersionInfo(dbDeps, viewer, id), { headers: NO_STORE });
    }
    return NextResponse.json(await pageVersions(dbDeps, viewer, id), { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, 'GET versions');
  }
}

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Tablero inválido' }, { status: 400, headers: NO_STORE });
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; idVersion?: unknown };
    const target = body.action === 'undo' ? 'previous' : body.idVersion;
    const restored = await restorePageVersion(dbDeps, viewer, id, target);
    return NextResponse.json(restored, { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, 'POST versions');
  }
}
