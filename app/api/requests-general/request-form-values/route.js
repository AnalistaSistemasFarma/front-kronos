import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../auth/[...nextauth]/route';
import { resolveSessionUser } from '../../../../lib/chat/http';
import { sql, withMssqlPool } from '../../../../lib/mssqlPool';
import { canOpenRequestOutsideModule } from '../../../../lib/pharmacovigilance/access';
import { canAddRequestNote, loadRequestContext } from '../../../../lib/requests-general/requestActor';
import { fieldEditState, normalizeEditScope, reviewerOf } from '../../../../lib/workflow/fieldEditScope';

/** Without an answer there is no pencil, and the values still show. */
async function mayEditFields(pool, requestId) {
  try {
    const user = await resolveSessionUser();
    const context = user ? await loadRequestContext(pool, requestId, user.id) : null;
    return Boolean(context && canAddRequestNote(context.roles, context.isVigilance));
  } catch (error) {
    console.error('[request-form-values] edit permission', error);
    return false;
  }
}

export async function GET(req) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const idRequest = searchParams.get('id_request');

    if (!idRequest) {
      return NextResponse.json(
        { error: 'Se requiere el parámetro id_request' },
        { status: 400 }
      );
    }

    const loaded = await withMssqlPool(async (pool) => {
      // Pharmacovigilance reports carry health data: only the module subprocess or whoever handles them.
      if (!(await canOpenRequestOutsideModule(pool, session.user.email, parseInt(idRequest, 10)))) return null;
      // Orion: LEFT JOIN desde process_form_field para devolver todos los campos
      // activos del proceso (incl. firma Orion sin valor aún). Testing: editable + options.
      const valuesResult = await pool
        .request()
        .input('idRequest', sql.Int, parseInt(idRequest, 10))
        .query(`
        SELECT
          COALESCE(rfv.id, 0) AS id,
          pff.id AS id_form_field,
          pff.field_label,
          pff.field_type,
          pff.editable,
          pff.edit_scope,
          pff.config_json,
          rfv.id_option,
          o.option_label,
          rfv.value_text,
          COALESCE(rfv.locked, 0) AS locked
        FROM process_category_request_general pcr
        INNER JOIN process_form_field pff
          ON pff.id_process_category = pcr.id_process_category AND pff.active = 1
        LEFT JOIN request_form_value rfv
          ON rfv.id_form_field = pff.id AND rfv.id_request_general = pcr.id_request_general
        LEFT JOIN process_form_field_option o ON o.id = rfv.id_option
        WHERE pcr.id_request_general = @idRequest
        ORDER BY pff.display_order, pff.id
      `);

      const optionsResult = await pool
        .request()
        .input('idRequest', sql.Int, parseInt(idRequest, 10))
        .query(`
        SELECT o.id, o.id_form_field, o.option_label
        FROM process_form_field_option o
        INNER JOIN process_form_field ff ON ff.id = o.id_form_field
        INNER JOIN process_category_request_general pcr
          ON pcr.id_process_category = ff.id_process_category
        WHERE o.active = 1
          AND ff.editable = 1
          AND ff.active = 1
          AND pcr.id_request_general = @idRequest
        ORDER BY o.display_order, o.id
      `);

      const needsReviewer = valuesResult.recordset.some((v) => v.editable && normalizeEditScope(v.edit_scope) === 'reviewer');
      const hasOpenTask = needsReviewer
        ? Boolean(await reviewerOf(pool, parseInt(idRequest, 10), session.user.email))
        : false;

      // Same rule as update-form-values: who may not save a field does not get the pencil.
      const canEditFields = valuesResult.recordset.some((v) => v.editable) && (await mayEditFields(pool, parseInt(idRequest, 10)));

      return { values: valuesResult.recordset, options: optionsResult.recordset, hasOpenTask, canEditFields };
    });

    if (!loaded) {
      return NextResponse.json({ error: 'Solicitud no encontrada' }, { status: 404 });
    }
    const { values, options, hasOpenTask, canEditFields } = loaded;

    const optionsByField = {};
    for (const opt of options) {
      (optionsByField[opt.id_form_field] ||= []).push({
        id: opt.id,
        option_label: opt.option_label,
      });
    }

    const response = values.map((v) => ({
      ...v,
      // Already resolved for the current user (lib/workflow/fieldEditScope.ts).
      ...fieldEditState(v, hasOpenTask),
      ...(canEditFields ? {} : { editable: false }),
      options: optionsByField[v.id_form_field] || [],
    }));

    return NextResponse.json(response, { status: 200 });
  } catch (err) {
    console.error('Error en request-form-values:', err);
    return NextResponse.json(
      { error: 'Error procesando la solicitud', details: err.message },
      { status: 500 }
    );
  }
}
