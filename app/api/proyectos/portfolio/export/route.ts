import { NextRequest, NextResponse } from 'next/server';
import { jsonNoStore, NO_STORE, readJsonBody, resolveSessionUser, serverError, unauthorized } from '../../../../../lib/chat/http';
import { listProjectsForUser } from '../../../../../lib/chat/projects';
import { hoyBogota } from '../../../../../lib/proyectos/cronograma-rules';
import { filterPortfolioProjects, responsiblesOf } from '../../../../../lib/proyectos/portfolio-view';
import {
  buildPortfolioExportModel,
  describePortfolioFilters,
  parsePortfolioExportRequest,
  portfolioFileName,
  portfolioPdfHtml,
} from '../../../../../lib/proyectos/portfolio-export';
import { buildPortfolioWorkbook } from '../../../../../lib/proyectos/portfolio-export-xlsx';
import { htmlToPdf } from '../../../../../lib/sgc/pdf/render';
import { SgcError } from '../../../../../lib/sgc/errors';
import { exportBrandLogo } from '../../../../../lib/proyectos/export-logo';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Projects portfolio export (2026-12-10).
 *
 *   POST /api/proyectos/portfolio/export?format=pdf|xlsx   { filter, search, sort? }
 *
 * Exports the CURRENT view of the portfolio: the person's ACTIVE projects (same listing and
 * membership rule as GET /api/proyectos), filtered and grouped exactly like the screen
 * (lib/proyectos/portfolio-view.ts). The filter comes from the client but it can only NARROW the
 * list the server already scoped to the person. PDF = Chrome headless of the SGC (no JavaScript,
 * no network); Excel = ExcelJS. Brand: lib/proyectos/portfolio-export.ts.
 */

export async function POST(request: NextRequest) {
  try {
    const user = await resolveSessionUser();
    if (!user) return unauthorized();

    const body = await readJsonBody(request);
    const req = parsePortfolioExportRequest(request.nextUrl.searchParams.get('format'), body ?? {});

    const data = await listProjectsForUser(user, { archivados: false });
    if (!data) return jsonNoStore({ error: 'No tiene el módulo Proyectos.' }, { status: 404 });

    const projects = filterPortfolioProjects(data.projects, req.filter, req.search, true);
    const companies = new Map(data.projects.map((p) => [p.company.idCompany, p.company.companyName]));
    const people = new Map(data.projects.flatMap((p) => responsiblesOf(p).map((r) => [r.id, r.name] as const)));
    const today = data.projects.find((p) => p.schedule)?.schedule?.today ?? hoyBogota();
    const model = buildPortfolioExportModel(projects, {
      today,
      generatedAt: new Date(),
      viewerEmail: user.email,
      filtersText: describePortfolioFilters(req, { companies, people }),
      companyFilterName: req.filter.companyId !== null ? (companies.get(req.filter.companyId) ?? null) : null,
      // Same order as the screen (2026-12-11, "Ordenar por"; default priority).
      sort: req.sort,
    });
    // Brands without their own logo in the repo keep the GSS logo.
    const logo = await exportBrandLogo(model.brand.theme);

    if (req.format === 'pdf') {
      const html = portfolioPdfHtml(model, logo ? `data:image/png;base64,${logo.toString('base64')}` : null);
      let pdf: Uint8Array;
      try {
        pdf = await htmlToPdf(html);
      } catch (e) {
        if (e instanceof SgcError) return jsonNoStore({ error: e.message }, { status: e.status });
        throw e;
      }
      return new NextResponse(Buffer.from(pdf), {
        headers: { ...NO_STORE, 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${portfolioFileName(model, 'pdf')}"` },
      });
    }

    const xlsx = await buildPortfolioWorkbook(model, logo);
    return new NextResponse(new Uint8Array(xlsx), {
      headers: {
        ...NO_STORE,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${portfolioFileName(model, 'xlsx')}"`,
      },
    });
  } catch (error) {
    return serverError('POST /api/proyectos/portfolio/export', error);
  }
}
