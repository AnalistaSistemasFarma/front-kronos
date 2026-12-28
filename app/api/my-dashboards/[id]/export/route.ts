import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { buildDashboardWorkbook, describeFilters, describeSources } from '../../../../../lib/my-dashboards/export-xlsx';
import { buildDeckModel, renderDeck } from '../../../../../lib/my-dashboards/export-pptx';
import { parseDashboardState } from '../../../../../lib/my-dashboards/interactive';
import { queryPage } from '../../../../../lib/my-dashboards/service';
import { dbDeps, errorResponse, NO_STORE, parseId, sessionViewer } from '../../../../../lib/my-dashboards/server';
import { themeOf, type DashboardTheme } from '../../../../../lib/my-dashboards/themes';
import { brandDocumentLogo } from '../../../../../lib/brand/assets';

/**
 * Export of the CURRENT view (same state as /query):
 *   POST            -> Excel (.xlsx), one sheet per block.
 *   POST ?format=pptx -> PowerPoint (.pptx) with the page's brand theme: title, KPIs, native charts, tables.
 * Rows are scoped to the viewer, capped by data_source.max_rows (and the deck caps), without
 * sensitive columns; the export is rate limited and audited (event 'export', detail with the format).
 */
type Ctx = { params: Promise<{ id: string }> };

/** Brand logo for the slides as a data URL (PNG from /public), or null. */
async function officeLogo(theme: DashboardTheme): Promise<string | null> {
  const brandLogo = theme.key === 'gss' ? brandDocumentLogo('light') : null;
  if (brandLogo) return `data:image/png;base64,${brandLogo.toString('base64')}`;
  if (!theme.officeLogo || !/^\/brands\/[a-z0-9-]+\/[a-z0-9-]+\.png$/.test(theme.officeLogo)) return null;
  try {
    // The path comes from the fixed theme catalog and was checked by the pattern above.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    const bytes = await readFile(path.join(process.cwd(), 'public', theme.officeLogo));
    return `data:image/png;base64,${bytes.toString('base64')}`;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Tablero inválido' }, { status: 400, headers: NO_STORE });
    const format = request.nextUrl.searchParams.get('format') === 'pptx' ? 'pptx' : 'xlsx';
    const body = await request.json().catch(() => null);
    const started = Date.now();
    const result = await queryPage(dbDeps, viewer, id, body, 'export');
    const state = parseDashboardState(body);
    const labels: Record<string, string> = Object.fromEntries(result.slicers.map((s) => [s.dimension, s.label]));
    for (const b of result.blocks) if (b.interaction) labels[b.interaction.dimension] ??= b.interaction.dimensionLabel;
    const filtersText = [describeFilters(state, labels), describeSources(result.sources, Date.now())].filter(Boolean).join(' · ');
    const day = new Date().toISOString().slice(0, 10);

    if (format === 'pptx') {
      const theme = themeOf(result.page.theme);
      const model = buildDeckModel(result.page.title, result, { viewerEmail: viewer.email, filtersText, generatedAt: new Date(), themeLabel: theme.label });
      const buffer = await renderDeck(model, theme, await officeLogo(theme));
      await dbDeps.logEvent({
        event: 'export',
        pageId: id,
        sourceKey: null,
        viewerUserId: viewer.userId,
        rowCount: model.rows,
        durationMs: Date.now() - started,
        detail: `pptx slides=${model.slides.length} blocks=${result.blocks.length} theme=${theme.key}`,
      });
      return new NextResponse(new Uint8Array(buffer), {
        headers: {
          ...NO_STORE,
          'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'Content-Disposition': `attachment; filename="tablero-${id}-${day}.pptx"`,
        },
      });
    }

    const { buffer, summary } = await buildDashboardWorkbook(result.page.title, result, {
      viewerEmail: viewer.email,
      filtersText,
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
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        ...NO_STORE,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="tablero-${id}-${day}.xlsx"`,
      },
    });
  } catch (error) {
    return errorResponse(error, 'POST export');
  }
}
