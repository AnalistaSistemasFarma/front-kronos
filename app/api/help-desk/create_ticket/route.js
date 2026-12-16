import sql from 'mssql';
import sqlConfig from '../../../../dbconfig.js';
import { normalizeHelpDeskTechnicianId } from '../../../../lib/help-desk/requesterSql';
import { resolveCreateTicketCaller } from '../../../../lib/help-desk/guard';

// api-auth-audit: public temporarily open for the Power Automate mail-to-case flow, which sends no credential; TODO require INTEGRATION_API_KEYS (see resolveCreateTicketCaller)
export async function POST(req) {
  try {
    const auth = await resolveCreateTicketCaller(req);
    if (!auth.ok) return auth.response;

    const body = await req.json();
    const {
      requestType,
      priority,
      technician,
      category,
      subcategory,
      site,
      requester,
      asunto,
      department,
      activity,
      description,
      company,
    } = body;

    if (
      !requestType ||
      !category ||
      !asunto ||
      !description
    ) {
      return new Response(
        JSON.stringify({
          error: 'Campos obligatorios faltantes',
          details: 'Por favor complete todos los campos requeridos antes de enviar el formulario',
        }),
        { status: 400 }
      );
    }

    const pool = await sql.connect(sqlConfig);
    const transaction = new sql.Transaction(pool);
    // Sin técnico elegido → NULL explícito (así el filtro "Sin asignar" los encuentra).
    const technicianId = normalizeHelpDeskTechnicianId(technician);

    try {
      await transaction.begin();

      const insertCaseQuery = `
        INSERT INTO [case] (
          [description],
          subject_case,
          creation_date,
          id_technical,
          requester,
          place,
          id_department,
          case_type,
          [priority],
          company,
          id_status_case
        )
        OUTPUT INSERTED.id_case
        VALUES (
          @description,
          @asunto,
          -- Server date-time, same as end_date on close (was date-only in UTC before:
          -- after 7 p.m. local it stored tomorrow's date).
          SYSDATETIME(),
          @technician,
          @requester,
          @site,
          @department,
          @requestType,
          @priority,
          @company,
          1
        );
      `;

      const request = new sql.Request(transaction);
      request.input('description', sql.Text, description);
      request.input('asunto', sql.NVarChar(1000), asunto);
      request.input('technician', sql.Int, technicianId);
      request.input('requester', sql.Int, requester);
      request.input('site', sql.NVarChar(1000), site);
      request.input('department', sql.Int, department);
      request.input('requestType', sql.NVarChar(50), requestType);
      request.input('priority', sql.NVarChar(1000), priority);
      request.input('company', sql.Int, company);

      const caseResult = await request.query(insertCaseQuery);
      const newCaseId = caseResult.recordset[0].id_case;

      const insertCategoryCaseQuery = `
        INSERT INTO category_case (id_case, id_category, id_subcategory, id_activity)
        VALUES (@id_case, @id_category, @id_subcategory, @id_activity);
      `;

      const categoryCaseRequest = new sql.Request(transaction);
      categoryCaseRequest.input('id_case', sql.Int, newCaseId);
      categoryCaseRequest.input('id_category', sql.Int, category);
      categoryCaseRequest.input('id_subcategory', sql.Int, subcategory);
      categoryCaseRequest.input('id_activity', sql.Int, activity);

      await categoryCaseRequest.query(insertCategoryCaseQuery);
      await transaction.commit();

      return new Response(
        JSON.stringify({
          message: 'Caso creado exitosamente',
          id_case: newCaseId,
          success: true,
        }),
        { status: 201 }
      );
    } catch (dbError) {
      await transaction.rollback();
      console.error('Error en el proceso de creación:', dbError);
      return new Response(
        JSON.stringify({
          error: 'Error al crear el caso en la base de datos',
          details: 'No se pudo guardar la información. Por favor intente nuevamente.',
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
