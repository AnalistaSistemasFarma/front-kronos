import sql from 'mssql';
import sqlConfig from '../../../../../dbconfig';
import { NextResponse } from 'next/server';
import { authorizeTicketChange } from '../../../../../lib/help-desk/ticketActor';

export async function POST(req) {
  try {
    const body = await req.json();
    const { assetIds, caseId } = body;

    const ticketId = Number(caseId);
    if (!Number.isInteger(ticketId) || ticketId <= 0 || !Array.isArray(assetIds)) {
      return new Response(
        JSON.stringify({
          error: 'Campos obligatorios faltantes',
          details: 'Se requiere el caso y la lista de activos.',
        }),
        { status: 400 }
      );
    }

    const actor = await authorizeTicketChange(ticketId);
    if (!actor.ok) {
      return NextResponse.json({ error: actor.error }, { status: actor.status });
    }

    const uniqueAssetIds = Array.from(new Set(assetIds.map(Number)));
    if (uniqueAssetIds.some((assetId) => !Number.isInteger(assetId) || assetId <= 0)) {
      return new Response(
        JSON.stringify({
          error: 'Activos inválidos',
          details: 'La lista de activos contiene identificadores no válidos.',
        }),
        { status: 400 }
      );
    }

    const pool = await sql.connect(sqlConfig);
    const transaction = new sql.Transaction(pool);

    try {
      await transaction.begin();

      const deleteRequest = new sql.Request(transaction);
      deleteRequest.input('caseId', sql.Int, ticketId);
      await deleteRequest.query(`
        DELETE FROM assets_assigned_tickets
        WHERE id_ticket = @caseId;
      `);

      for (const assetId of uniqueAssetIds) {
        const insertRequest = new sql.Request(transaction);
        insertRequest.input('assetId', sql.Int, assetId);
        insertRequest.input('caseId', sql.Int, ticketId);
        await insertRequest.query(`
          INSERT INTO assets_assigned_tickets (
            id_asset,
            id_ticket
          )
          VALUES (
            @assetId,
            @caseId
          );
        `);
      }

      await transaction.commit();
      console.info('[help-desk/assets] saved', { caseId: ticketId, userId: actor.userId, assetIds: uniqueAssetIds });

      return new Response(
        JSON.stringify({
          message: 'Activos asignados exitosamente',
          assetIds: uniqueAssetIds,
          success: true,
        }),
        { status: 201 }
      );
    } catch (dbError) {
      await transaction.rollback();
      console.error('Error assigning assets to ticket:', dbError);
      return new Response(
        JSON.stringify({
          error: 'Error al asignar los activos en la base de datos',
          details: 'No se pudo guardar la información. Por favor intente nuevamente.',
        }),
        { status: 500 }
      );
    }
  } catch (err) {
    console.error('General request error:', err);
    return new Response(
      JSON.stringify({
        error: 'Error del servidor al procesar la solicitud',
        details: 'Ocurrió un error inesperado. Por favor intente nuevamente más tarde.',
      }),
      { status: 500 }
    );
  }
}
