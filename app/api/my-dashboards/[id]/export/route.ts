import { NextRequest, NextResponse } from 'next/server';
import { buildDashboardWorkbook, describeFilters } from '../../../../../lib/my-dashboards/export-xlsx';
import { parseDashboardState } from '../../../../../lib/my-dashboards/interactive';
import { queryPage } from '../../../../../lib/my-dashboards/service';
import { dbDeps, errorResponse, NO_STORE, parseId, sessionViewer } from '../../../../../lib/my-dashboards/server';

/**
 * Excel (.xlsx) of the CURRENT view (same state as /query). Rows are scoped to the viewer,
 * capped by data_source.max_rows, without sensitive columns, and the export is audited.
 */
type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Tablero inválido' }, { status: 400, headers: NO_STORE });
    const body = await request.json().catch(() => null);
    const started = Date.now();
    const result = await queryPage(dbDeps, viewer, id, body, 'export');
    const state = parseDashboardState(body);
    const labels: Record<string, string> = Object.fromEntries(result.slicers.map((s) => [s.dimension, s.label]));
    for (const b of result.blocks) if (b.interaction) labels[b.interaction.dimension] ??= b.interaction.dimensionLabel;
    const { buffer, summary } = await buildDashboardWorkbook(result.page.title, result, {
      viewerEmail: viewer.email,
      filtersText: describeFilters(state, labels),
      generatedAt: new Date(),
    });
    await dbDeps.logEvent({
      event: 'export',
      pageId: id,
      sourceKey: null,
      viewerUserId: viewer.userId,
      rowCount: summary.rows,
      durationMs: Date.now() - started,
      detail: `xlsx sheets=${summary.sheets} blocks=${result.blocks.length}`,
    });
    const fileName = `tablero-${id}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        ...NO_STORE,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${fileName}"`,
      },
    });
  } catch (error) {
    return errorResponse(error, 'POST export');
  }
}
