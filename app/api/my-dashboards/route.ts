import { NextRequest, NextResponse } from 'next/server';
import { listBuilderSources, listPages, listShareQueue, savePage } from '../../../lib/my-dashboards/service';
import { dbDeps, errorResponse, NO_STORE, sessionViewer } from '../../../lib/my-dashboards/server';

/**
 * "Mis tableros" (pilot 2026-12-10).
 *   GET  -> { pages, sources, shareQueue }  pages = own + shared with me (active); shareQueue only for administrators;
 *           sources = allowed sources with the dimensions and measures the viewer may see (visual builder)
 *   POST { title, spec } -> { pageId, version }  creates a PRIVATE page owned by the session user
 * Access: subprocess /process/my-dashboards. 401 without session, 403 without the subprocess.
 */
export async function GET() {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const pages = await listPages(dbDeps, viewer);
    // sources carry the model the viewer may see (visual builder, 2026-12-14): never sensitive fields without a grant.
    const [sources, shareQueue] = await Promise.all([listBuilderSources(dbDeps, viewer), listShareQueue(dbDeps, viewer)]);
    return NextResponse.json(
      {
        pages,
        sources,
        shareQueue,
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    return errorResponse(error, 'GET list');
  }
}

export async function POST(request: NextRequest) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const body = await request.json().catch(() => ({}));
    const saved = await savePage(dbDeps, viewer, { pageId: null, title: body?.title, spec: body?.spec, agentCode: null });
    return NextResponse.json(saved, { status: 201, headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, 'POST create');
  }
}
