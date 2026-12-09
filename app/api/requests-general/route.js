import sql from 'mssql';
import sqlConfig from '../../../dbconfig';
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../auth/[...nextauth]/route';

export async function GET(req) {
  try {
    // El usuario sale de la sesión, nunca de ?idUser= (permitiría ver las solicitudes de otro).
    const session = await getServerSession(authOptions);
    const idUser = session?.user?.id ? String(session.user.id) : '';
    if (!idUser) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    const pool = await sql.connect(sqlConfig);

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    const status = searchParams.get('status');
    const company = searchParams.get('company');
    const date_from = searchParams.get('date_from');
    const date_to = searchParams.get('date_to');
    const assigned_to = searchParams.get('assigned_to');

    console.log('API requests-general: idUser recibido:', idUser);

    let query = `
      SELECT
        rg.id,
        cr.category as category,
        up_user.name as [user],
        up_user.image as user_image,
        rg.[description],
        rg.id_company,
        c.company,
        rg.created_at,
        u.name as requester,
        u.image as requester_image,
        sc.status as [status],
        rg.subject_request as [subject],
        rg.consecutive,
        pc.process,
        cr.id as id_category,
        rg.resolution,
        rg.date_resolution,
        rg.status_req as id_status_case,
        uex.name as executor_final,
        cat_user.id_user as id_assigned_category,
        proc_user.id_user as id_assigned_process_category,
        u.email,
        rg.url,
        u.phone,
        u.identification

      FROM requests_general rg

      INNER JOIN company c 
        ON c.id_company = rg.id_company

      LEFT JOIN [user] u 
        ON u.id = rg.id_requester

      INNER JOIN process_category_request_general pcrg 
        ON pcrg.id_request_general = rg.id

      LEFT JOIN process_category pc 
        ON pc.id = pcrg.id_process_category

      INNER JOIN category_request cr 
        ON cr.id = pc.id_category_request

      INNER JOIN status_case sc 
        ON sc.id_status_case = rg.status_req

      LEFT JOIN [user] uex 
        ON uex.id = rg.id_executor_final

      OUTER APPLY (
        SELECT TOP 1 
          upcrg.id_user,
          u2.name
        FROM user_process_category_request_general upcrg
        INNER JOIN [user] u2 
          ON u2.id = upcrg.id_user
        WHERE upcrg.id_process_category = pc.id
      ) proc_user

      OUTER APPLY (
        SELECT TOP 1 
          ucrg.id_user
        FROM user_category_request_general ucrg
        WHERE ucrg.id_category = cr.id
      ) cat_user

      OUTER APPLY (
        SELECT TOP 1 u3.name, u3.image
        FROM user_process_category_request_general upcrg3
        INNER JOIN [user] u3 ON u3.id = upcrg3.id_user
        WHERE upcrg3.id_process_category = pc.id
      ) up_user

      WHERE 1=1
    `;

    if (idUser) {
      query += ` AND rg.id_requester = @idUser`;
      console.log('API requests-general: Agregando filtro por idRequester:', idUser);
    } else {
      console.log('API requests-general: No se proporcionó idUser, devolviendo error');
      return NextResponse.json(
        { error: 'Se requiere el parámetro idUser para filtrar tickets' },
        { status: 400 }
      );
    }

    if (id) {
      query += ` AND rg.id = @id`;
      console.log('API requests-general: Agregando filtro por id:', id);
    }

    if (status) {
      query += ` AND rg.status_req = @status`;
      console.log('API requests-general: Agregando filtro por status:', status);
    }

    if (company) {
      query += ` AND rg.id_company = @company`;
      console.log('API requests-general: Agregando filtro por company:', company);
    }

    if (date_from) {
      query += ` AND rg.created_at >= @date_from`;
      console.log('API requests-general: Agregando filtro por date_from:', date_from);
    }

    if (date_to) {
      query += ` AND rg.created_at <= @date_to`;
      console.log('API requests-general: Agregando filtro por date_to:', date_to);
    }

    if (assigned_to) {
      query += ` AND up.name = @assigned_to`;
      console.log('API requests-general: Agregando filtro por assigned_to:', assigned_to);
    }

    query += ` ORDER BY rg.id DESC`;

    const request = pool.request();
    if (idUser) {
      request.input('idUser', sql.NVarChar, idUser);
      console.log('API requests-general: Usando sql.NVarChar para idUser');
    }
    if (assigned_to) {
      request.input('assigned_to', sql.NVarChar, assigned_to);
      console.log('API requests-general: Usando sql.NVarChar para assigned_to');
    }

    if (id) {
      request.input('id', sql.Int, parseInt(id));
    }

    if (status) {
      request.input('status', sql.Int, parseInt(status));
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
