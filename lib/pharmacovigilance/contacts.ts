import type sqlTypes from 'mssql';
import { sql } from '../mssqlPool';
import { isMissingObject } from './casesDb';

type Pool = sqlTypes.ConnectionPool;

export type CompanyContact = {
  companyId: number;
  userId: string;
  name: string;
  email: string | null;
};

/**
 * Official pharmacovigilance contact for a company (client communication owner).
 * Returns null when the map is not installed yet or the company has no row.
 */
export async function loadCompanyContact(pool: Pool, companyId: number): Promise<CompanyContact | null> {
  if (!Number.isInteger(companyId) || companyId <= 0) return null;
  try {
    const r = await pool
      .request()
      .input('company', sql.Int, companyId)
      .query<{ id_company: number; id_user: string; name: string; email: string | null }>(`
        SELECT TOP 1 pcc.id_company, pcc.id_user, u.name, u.email
        FROM pharmacovigilance_company_contact pcc
        INNER JOIN [user] u ON u.id = pcc.id_user
        WHERE pcc.id_company = @company AND u.isActive = 1
      `);
    const row = r.recordset[0];
    if (!row) return null;
    return {
      companyId: row.id_company,
      userId: row.id_user,
      name: String(row.name || '').trim() || row.id_user,
      email: row.email ? String(row.email).trim() : null,
    };
  } catch (err) {
    if (isMissingObject(err)) return null;
    throw err;
  }
}

/** Contacts for several companies (inbox / dashboard). Missing map → empty Map. */
export async function loadCompanyContacts(
  pool: Pool,
  companyIds: number[]
): Promise<{ available: boolean; byCompany: Map<number, CompanyContact> }> {
  const byCompany = new Map<number, CompanyContact>();
  const ids = [...new Set(companyIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (ids.length === 0) return { available: true, byCompany };
  try {
    const r = await pool
      .request()
      .input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
      .query<{ id_company: number; id_user: string; name: string; email: string | null }>(`
        SELECT pcc.id_company, pcc.id_user, u.name, u.email
        FROM pharmacovigilance_company_contact pcc
        INNER JOIN [user] u ON u.id = pcc.id_user
        WHERE pcc.id_company IN (SELECT CAST([value] AS INT) FROM OPENJSON(@ids))
          AND u.isActive = 1
      `);
    for (const row of r.recordset) {
      byCompany.set(row.id_company, {
        companyId: row.id_company,
        userId: row.id_user,
        name: String(row.name || '').trim() || row.id_user,
        email: row.email ? String(row.email).trim() : null,
      });
    }
    return { available: true, byCompany };
  } catch (err) {
    if (isMissingObject(err)) return { available: false, byCompany };
    throw err;
  }
}
