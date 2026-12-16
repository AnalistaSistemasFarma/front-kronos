import sql from 'mssql';
import sqlConfig from '../../../../dbconfig';
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../auth/[...nextauth]/route';
import { excludePharmacovigilanceSql } from '../../../../lib/pharmacovigilance/access';

export async function GET(req) {
  try {
    // El usuario sale de la sesión, nunca de ?idUser= (permitiría ver lo que otro puede ver).
    const session = await getServerSession(authOptions);
    const idUser = session?.user?.id ? String(session.user.id) : '';
    if (!idUser) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    const pool = await sql.connect(sqlConfig);

    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status');
    const company = searchParams.get('company');
    const date_from = searchParams.get('date_from');
    const date_to = searchParams.get('date_to');
    const assigned_to = searchParams.get('assigned_to');
    const category = searchParams.get('category');
    const processName = searchParams.get('process');
    const departmentRaw = searchParams.get('department');
    const department =
      departmentRaw && Number.isInteger(Number(departmentRaw)) ? Number(departmentRaw) : null;

    if (!idUser) {
      return NextResponse.json(
        { error: 'idUser es requerido' },
        { status: 400 }
      );
    }

    let query = `
		  SELECT
        rg.id, cr.category as category, up.name as [user], rg.[description], rg.id_company, c.company ,rg.created_at, 
        u.name as 'requester', sc.status as [status], rg.subject_request as [subject], rg.consecutive, pc.process, cr.id as id_category, 
        rg.resolution, rg.date_resolution, rg.status_req as id_status_case, uex.name as executor_final
      FROM requests_general rg
      INNER JOIN company c ON c.id_company = rg.id_company
      LEFT JOIN [user] u ON u.id = rg.id_requester
      INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
      LEFT JOIN process_category pc ON pc.id = pcrg.id_process_category
      INNER JOIN category_request cr ON cr.id = pc.id_category_request
      LEFT JOIN user_process_category_request_general upcrg ON upcrg.id_process_category = pc.id
      LEFT JOIN [user] up ON up.id = upcrg.id_user
      INNER JOIN status_case sc ON sc.id_status_case = rg.status_req
	    LEFT JOIN [user] uex ON uex.id = rg.id_executor_final
      WHERE 1=1${excludePharmacovigilanceSql('cr.id')}
    `;

    if (status && status !== '0') {
      query += ` AND rg.status_req = @status`;
    }

    else if (!status) query += ` AND sc.id_status_case = 1`;

    if (idUser) {
      query += ` AND (
        EXISTS (
          SELECT 1 FROM viewers_process_category vpc
          WHERE vpc.id_process_category = pc.id AND vpc.id_viewer = @idUser
            AND (
              ISNULL(vpc.scope_department, 0) = 0
              OR EXISTS (
                SELECT 1 FROM department_user dv
                INNER JOIN department_user dr ON dr.id_department = dv.id_department
                WHERE dv.id_user = @idUser AND dr.id_user = rg.id_requester
              )
            )
        )
        OR EXISTS (
          SELECT 1 FROM preparers_process_category ppc
          WHERE ppc.id_process_category = pc.id AND ppc.id_preparer = @idUser
        )
      )`;
    }

    if (company) {
      query += ` AND rg.id_company = @company`;
    }

    if (date_from) {
      query += ` AND rg.created_at >= @date_from`;
    }

    if (date_to) {
      query += ` AND rg.created_at <= @date_to`;
    }

    if (assigned_to) {
      query += ` AND up.name = @assigned_to`;
    }

    if (category) {
      query += ` AND cr.category = @category`;
    }

    if (processName) {
      query += ` AND pc.process = @process`;
    }

    if (department) {
      query += ` AND EXISTS (
        SELECT 1 FROM department_user du
        WHERE du.id_user = rg.id_requester AND du.id_department = @department
      )`;
    }

    query += ` ORDER BY rg.id DESC`;

    const request = pool.request();
    if (idUser) {
      request.input('idUser', sql.NVarChar, idUser);
    }
    if (assigned_to) {
      request.input('assigned_to', sql.NVarChar, assigned_to);
    }

    if (status) {
      request.input('status', sql.NVarChar, status);
    }

    if (category) {
      request.input('category', sql.NVarChar, category);
    }

    if (processName) {
      request.input('process', sql.NVarChar, processName);
    }

    if (department) {
      request.input('department', sql.Int, department);
    }

    if (company) {
      request.input('company', sql.Int, parseInt(company));
    }

    if (date_from) {
      request.input('date_from', sql.DateTime, new Date(date_from));
    }

    if (date_to) {
      request.input('date_to', sql.DateTime, new Date(date_to + 'T23:59:59'));
    }

    console.log('API requests-general: Ejecutando consulta:', query);
    const result = await request.query(query);
    console.log(
      'API requests-general: Resultados obtenidos:',
      result.recordset.length,
      'registros'
    );

    return NextResponse.json(result.recordset, { status: 200 });
  } catch (err) {
    console.error('Error en el procesamiento de la solicitud:', err);
    return NextResponse.json(
      { error: 'Error procesando la solicitud', details: err.message },
      { status: 500 }
    );
  }
}
