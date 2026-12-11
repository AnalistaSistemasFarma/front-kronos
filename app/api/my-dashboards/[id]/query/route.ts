import { NextRequest, NextResponse } from 'next/server';
import { queryPage } from '../../../../../lib/my-dashboards/service';
import { dbDeps, errorResponse, NO_STORE, parseId, sessionViewer } from '../../../../../lib/my-dashboards/server';

/**
 * Interactive view of a page.
 *   POST { filters, crossFilters, dateRange, drill, pivots, fresh } -> { layout, blocks, slicers, refreshedAt }
 * The state only carries dimension keys and values; the server validates them against the
 * source models and resolves the data with the VIEWER's identity.
 */
type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Tablero inválido' }, { status: 400, headers: NO_STORE });
    const body = await request.json().catch(() => null);
    const { layout, blocks, slicers, refreshedAt } = await queryPage(dbDeps, viewer, id, body, 'view');
    return NextResponse.json({ layout, blocks, slicers, refreshedAt }, { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, 'POST query');
  }
}
