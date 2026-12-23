import { sql, getPool } from '../../../../../lib/mssqlPool';
import { NextResponse } from 'next/server';
import { activeProcessBlock } from '../../../../../lib/requests-general/processBlockQuery';
import { createFormToken } from '../../../../../lib/requests-general/publicFormGuard';

// api-auth-audit: public external form (/formulario-externo) for people without an account; only processes with is_external = 1, form fields only

/**
 * PUBLIC endpoint (no login): returns the configuration of an external form.
 *
 * Security:
 *  - Answers only if the process exists AND has is_external = 1 (otherwise 404).
 *  - Returns only what the form needs: process name, fields and the public
 *    company brand (name + logo URL). It does NOT expose assignees, costs,
 *    user ids, tasks or internal company ids.
 *  - Returns a signed form token (time the form was opened) that the submit requires.
 */
export async function GET(req, { params }) {
  try {
    const { id } = await params;
    const idProcess = parseInt(id, 10);

    if (!idProcess || Number.isNaN(idProcess)) {
      return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
    }

    const pool = await getPool();

    // Gate: el proceso debe existir y estar marcado como externo.
    const processResult = await pool
      .request()
      .input('id', sql.Int, idProcess)
      .query(`
        SELECT process, is_external
        FROM process_category
        WHERE id = @id
      `);

    const processRow = processResult.recordset[0];
    // 404 tanto si no existe como si no es externo (no filtramos existencia interna).
    if (!processRow || processRow.is_external !== true) {
      return NextResponse.json({ error: 'Formulario no disponible' }, { status: 404 });
    }

    const [fieldsResult, optionsResult, condResult, brandResult, block] = await Promise.all([
      pool.request().input('idProcess', sql.Int, idProcess).query(`
        SELECT id, field_label, field_type, required, display_order, config_json
        FROM process_form_field
        WHERE active = 1 AND id_process_category = @idProcess
        ORDER BY display_order, id
      `),
      pool.request().input('idProcess', sql.Int, idProcess).query(`
        SELECT o.id, o.id_form_field, o.option_label, o.display_order
        FROM process_form_field_option o
        INNER JOIN process_form_field f ON f.id = o.id_form_field
        WHERE o.active = 1 AND f.active = 1 AND f.id_process_category = @idProcess
        ORDER BY o.display_order, o.id
      `),
      pool.request().input('idProcess', sql.Int, idProcess).query(`
        SELECT fco.id_form_field, fco.id_option
        FROM field_condition_option fco
        INNER JOIN process_form_field f ON f.id = fco.id_form_field
        WHERE f.active = 1 AND f.id_process_category = @idProcess
      `),
      // Public brand only: display name + logo URL for the company of this process.
      pool.request().input('idProcess', sql.Int, idProcess).query(`
        SELECT TOP 1 c.company AS company_name, c.company_logo AS company_logo
        FROM process_category pc
        INNER JOIN category_request cr ON cr.id = pc.id_category_request
        INNER JOIN company_category_request ccr ON ccr.id_category_request = cr.id
        INNER JOIN company c ON c.id_company = ccr.id_company
        WHERE pc.id = @idProcess
        ORDER BY ccr.id_company
      `),
      activeProcessBlock(pool, idProcess),
    ]);

    const optionsByField = {};
    for (const opt of optionsResult.recordset) {
      (optionsByField[opt.id_form_field] ||= []).push({
        id: opt.id,
        option_label: opt.option_label,
      });
    }

    const condByField = {};
    for (const c of condResult.recordset) {
      (condByField[c.id_form_field] ||= []).push(c.id_option);
    }

    const fields = fieldsResult.recordset.map((f) => ({
      id: f.id,
      field_label: f.field_label,
      field_type: f.field_type,
      required: Boolean(f.required),
      config_json: f.config_json ?? null,
      options: optionsByField[f.id] || [],
      conditions: condByField[f.id] || [],
    }));

    const brand = brandResult.recordset[0] || {};
    const rawLogo = typeof brand.company_logo === 'string' ? brand.company_logo.trim() : '';
    // Accept absolute http(s) logos, or site-relative assets under /landing/.
    const companyLogo =
      /^https?:\/\//i.test(rawLogo) || /^\/landing\//i.test(rawLogo) ? rawLogo : null;

    return NextResponse.json(
      {
        process_name: processRow.process,
        company_name: brand.company_name ? String(brand.company_name) : null,
        company_logo: companyLogo,
        fields,
        block,
        form_token: process.env.NEXTAUTH_SECRET ? createFormToken(process.env.NEXTAUTH_SECRET, idProcess) : null,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err) {
    console.error('Error en external-form GET:', err);
    return NextResponse.json(
      { error: 'Error procesando la solicitud' },
      { status: 500 }
    );
  }
}
