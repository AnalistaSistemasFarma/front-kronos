import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../auth/[...nextauth]/route';
import { sql, withMssqlPool } from '../../../../../lib/mssqlPool';
import { getPharmacovigilanceCompanyIds, pharmacovigilanceRequestCompany } from '../../../../../lib/pharmacovigilance/access';
import { groupBySection, summarize, type FormValue } from '../../../../../lib/pharmacovigilance/fields';

export const dynamic = 'force-dynamic';

type HeaderRow = {
  id: number;
  consecutive: string | null;
  company: string;
  process: string;
  subject_request: string | null;
  created_at: Date;
  status_req: number;
  status: string;
  resolution: string | null;
  date_resolution: Date | null;
};

type TaskRow = {
  id: number;
  task: string;
  status: string;
  id_status: number;
  assigned: string | null;
  start_date: Date | null;
  end_date: Date | null;
  date_resolution: Date | null;
  resolution: string | null;
};

/**
 * Detail of one pharmacovigilance report: form answers grouped by section and tasks.
 * 404 when the request is not part of the module; 403 when the user does not have the
 * module subprocess for the request company.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ? String(session.user.email) : null;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

  const allowed = await getPharmacovigilanceCompanyIds(email);
  if (allowed.length === 0) {
    return NextResponse.json({ error: 'No tiene permiso para ver las solicitudes de farmacovigilancia.' }, { status: 403 });
  }

  const { id } = await params;
  const requestId = Number.parseInt(id, 10);
  if (!Number.isInteger(requestId) || requestId <= 0) {
    return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  }

  try {
    const result = await withMssqlPool(async (pool) => {
      const company = await pharmacovigilanceRequestCompany(pool, requestId);
      if (company === null) return { status: 404 as const };
      if (!allowed.includes(company)) return { status: 403 as const };

      const [header, values, tasks] = await Promise.all([
        pool.request().input('id', sql.Int, requestId).query<HeaderRow>(`
          SELECT TOP 1 rg.id, rg.consecutive, c.company, pc.process, rg.subject_request, rg.created_at,
                 rg.status_req, sc.status, rg.resolution, rg.date_resolution
          FROM requests_general rg
          INNER JOIN company c ON c.id_company = rg.id_company
          INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
          INNER JOIN process_category pc ON pc.id = pcrg.id_process_category
          INNER JOIN status_case sc ON sc.id_status_case = rg.status_req
          WHERE rg.id = @id
        `),
        pool.request().input('id', sql.Int, requestId).query<{ field_label: string; display_order: number | null; value: string | null }>(`
          SELECT f.field_label, f.display_order, COALESCE(o.option_label, v.value_text) AS value
          FROM request_form_value v
          INNER JOIN process_form_field f ON f.id = v.id_form_field
          LEFT JOIN process_form_field_option o ON o.id = v.id_option
          WHERE v.id_request_general = @id
        `),
        pool.request().input('id', sql.Int, requestId).query<TaskRow>(`
          SELECT trg.id, tpc.task, sct.status, trg.id_status, ua.name AS assigned,
                 trg.start_date, trg.end_date, trg.date_resolution, trg.resolution
          FROM task_request_general trg
          INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
          INNER JOIN status_case sct ON sct.id_status_case = trg.id_status
          LEFT JOIN [user] ua ON ua.id = trg.id_assigned
          WHERE trg.id_request_general = @id
          ORDER BY trg.id
        `),
      ]);
      return { status: 200 as const, header: header.recordset[0], values: values.recordset, tasks: tasks.recordset };
    });

    if (result.status === 404) return NextResponse.json({ error: 'Solicitud no encontrada' }, { status: 404 });
    if (result.status === 403 || !result.header) {
      return NextResponse.json({ error: 'No tiene permiso para ver esta solicitud.' }, { status: result.status === 403 ? 403 : 404 });
    }

    const formValues: FormValue[] = result.values.map((v) => ({ label: v.field_label, value: v.value, displayOrder: v.display_order }));
    const h = result.header;
    return NextResponse.json(
      {
        request: {
          id: h.id,
          consecutive: h.consecutive,
          company: h.company.trim(),
          process: h.process,
          subject: h.subject_request,
          createdAt: new Date(h.created_at).toISOString(),
          statusId: h.status_req,
          status: h.status,
          resolution: h.resolution,
          resolvedAt: h.date_resolution ? new Date(h.date_resolution).toISOString() : null,
        },
        summary: summarize(formValues),
        sections: groupBySection(formValues),
        tasks: result.tasks.map((t) => ({
          id: t.id,
          task: t.task,
          status: t.status,
          statusId: t.id_status,
          assigned: t.assigned,
          startDate: t.start_date ? new Date(t.start_date).toISOString() : null,
          endDate: t.end_date ? new Date(t.end_date).toISOString() : null,
          resolvedAt: t.date_resolution ? new Date(t.date_resolution).toISOString() : null,
          resolution: t.resolution,
        })),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('Error reading a pharmacovigilance request:', err);
    return NextResponse.json({ error: 'No se pudo consultar la solicitud.' }, { status: 500 });
  }
}
