import { sapGetAll, type SapSession } from '../sap/serviceLayer';

/**
 * SAPSEND user fields (U_SEND_*) that exist in a company's SAP database. They differ between companies and
 * databases: e.g. OLP production has no U_SEND_TraCreatedBy (it keeps U_SEND_UserName), and the Service Layer
 * rejects a $select with an unknown property (400 «Property ... is invalid»). Boards read the existing fields first
 * and select only those. Cached per database and table for one hour.
 */
const TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { at: number; fields: Set<string> }>();

export async function existingSendFields(sap: SapSession, table: 'ODRF' | 'ORDR' | 'OQUT'): Promise<Set<string>> {
  const key = `${sap.baseUrl}|${sap.companyDB}|${table}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.fields;
  const rows = await sapGetAll<{ Name: string }>(
    sap, `UserFieldsMD?$select=Name&$filter=TableName eq '${table}' and startswith(Name,'SEND_')`, { pageSize: 200, cap: 1000 }
  );
  const fields = new Set(rows.map((r) => `U_${r.Name}`));
  if (cache.size > 100) cache.clear();
  cache.set(key, { at: Date.now(), fields });
  return fields;
}

/** The wanted fields that exist, in the given order. PURE. */
export function pickExisting(wanted: readonly string[], existing: Set<string>): string[] {
  return wanted.filter((f) => existing.has(f));
}

/** For tests. */
export function clearSendFieldsCache() {
  cache.clear();
}
