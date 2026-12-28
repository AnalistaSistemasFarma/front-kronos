import sql from 'mssql';
import sqlConfig from '../../../../dbconfig.js';
import { NextResponse } from 'next/server';
import { brandName } from '../../../../lib/brand/config';
import { resolveSessionUser } from '../../../../lib/chat/http';
import { requireFlowEditor } from '../../../../lib/workflow/flowAccess';

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const id_process_category = searchParams.get('id_process_category');

    if (!id_process_category) {
      return NextResponse.json(
        { error: 'El id_process_category es requerido' },
        { status: 400 }
      );
    }

    const pool = await sql.connect(sqlConfig);

    const query = `
      SELECT n.id_note, n.note, COALESCE(u.name, n.created_by, N'${brandName()}') as 'createdBy', n.creation_date
      FROM notes n
      INNER JOIN [user] u ON u.id = n.created_by
      WHERE n.id_process_category = @id_process_category
      ORDER BY n.creation_date ASC, n.id_note ASC
    `;

    const request = pool.request();
    request.input('id_process_category', sql.Int, id_process_category);

    const result = await request.query(query);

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

export async function POST(req) {
  try {
    const body = await req.json();
    const { id_process_category, note } = body;

    if (!id_process_category || !note || note.trim() === '') {
      return new Response(
        JSON.stringify({
          error: 'Campos obligatorios faltantes',
          details: 'El id_process_category y el contenido de la nota son requeridos',
        }),
        { status: 400 }
      );
    }

    const editor = await requireFlowEditor(id_process_category);
    if (editor instanceof Response) return editor;
    const actor = await resolveSessionUser();
    if (!actor) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

    const pool = await sql.connect(sqlConfig);
    const transaction = new sql.Transaction(pool);

    try {
      await transaction.begin();

      const insertNoteQuery = `
        INSERT INTO notes (note, id_process_category, created_by)
        OUTPUT INSERTED.id_note
        VALUES (@note, @id_process_category, @created_by);
      `;

      const request = new sql.Request(transaction);
      request.input('note', sql.Text, note.trim());
      request.input('id_process_category', sql.Int, id_process_category);
      request.input('created_by', sql.NVarChar, actor.id);

      const result = await request.query(insertNoteQuery);
      const newNoteId = result.recordset[0].id_note;

      await transaction.commit();

      return new Response(
        JSON.stringify({
          message: 'Nota agregada exitosamente',
          id_note: newNoteId,
          success: true,
        }),
        { status: 201 }
      );
    } catch (dbError) {
      await transaction.rollback();
      console.error('Error al agregar nota:', dbError);
      return new Response(
        JSON.stringify({
          error: 'Error al agregar la nota en la base de datos',
          details: 'No se pudo guardar la nota. Por favor intente nuevamente.',
          technical: dbError.message,
        }),
        { status: 500 }
      );
    }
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