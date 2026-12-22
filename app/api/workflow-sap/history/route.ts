import sql from 'mssql';
import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import sqlConfig from '../../../../dbconfig.js';
import { authOptions } from '../../auth/[...nextauth]/route';
import { getPurchasesAccess } from '../../../../lib/purchases/access';
import { prisma } from '../../../../lib/prisma';
import { buildTimeline, type ExecutionRow, type HumanTaskRow } from '../../../../lib/workflow-sap/history';

/**
 * Historial de ejecucion de una solicitud: la corriente completa del proceso
 * (pasos humanos + ejecuciones en SAP + reintentos + cambios externos).
 * GET ?requestId=N -> { events: TimelineEvent[] }.
 *
 * Access: the requester, anyone who has or had a task in the request, a process
 * owner, an administrator (admin / super_user) or a Purchases reader in the
 * request company. Includes the AI agent steps (2026-12-21).
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const requestId = Number(new URL(request.url).searchParams.get('requestId'));
    if (!requestId) return NextResponse.json({ error: 'Falta requestId' }, { status: 400 });

    const user = await prisma.user.findUnique({ where: { email: session.user.email }, select: { id: true, role: true } });
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const pool = await sql.connect(sqlConfig);
    const base = await pool
      .request()
      .input('req', sql.Int, requestId)
      .input('u', sql.NVarChar(50), user.id)
      .query(`
        SELECT rg.id_company,
          CASE WHEN rg.id_requester = @u OR EXISTS (
            SELECT 1 FROM task_request_general t
            WHERE t.id_request_general = rg.id AND (t.id_assigned = @u OR t.id_executor_final = @u)
          ) OR EXISTS (
            SELECT 1 FROM process_category_request_general pcrg
            INNER JOIN user_process_category_request_general upc ON upc.id_process_category = pcrg.id_process_category
            WHERE pcrg.id_request_general = rg.id AND upc.id_user = @u
          ) THEN 1 ELSE 0 END AS involved
        FROM requests_general rg WHERE rg.id = @req;`);
    const row = base.recordset[0];
    if (!row) return NextResponse.json({ error: 'Solicitud no encontrada' }, { status: 404 });

    const canRead =
      Number(row.involved) === 1 ||
      user.role === 'admin' ||
      user.role === 'super_user' ||
      (await getPurchasesAccess(session.user.email)).some((a) => a.idCompany === row.id_company && a.canRead);
    if (!canRead) return NextResponse.json({ error: 'Sin acceso al historial de esta solicitud' }, { status: 403 });

    const [tasks, execs] = await Promise.all([
      pool.request().input('req', sql.Int, requestId).query<HumanTaskRow>(`
        SELECT trg.id, tpc.task, tpc.is_authorization, trg.id_status, sc.status AS status_label,
               ua.name AS assigned_name, ue.name AS executor_name, trg.resolution,
               trg.start_date, COALESCE(trg.date_resolution, trg.end_date) AS date_resolution
        FROM task_request_general trg
        INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
        LEFT JOIN status_case sc ON sc.id_status_case = trg.id_status
        LEFT JOIN [user] ua ON ua.id = trg.id_assigned
        LEFT JOIN [user] ue ON ue.id = trg.id_executor_final
        WHERE trg.id_request_general = @req
          AND ISNULL(tpc.task_kind, N'normal') <> N'sap_executor';`),
      pool.request().input('req', sql.Int, requestId).query<ExecutionRow>(`
        SELECT wel.id, wel.step_kind, wel.step_name, wel.action_key, wel.trigger_event, wel.triggered_by, wel.status,
               wel.attempt, wel.sap_entity, wel.sap_doc_entry, wel.sap_doc_num, wel.request_summary,
               wel.response_summary, wel.error, wel.started_at, wel.finished_at,
               wel.agent_code, ag.display_name AS agent_name, wel.detail_json, us.name AS user_name
        FROM dbo.workflow_execution_log wel
        LEFT JOIN dbo.[agent] ag ON ag.code = wel.agent_code
        LEFT JOIN [user] us ON us.id = wel.id_user
        WHERE wel.id_request_general = @req
        ORDER BY wel.started_at, wel.id;`),
    ]);

    return NextResponse.json(
      { events: buildTimeline(tasks.recordset, execs.recordset) },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (error) {
    console.error('Error consultando el historial de ejecución:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
