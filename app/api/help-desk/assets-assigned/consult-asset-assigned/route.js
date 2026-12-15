import sql from 'mssql';
import sqlConfig from '../../../../../dbconfig';
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../../auth/[...nextauth]/route';

export async function GET(req) {
  try {
    const session = await getServerSession(authOptions);
    const idUser = session?.user?.id ? String(session.user.id) : '';
    if (!idUser) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const caseId = Number(searchParams.get('caseId'));

    if (!Number.isInteger(caseId) || caseId <= 0) {
      return NextResponse.json({ error: 'Se requiere el caso' }, { status: 400 });
    }

    const pool = await sql.connect(sqlConfig);

    const query = `
        SELECT aat.id, aat.id_asset AS assetId
        FROM assets_assigned_tickets aat
        WHERE aat.id_ticket = @caseId
        ORDER BY aat.id DESC
    `;

    const request = pool.request();
    request.input('caseId', sql.Int, caseId);

    const result = await request.query(query);
    console.log(
      'API Activos Tickets: Resultados obtenidos:',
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
