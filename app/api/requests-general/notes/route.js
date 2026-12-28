import { NextResponse } from 'next/server';
import { sql, withMssqlPool } from '../../../../lib/mssqlPool';
import { brandName } from '../../../../lib/brand/config';
import { authorizeRequestAction } from '../../../../lib/requests-general/requestActor';

// GET - Obtener notas de un caso
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const id_request = searchParams.get('id_request');

    if (!id_request) {
      return NextResponse.json(
        { error: 'El id_request es requerido' },
        { status: 400 }
      );
    }

    const query = `
      SELECT n.id_note, n.note, COALESCE(u.name, n.created_by, N'${brandName()}') as 'createdBy', u.image AS createdByImage, n.creation_date
      FROM notes n
      LEFT JOIN [user] u ON u.id = n.created_by
      WHERE n.id_request = @id_request
      ORDER BY n.creation_date ASC, n.id_note ASC
    `;

    const result = await withMssqlPool(async (pool) => {
      return pool
        .request()
        .input('id_request', sql.Int, Number(id_request))
        .query(query);
    });

    return NextResponse.json(result.recordset, { status: 200 });
  } catch (err) {
    console.error('Error al consultar notas:', err);
    return NextResponse.json(
      {
        error: 'Error al consultar las notas',
        details: 'No se pudieron obtener las notas. Por favor intente nuevamente.',
        technical: err.message,
      },
      { status: 500 }
    );
  }
}

// POST - Agregar una nueva nota a un caso
export async function POST(req) {
  try {
    const body = await req.json();
    const { id_request, note } = body;

    if (!id_request || !note || note.trim() === '') {
      return new Response(
        JSON.stringify({
          error: 'Campos obligatorios faltantes',
          details: 'El id_request y el contenido de la nota son requeridos',
        }),
        { status: 400 }
      );
    }

    const actor = await withMssqlPool((pool) =>
      authorizeRequestAction(pool, {
        requestId: id_request,
        claimedUserId: body.created_by,
        action: { kind: 'note' },
      })
    );
    if (!actor.ok) {
      return new Response(JSON.stringify({ error: actor.error }), { status: actor.status });
    }

    const newNoteId = await withMssqlPool(async (pool) => {
      const transaction = new sql.Transaction(pool);
      await transaction.begin();

      try {
        const insertNoteQuery = `
          INSERT INTO notes (note, id_request, created_by)
          OUTPUT INSERTED.id_note
          VALUES (@note, @id_request, @created_by);
        `;

        const request = new sql.Request(transaction);
        request.input('note', sql.Text, note.trim());
        request.input('id_request', sql.Int, id_request);
        request.input('created_by', sql.NVarChar, actor.userId);

        const result = await request.query(insertNoteQuery);
        await transaction.commit();
        return result.recordset[0].id_note;
      } catch (dbError) {
        await transaction.rollback();
        throw dbError;
      }
    });

    return new Response(
      JSON.stringify({
        message: 'Nota agregada exitosamente',
        id_note: newNoteId,
        success: true,
      }),
      { status: 201 }
    );
  } catch (err) {
    console.error('Error general en la solicitud:', err);
    return new Response(
      JSON.stringify({
        error: 'Error del servidor al procesar la solicitud',
        details: 'Ocurrió un error inesperado. Por favor intente nuevamente más tarde.',
        technical: err.message,
      }),
      { status: 500 }
    );
  }
}