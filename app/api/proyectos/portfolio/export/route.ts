import { readFile } from 'node:fs/promises';
import path from 'node:path';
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
import type { DashboardTheme } from '../../../../../lib/my-dashboards/themes';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Projects portfolio export (2026-12-10).
 *
 *   POST /api/proyectos/portfolio/export?format=pdf|xlsx   { filter, search }
 *
 * Exports the CURRENT view of the portfolio: the person's ACTIVE projects (same listing and
 * membership rule as GET /api/proyectos), filtered and grouped exactly like the screen
 * (lib/proyectos/portfolio-view.ts). The filter comes from the client but it can only NARROW the
 * list the server already scoped to the person. PDF = Chrome headless of the SGC (no JavaScript,
 * no network); Excel = ExcelJS. Brand: lib/proyectos/portfolio-export.ts.
 */

/** Brand PNG logo from /public (fixed theme catalog), or null. */
async function brandLogo(theme: DashboardTheme): Promise<Buffer | null> {
  if (!theme.officeLogo || !/^\/brands\/[a-z0-9-]+\/[a-z0-9-]+\.png$/.test(theme.officeLogo)) return null;
  try {
    // The path comes from the fixed theme catalog and was checked by the pattern above.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    return await readFile(path.join(process.cwd(), 'public', theme.officeLogo));
  } catch {
    return null;
  }
}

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
    });
    // Brands without their own logo in the repo keep the GSS logo.
    const logo = (await brandLogo(model.brand.theme)) ?? (model.brand.theme.key === 'gss' ? null : await brandLogo({ ...model.brand.theme, officeLogo: '/brands/gss/logo-gss.png' }));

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
