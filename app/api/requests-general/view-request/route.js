import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../auth/[...nextauth]/route';
import { sql, withMssqlPool } from '../../../../lib/mssqlPool';

export async function GET(req) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'ID de solicitud es requerido' }, { status: 400 });
    }

    const query = `
      SELECT
        rg.id,
        cr.category as category,
        cr.id as id_category,
        pc.process as process,
        rg.[user] as usuario,
        rg.[description],
        rg.id_company,
        c.company,
        rg.created_at,
        rg.id_requester,
        urq.email as requester_email,
        urq.name as requester,
        urq.image as requester_image,
        rg.status_req,
        pc.id as id_process_category,
        pc.assigned as assignedUserId,
        assignedUser.name as assignedUserName,
        assignedUser.id as IDassignedUserID,
        assignedUser.image as assigned_image,
        -- Mismo nombre que en las listas: la pantalla lo usa para habilitar el cierre (#838).
        upcrg.id_user as id_assigned_process_category,
        rg.subject_request, 
        rg.resolution as resolutioncase,
        rg.date_resolution,
		    uex.name as executor_final,
        uex.image as executor_final_image,
        rg.url,
        rg.id_treasury_requests,
        rg.numero_sapsend,
        rg.sapsend_status,
        rg.sapsend_error,
        rg.sapsend_synced_at,
        rg.sapsend_status_request,
        rg.sapsend_auth_status,
        rg.sapsend_auth_error,
        rg.sapsend_auth_synced_at,
        rg.sapsend_files_synced_at,
        rg.sapsend_files_error,
        -- Consecutivo por reglas de opción (2026-11-24), p. ej. AU-0001.
        rg.consecutive
      FROM requests_general rg
      INNER JOIN company c ON c.id_company = rg.id_company
      LEFT JOIN [user] urq ON urq.id = rg.id_requester
	    INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
      INNER JOIN process_category pc ON pc.id = pcrg.id_process_category
      LEFT JOIN category_request cr ON cr.id = pc.id_category_request
	    INNER JOIN user_process_category_request_general upcrg ON upcrg.id_process_category = pc.id
      INNER JOIN [user] assignedUser ON assignedUser.id = upcrg.id_user
	    LEFT JOIN [user] uex ON uex.id = rg.id_executor_final
      WHERE rg.id = @id
    `;

    const originQuery = `
      SELECT TOP 1 o.id, o.consecutive, o.subject_request, o.status_req, pc.process, tpc.task AS origin_task
      FROM requests_general rg
      INNER JOIN task_request_general trg ON trg.id = rg.id_origin_task
      INNER JOIN requests_general o ON o.id = trg.id_request_general
      INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
      LEFT JOIN process_category_request_general pcrg ON pcrg.id_request_general = o.id
      LEFT JOIN process_category pc ON pc.id = pcrg.id_process_category
      WHERE rg.id = @id
    `;
    const derivedQuery = `
      SELECT d.id, d.consecutive, d.subject_request, d.status_req, pc.process, tpc.task AS origin_task
      FROM task_request_general trg
      INNER JOIN requests_general d ON d.id_origin_task = trg.id
      INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
      LEFT JOIN process_category_request_general pcrg ON pcrg.id_request_general = d.id
      LEFT JOIN process_category pc ON pc.id = pcrg.id_process_category
      WHERE trg.id_request_general = @id
      ORDER BY d.id
    `;

    const followUpQuery = `
      SELECT 'source' AS kind, s.id, s.consecutive, s.subject_request, s.status_req, pc.process
      FROM requests_general rg
      INNER JOIN requests_general s ON s.id = rg.id_source_request
      LEFT JOIN process_category_request_general pcrg ON pcrg.id_request_general = s.id
      LEFT JOIN process_category pc ON pc.id = pcrg.id_process_category
      WHERE rg.id = @id
      UNION ALL
      SELECT 'generated' AS kind, f.id, f.consecutive, f.subject_request, f.status_req, pc.process
      FROM requests_general f
      LEFT JOIN process_category_request_general pcrg ON pcrg.id_request_general = f.id
      LEFT JOIN process_category pc ON pc.id = pcrg.id_process_category
      WHERE f.id_source_request = @id;

      SELECT TOP 1 pc.allows_follow_up_schedule
      FROM process_category_request_general pcrg
      INNER JOIN process_category pc ON pc.id = pcrg.id_process_category
      WHERE pcrg.id_request_general = @id;
    `;

    const [result, originResult, derivedResult, followUpResult] = await withMssqlPool(async (pool) =>
      Promise.all([
        pool.request().input('id', sql.Int, Number(id)).query(query),
        pool.request().input('id', sql.Int, Number(id)).query(originQuery),
        pool.request().input('id', sql.Int, Number(id)).query(derivedQuery),
        pool
          .request()
          .input('id', sql.Int, Number(id))
          .query(followUpQuery)
          .catch((err) => {
            console.error('Follow-up data unavailable for request', id, err.message);
            return null;
          }),
      ])
    );
    const followUpRows = followUpResult?.recordsets?.[0] ?? [];
    const sourceRequest = followUpRows.find((row) => row.kind === 'source') ?? null;
    const followUpRequests = followUpRows.filter((row) => row.kind === 'generated');
    const allowsFollowUpSchedule = Boolean(
      followUpResult?.recordsets?.[1]?.[0]?.allows_follow_up_schedule
    );

    if (result.recordset.length === 0) {
      return NextResponse.json({ error: 'Solicitud no encontrada' }, { status: 404 });
    }

    return NextResponse.json(
      {
        ...result.recordset[0],
        originRequest: originResult.recordset[0] ?? null,
        derivedRequests: derivedResult.recordset,
        sourceRequest,
        followUpRequests,
        allows_follow_up_schedule: allowsFollowUpSchedule,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('Error al obtener la solicitud:', err);
    return NextResponse.json(
      { error: 'Error al obtener la solicitud', details: err.message },
      { status: 500 }
    );
  }
}
