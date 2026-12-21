import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../../auth/[...nextauth]/route';
import { withMssqlPool } from '../../../../../../lib/mssqlPool';
import { htmlToPdf } from '../../../../../../lib/sgc/pdf/render';
import { isSgcError } from '../../../../../../lib/sgc/errors';
import { caseAccess, loadCaseDetail } from '../../../../../../lib/pharmacovigilance/caseDetail';
import { recordEvent } from '../../../../../../lib/pharmacovigilance/casesDb';
import { loadCompanyContact } from '../../../../../../lib/pharmacovigilance/contacts';
import { buildDossierHtml } from '../../../../../../lib/pharmacovigilance/dossier';
import { resolveDossierBrand } from '../../../../../../lib/pharmacovigilance/dossierBrand';
import { groupBySection, normalizeLabel } from '../../../../../../lib/pharmacovigilance/fields';
import { VIGILANCE_PROGRAMS } from '../../../../../../lib/pharmacovigilance/constants';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET: case dossier («Expediente») in PDF: report data and full traceability.
 * Only with «Gestionar farmacovigilancia» for the request company. Each download is stored
 * in the history (internal), as an access to sensitive data.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ? String(session.user.email) : null;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const user = session?.user as { id?: string; name?: string | null } | undefined;
  const userName = user?.name || email;

  const { id } = await params;
  const requestId = Number.parseInt(id, 10);
  if (!Number.isInteger(requestId) || requestId <= 0) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });

  try {
    const result = await withMssqlPool(async (pool) => {
      const access = await caseAccess(pool, email, requestId, 'manage');
      if (!access.ok) return access;
      const detail = await loadCaseDetail(pool, requestId);
      if (!detail) return { ok: false as const, status: 404 as const, error: 'Solicitud no encontrada' };
      const responsible = await loadCompanyContact(pool, access.companyId);
      return { ok: true as const, detail, responsible, program: access.program };
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    const d = result.detail;
    const caseNumber = d.request.consecutive || `#${d.request.id}`;
    const reportType =
      d.formValues.find((v) => normalizeLabel(v.label).startsWith('tipo de reporte'))?.value || VIGILANCE_PROGRAMS[result.program].label;
    const brand = resolveDossierBrand(d.request.company);
    const sections = groupBySection(d.formValues, result.program).map((s) => ({ title: s.title, fields: s.fields }));
    const html = buildDossierHtml({
      caseNumber,
      reportType,
      company: d.request.company,
      receivedAt: d.request.createdAt,
      statusKey: d.caseStatus,
      classification: d.classification,
      fields: d.formValues.map((v) => ({ label: v.label, value: v.value ?? '' })),
      sections,
      events: d.events,
      generatedBy: userName,
      generatedAt: new Date().toISOString(),
      brand,
      responsibleName: result.responsible?.name ?? null,
      responsibleEmail: result.responsible?.email ?? null,
    });
    const pdf = await htmlToPdf(html);

    // Access log; the download does not fail if the history is not installed.
    await withMssqlPool((pool) =>
      recordEvent(pool, {
        requestId,
        type: 'dossier',
        visibility: 'internal',
        channel: 'internal',
        message: 'Descargó el expediente en PDF.',
        userId: user?.id ? String(user.id) : null,
        userName,
      })
    ).catch(() => undefined);

    const fileName = `Expediente-${caseNumber.replace(/[^A-Za-z0-9-]/g, '')}.pdf`;
    return new NextResponse(Buffer.from(pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error('Error building a pharmacovigilance dossier:', err);
    if (isSgcError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: 'No se pudo generar el expediente.' }, { status: 500 });
  }
}
