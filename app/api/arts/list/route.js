import sql from 'mssql';
import sqlConfig from '../../../../dbconfig';
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../auth/[...nextauth]/route';
import {
  bindCompanyFilter,
  companyFilterSql,
  getArtsTraceabilityCompanyIds,
} from '../../../../lib/arts/access';

export async function GET(req) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    // Subprocess permission (/process/arts/trazability), per company.
    const companyIds = await getArtsTraceabilityCompanyIds(session.user.email);
    if (companyIds.length === 0) {
      return NextResponse.json(
        { error: 'No tiene permiso para ver la trazabilidad de artes.' },
        { status: 403 }
      );
    }

    const pool = await sql.connect(sqlConfig);

    const { searchParams } = new URL(req.url);
    const processName = searchParams.get('process')?.trim() || '';

    let query = `
      SELECT
        rg.id AS request_id,

        MAX(CASE WHEN f.field_label = 'Producto' THEN rfv.value_text END) AS product,

        MAX(CASE WHEN f_design.field_label = 'Titular (EJ: Farmalógica)' THEN rfv_design.value_text END) AS holder,

        MAX(CASE WHEN f_design.field_label = 'Pais' THEN rfv_design.value_text END) AS country,

        MAX(CASE WHEN f_design.field_label = 'Código de arte (EJ: 0000-00-XX)' THEN rfv_design.value_text END) AS art_code,

        MAX(CASE WHEN f_design.field_label = 'Código Sap' THEN rfv_design.value_text END) AS sap_code,

        MAX(CASE WHEN f_design.field_label = 'Registro sanitario (EJ: 2023M-0021145)' THEN rfv_design.value_text END) AS health_registration,

        request_design.created_at AS design_request_date,

        request_design.date_resolution AS design_closed_date,

        request_design.id AS design_request_id,

        imp2.signature_collection AS final_safety_approval,

        MAX(CASE WHEN tpc_design.task = 'Validación de Curvas' THEN trg_design.date_resolution END) AS curves_art,

        imp.art_printing,

        imp2.signature_collection,

        imp3.sgd_upload AS digitalization,

        imp2.signature_collection AS quality_delivery,

        imp3.sgd_upload,

        imp4.sapsend_update,

        imp4.sapsend_update AS supplier_delivery

      FROM requests_general rg

        INNER JOIN task_request_general trg
          ON trg.id_request_general = rg.id

        INNER JOIN task_process_category tpc
          ON trg.id_task = tpc.id

        INNER JOIN company c
          ON c.id_company = rg.id_company

        INNER JOIN [user] uc
          ON uc.id = rg.id_requester

        INNER JOIN status_case sc
          ON sc.id_status_case = trg.id_status

        LEFT JOIN [user] ua
          ON ua.id = trg.id_assigned

        INNER JOIN process_category_request_general pcrg
          ON trg.id_request_general = pcrg.id_request_general

        INNER JOIN process_category pc
          ON pcrg.id_process_category = pc.id

        INNER JOIN request_form_value rfv
          ON trg.id_request_general = rfv.id_request_general

        INNER JOIN process_form_field f
          ON f.id = rfv.id_form_field

        LEFT JOIN process_form_field_option o
          ON o.id = rfv.id_option

        INNER JOIN requests_general AS request_design
          ON request_design.id_origin_task = trg.id

        INNER JOIN task_request_general trg_design
          ON trg_design.id_request_general = request_design.id

        INNER JOIN task_process_category tpc_design
          ON trg_design.id_task = tpc_design.id

        INNER JOIN request_form_value rfv_design
          ON trg_design.id_request_general = rfv_design.id_request_general

        INNER JOIN process_form_field f_design
          ON f_design.id = rfv_design.id_form_field

        LEFT JOIN process_form_field_option o_design
          ON o_design.id = rfv_design.id_option

        OUTER APPLY (
          SELECT MAX(t.date_resolution) AS art_printing
          FROM task_request_general t
          INNER JOIN task_process_category tp ON tp.id = t.id_task
          WHERE t.id_request_general = rg.id
            AND tp.task LIKE '%Impresión y revisión física%'
        ) imp

        OUTER APPLY (
          SELECT MAX(t.date_resolution) AS signature_collection
          FROM task_request_general t
          INNER JOIN task_process_category tp ON tp.id = t.id_task
          WHERE t.id_request_general = rg.id
            AND tp.task LIKE '%Verificación y firmas (Producción y Calidad)%'
        ) imp2

        OUTER APPLY (
          SELECT MAX(t.date_resolution) AS sgd_upload
          FROM task_request_general t
          INNER JOIN task_process_category tp ON tp.id = t.id_task
          WHERE t.id_request_general = rg.id
            AND tp.task LIKE '%Digitalización y cargue en SGD%'
        ) imp3

        OUTER APPLY (
          SELECT MAX(t.date_resolution) AS sapsend_update
          FROM task_request_general t
          INNER JOIN task_process_category tp ON tp.id = t.id_task
          WHERE t.id_request_general = rg.id
            AND tp.task LIKE '%Actualización en SAPSEND y envío al proveedor%'
        ) imp4

      WHERE 1=1
    `;

    query += companyFilterSql('rg.id_company', companyIds);

    if (processName) {
      query += ` AND pc.process LIKE '%' + @process + '%'`;
    }

    query += `
      GROUP BY
        rg.id,
        request_design.id,
        request_design.created_at,
        request_design.date_resolution,
        imp.art_printing,
        imp2.signature_collection,
        imp3.sgd_upload,
        imp4.sapsend_update

      ORDER BY rg.id DESC;
    `;

    const request = pool.request();
    bindCompanyFilter(request, sql.Int, companyIds);
    if (processName) {
      request.input('process', sql.NVarChar, processName);
    }

    const result = await request.query(query);
    console.log('API LIST ARTS: rows', result.recordset.length, 'process', processName || '(all)');

    return NextResponse.json(result.recordset, { status: 200 });
  } catch (err) {
    console.error('API LIST ARTS: request failed:', err);
    return NextResponse.json(
      { error: 'Error procesando la solicitud', details: err.message },
      { status: 500 }
    );
  }
}
