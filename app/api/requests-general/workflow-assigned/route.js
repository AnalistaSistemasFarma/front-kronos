import sql from 'mssql';
import sqlConfig from '../../../../dbconfig';
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../auth/[...nextauth]/route';

export async function GET(req) {
  try {
    // El usuario sale de la sesión, nunca de ?idUser= (permitiría ver los flujos de otro).
    const session = await getServerSession(authOptions);
    const idUser = session?.user?.id ? String(session.user.id) : '';
    if (!idUser) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    const pool = await sql.connect(sqlConfig);

    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status');
    const company = searchParams.get('company');
    const category = searchParams.get('category');
    const process = searchParams.get('process');
    const active = searchParams.get('active');

    console.log('API: idUser recibido:', idUser);

    let query = `
        SELECT
          pc.id ,cr.id as id_category, cr.category, pc.process, pc.description, pc.active, pc.id_status as id_status_process, scpc.status as status_process, upc.id as id_assigned_process_category ,upc.name as assigned_process_category, c.company, pc.webhook_url, pc.is_external, pc.allows_follow_up_schedule
        FROM process_category pc
        LEFT JOIN category_request cr ON cr.id = pc.id_category_request
        INNER JOIN status_case scpc ON scpc.id_status_case = pc.id_status
        LEFT JOIN user_process_category_request_general upcrg ON upcrg.id_process_category = pc.id
        LEFT JOIN [user] upc ON upc.id = upcrg.id_user
        INNER JOIN company_category_request ccr ON ccr.id_category_request = cr.id
        INNER JOIN company c ON c.id_company =  ccr.id_company
        WHERE 1=1
    `;

    if (idUser) {
      query += ` AND upcrg.id_user = @idUser`;
      console.log('API activities: Agregando filtro por assigned user:', idUser);
    } else {
      console.log('API activities: No se proporcionó idUser, devolviendo error');
      return NextResponse.json(
        { error: 'Se requiere el parámetro idUser para filtrar actividades asignados' },
        { status: 400 }
      );
    }

    if (status && status !== '0') {
      query += ` AND pc.id_status = @status`;
      console.log('API activities: Agregando filtro por status:', status);
    }

    if (company) {
      query += ` AND c.id_company = @company`;
    }

    if (category) {
      query += ` AND cr.category LIKE '%' + @category + '%'`;
    }

    if (process) {
      query += ` AND pc.process LIKE '%' + @process + '%'`;
    }

    if (active) {
      query += ` AND pc.active = @active`;
    }

    const request = pool.request();

    request.input('idUser', sql.NVarChar, idUser);
    
    if (active) {
      request.input('active', sql.TinyInt, active);
    }

    if (status) {
      request.input('status', sql.Int, parseInt(status));
    }

    if (company) {
      request.input('company', sql.Int, parseInt(company));
    }

    if (category) {
      request.input('category', sql.VarChar, category);
    }

    if (process) {
      request.input('process', sql.VarChar, process);
    }

    console.log('API activities: Ejecutando consulta:', query);
    query += ` ORDER BY pc.id DESC`;
    const result = await request.query(query);
    console.log(
      'API activities: Resultados obtenidos:',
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
