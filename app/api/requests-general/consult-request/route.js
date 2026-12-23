import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../auth/[...nextauth]/route';
import { sql, withMssqlPool } from '../../../../lib/mssqlPool';
import { activeProcessBlocks } from '../../../../lib/requests-general/processBlockQuery';
import { isFirmaRequestCategoryOrProcess } from '../../../../lib/orion/access';
import {
  SQL_CATEGORIAS_CREACION,
  SQL_PROCESOS_CREACION,
} from '../../../../lib/requests-general/catalogoCreacion';

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get('companyId');

    const session = await getServerSession(authOptions);
    const withBlocks = Boolean(session?.user?.email);

    const queryCompanies = `
      SELECT 
        c.id_company, c.company
      FROM company c
    `;

    let queryCategories = SQL_CATEGORIAS_CREACION;

    if (companyId) {
      queryCategories += ` AND c.id_company = @companyId`;
    }

    queryCategories += ` ORDER BY cr.category`;

    let queryCategoriesNew = `
      SELECT DISTINCT
        category
      FROM category_request
      WHERE active = 1
    `;

    queryCategoriesNew += ` ORDER BY category`;

    let queryProcessCategoriesNew = `
      SELECT DISTINCT
        process
      FROM process_category
      WHERE active = 1
    `;

    queryProcessCategoriesNew += ` ORDER BY process`;

    // Misma consulta que usa el módulo Correo (lib/requests-general/catalogoCreacion).
    const queryProcessCategories = SQL_PROCESOS_CREACION;

    const queryAssignedUsers = `
      SELECT DISTINCT
        u.id,
        u.name
      FROM [user] u
      INNER JOIN process_category pc ON pc.assigned = u.id
      WHERE u.name IS NOT NULL AND u.name != ''
      ORDER BY u.name
    `;

    const [
      companiesRes,
      categoriesRes,
      processCategoriesRes,
      assignedUsersRes,
      categoriesNewRes,
      processCategoriesNewRes,
      blocks,
    ] = await withMssqlPool(async (pool) => {
      const categoriesRequest = pool.request();
      if (companyId) {
        categoriesRequest.input('companyId', sql.Int, Number(companyId));
      }

      return Promise.all([
        pool.request().query(queryCompanies),
        categoriesRequest.query(queryCategories),
        pool.request().query(queryProcessCategories),
        pool.request().query(queryAssignedUsers),
        pool.request().query(queryCategoriesNew),
        pool.request().query(queryProcessCategoriesNew),
        withBlocks ? activeProcessBlocks(pool) : new Map(),
      ]);
    });

    // Ocultar solo el leftover técnico Orion (categoría/proceso llamado exactamente
    // FIRMA o Firma digital). El workflow de negocio «Solicitud de firma» sí se ofrece.
    const categories = categoriesRes.recordset.filter(
      (c) => !isFirmaRequestCategoryOrProcess(c.category, null)
    );
    const processCategories = processCategoriesRes.recordset
      .filter((p) => !isFirmaRequestCategoryOrProcess(p.category, p.process))
      .map((p) => ({ ...p, block: blocks.get(p.id_process) ?? null }));
    const categoriesNew = categoriesNewRes.recordset.filter(
      (c) => !isFirmaRequestCategoryOrProcess(c.category, null)
    );
    const processCategoriesNew = processCategoriesNewRes.recordset.filter(
      (p) => !isFirmaRequestCategoryOrProcess(null, p.process)
    );

    return NextResponse.json(
      {
        companies: companiesRes.recordset,
        categories,
        processCategories,
        assignedUsers: assignedUsersRes.recordset,
        categoriesNew,
        processCategoriesNew,
        canCreateFirma: false,
      },
      { status: 200 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.toLowerCase().includes('abort')) {
      return NextResponse.json({ error: 'Solicitud cancelada', code: 'ABORTED' }, { status: 499 });
    }
    console.error('Error en el procesamiento de la solicitud:', err);
    return NextResponse.json(
      { error: 'Error procesando la solicitud', details: err.message },
      { status: 500 }
    );
  }
}
