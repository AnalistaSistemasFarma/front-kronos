import { NextRequest, NextResponse } from 'next/server';
import { archiveOwnedPage, openPage, openPageMeta, savePage, setOwnedPageTheme, themeOptions } from '../../../../lib/my-dashboards/service';
import { companyLogoByName } from '../../../../lib/my-dashboards/db';
import { themeOf } from '../../../../lib/my-dashboards/themes';
import { dbDeps, errorResponse, NO_STORE, parseId, sessionViewer } from '../../../../lib/my-dashboards/server';

/**
 * One page of "Mis tableros".
 *   GET    -> { id, title, isOwner, version, spec (owner only), tree }  tree = data resolved NOW with the VIEWER's permissions
 *   GET ?meta=1 -> same without tree (the interactive view loads data through ./query)
 *   PUT    { title, spec, theme? } -> new version (owner only)
 *   PATCH  { theme } -> brand theme ("Línea gráfica"), validated against the owner's companies
 *   DELETE -> archive (owner only)
 */
type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Tablero inválido' }, { status: 400, headers: NO_STORE });
    if (request.nextUrl.searchParams.get('meta') === '1') {
      const { page, isOwner } = await openPageMeta(dbDeps, viewer, id);
      const theme = themeOf(page.theme);
      // Brands without a logo file in the repo use the logo stored for the company (company.company_logo).
      const companyLogo = theme.logo ? null : await companyLogoByName(theme.companyNames);
      return NextResponse.json(
        {
          id: page.id,
          title: page.title,
          isOwner,
          version: page.version,
          authorAgentCode: page.authorAgentCode,
          updatedAt: page.updatedAt,
          spec: isOwner ? page.spec : null,
          theme: theme.key,
          companyLogo,
          themeOptions: isOwner ? await themeOptions(dbDeps, viewer) : [],
        },
        { headers: NO_STORE }
      );
    }
    const { page, tree, isOwner } = await openPage(dbDeps, viewer, id);
    return NextResponse.json(
      {
        id: page.id,
        title: page.title,
        isOwner,
        version: page.version,
        authorAgentCode: page.authorAgentCode,
        updatedAt: page.updatedAt,
        // The definition is shown only to the owner (it is their design; others only see the result).
        spec: isOwner ? page.spec : null,
        tree,
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    return errorResponse(error, 'GET page');
  }
}

export async function PUT(request: NextRequest, { params }: Ctx) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Tablero inválido' }, { status: 400, headers: NO_STORE });
    const body = await request.json().catch(() => ({}));
    const saved = await savePage(dbDeps, viewer, { pageId: id, title: body?.title, spec: body?.spec, agentCode: null, theme: body?.theme });
    return NextResponse.json(saved, { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, 'PUT page');
  }
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Tablero inválido' }, { status: 400, headers: NO_STORE });
    const body = (await request.json().catch(() => ({}))) as { theme?: unknown };
    const theme = await setOwnedPageTheme(dbDeps, viewer, id, body.theme);
    return NextResponse.json({ theme }, { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, 'PATCH page');
  }
}

export async function DELETE(_request: NextRequest, { params }: Ctx) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Tablero inválido' }, { status: 400, headers: NO_STORE });
    await archiveOwnedPage(dbDeps, viewer, id);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, 'DELETE page');
  }
}
