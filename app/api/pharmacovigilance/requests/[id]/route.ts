import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../auth/[...nextauth]/route';
import { withMssqlPool } from '../../../../../lib/mssqlPool';
import { getAnyVigilanceCompanyIds } from '../../../../../lib/pharmacovigilance/access';
import { caseAccess, loadCaseDetail } from '../../../../../lib/pharmacovigilance/caseDetail';
import { listTemplates } from '../../../../../lib/pharmacovigilance/casesDb';
import { loadCompanyContact } from '../../../../../lib/pharmacovigilance/contacts';
import { groupBySection, summarize } from '../../../../../lib/pharmacovigilance/fields';

export const dynamic = 'force-dynamic';

/**
 * Detail of one pharmacovigilance case: form answers grouped by section, tasks, case status,
 * classification, interactions history, reporter contact and the e-mail templates.
 * 404 when the request is not part of the module; 403 without the module subprocess for its company.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ? String(session.user.email) : null;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

  if ((await getAnyVigilanceCompanyIds(email)).length === 0) {
    return NextResponse.json({ error: 'No tiene permiso para ver las solicitudes de farmacovigilancia ni de tecnovigilancia.' }, { status: 403 });
  }

  const { id } = await params;
  const requestId = Number.parseInt(id, 10);
  if (!Number.isInteger(requestId) || requestId <= 0) {
    return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  }

  try {
    const result = await withMssqlPool(async (pool) => {
      const access = await caseAccess(pool, email, requestId);
      if (!access.ok) return access;
      const detail = await loadCaseDetail(pool, requestId);
      if (!detail) return { ok: false as const, status: 404 as const, error: 'Solicitud no encontrada' };
      const templates = await listTemplates(pool, [access.companyId], false, access.program);
      const responsible = await loadCompanyContact(pool, access.companyId);
      return { ok: true as const, access, detail, templates, responsible };
    });

    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    const { detail, access, templates, responsible } = result;
    return NextResponse.json(
      {
        request: detail.request,
        summary: summarize(detail.formValues),
        sections: groupBySection(detail.formValues, access.program),
        tasks: detail.tasks,
        case: {
          status: detail.caseStatus,
          classification: detail.classification,
          available: detail.casesAvailable,
        },
        events: detail.events,
        reporter: detail.reporter,
        responsible: responsible
          ? { name: responsible.name, email: responsible.email, userId: responsible.userId }
          : null,
        canManage: access.canManage,
        program: access.program,
        me: { name: (session?.user as { name?: string | null } | undefined)?.name || email },
        templates: templates.templates.map((t) => ({ id: t.id, name: t.name, subject: t.subject, body: t.body, statusKey: t.statusKey })),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('Error reading a pharmacovigilance request:', err);
    return NextResponse.json({ error: 'No se pudo consultar la solicitud.' }, { status: 500 });
  }
}
