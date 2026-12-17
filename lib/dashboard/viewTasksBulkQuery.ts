import 'server-only';
import type { ConnectionPool } from 'mssql';
import { sql } from '../mssqlPool';
import {
  normalizeCategoryNames,
  normalizeVwTareasRows,
  uniquePositiveIds,
  type DashboardTaskRow,
} from './viewTasksQuery';

/**
 * Bulk lookups of the view-tasks route. SQL Server accepts at most 2100 parameters per request
 * (error 8003), so lists of ids or names travel as ONE NVARCHAR(MAX) JSON parameter expanded with
 * OPENJSON (needs compatibility level >= 130; KRONOSDB and KRONOSDB_PRUEBAS are at 130).
 * Server-only: viewTasksQuery.ts stays free of mssql runtime imports because client code uses it.
 */

export const TASKS_BY_REQUEST_IDS_SQL = `
    SELECT *
    FROM [vw_tareas_solicitudes]
    WHERE ID_Solicitud IN (SELECT CAST([value] AS INT) FROM OPENJSON(@ids))
    ORDER BY ID_Solicitud, id_tarea
  `;

export const CATEGORY_MEMBERS_BY_NAMES_SQL = `
    SELECT
      LTRIM(RTRIM(REPLACE(cr.category, CHAR(13) + CHAR(10), ' '))) AS category,
      LTRIM(RTRIM(u.name)) AS member
    FROM user_category_request_general ucrg
    INNER JOIN category_request cr ON cr.id = ucrg.id_category
    INNER JOIN [user] u ON u.id = ucrg.id_user
    WHERE LTRIM(RTRIM(REPLACE(cr.category, CHAR(13) + CHAR(10), ' ')))
      IN (SELECT CAST([value] AS NVARCHAR(4000)) FROM OPENJSON(@names))
    ORDER BY category, member
  `;

/** All tasks of the given requests (no date filter). One JSON parameter, whatever the list size. */
export async function queryTasksBySolicitudIds(
  pool: ConnectionPool,
  solicitudIds: number[]
): Promise<DashboardTaskRow[]> {
  const uniqueIds = uniquePositiveIds(solicitudIds);
  if (uniqueIds.length === 0) return [];

  const result = await pool
    .request()
    .input('ids', sql.NVarChar(sql.MAX), JSON.stringify(uniqueIds))
    .query(TASKS_BY_REQUEST_IDS_SQL);
  return normalizeVwTareasRows(result.recordset as Record<string, unknown>[]);
}

/** Team members per category (user_category_request_general). One JSON parameter. */
export async function queryCategoryMembersByNames(
  pool: ConnectionPool,
  categoryNames: string[]
): Promise<Record<string, string[]>> {
  const normalizedNames = normalizeCategoryNames(categoryNames);
  if (normalizedNames.length === 0) return {};

  const result = await pool
    .request()
    .input('names', sql.NVarChar(sql.MAX), JSON.stringify(normalizedNames))
    .query(CATEGORY_MEMBERS_BY_NAMES_SQL);
  const roster: Record<string, string[]> = {};

  for (const row of result.recordset as { category: string; member: string }[]) {
    const category = row.category?.trim();
    const member = row.member?.trim();
    if (!category || !member) continue;
    if (!roster[category]) roster[category] = [];
    if (!roster[category].includes(member)) roster[category].push(member);
  }

  return roster;
}
