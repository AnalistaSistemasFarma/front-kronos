import sql from 'mssql';
import sqlConfig from '../../dbconfig.js';
import { sapGet, type SapSession } from '../sap/serviceLayer';
import { odataString } from '../purchases/drafts';
import type { SalesCompanyConfig } from './companyConfig';
import { applyServiceCoding, clientSites, DEFAULT_TYPE_RULE, parseTypeRule, type ClientSites, type CodedLineInput, type DiscountRule } from './serviceCoding';

/**
 * Server side of the service codes (see serviceCoding.ts): reads the business partner from SAP and the discount
 * rules from KRONOSDB, then applies the pure rules. Companies without service_coding_enabled are untouched.
 */

const key = (v: string) => `'${v.replace(/'/g, "''")}'`;

export function servicePartnerPath(cardCode: string): string {
  return `BusinessPartners(${key(cardCode)})?$select=CardCode,CardName,AdditionalID,BPAddresses`;
}

/** Active and pending rules of one company (and one client when given). Inactive rules are history only. */
export async function loadDiscountRules(companyId: number, clientCode?: string | null): Promise<DiscountRule[]> {
  const pool = await sql.connect(sqlConfig);
  const rq = pool.request().input('c', sql.Int, companyId);
  let where = `id_company = @c AND status <> N'inactive'`;
  if (clientCode) {
    rq.input('k', sql.NVarChar(2), clientCode);
    where += ' AND client_code = @k';
  }
  const r = await rq.query(`
    SELECT id, client_code, category, discount_percent, CONVERT(char(10), valid_from, 23) AS valid_from,
           CONVERT(char(10), valid_to, 23) AS valid_to, status
    FROM dbo.sales_service_discount WHERE ${where};`);
  return r.recordset.map((x: Record<string, unknown>) => ({
    id: Number(x.id),
    clientCode: String(x.client_code),
    category: x.category == null ? null : String(x.category),
    percent: Number(x.discount_percent),
    validFrom: String(x.valid_from),
    validTo: x.valid_to == null ? null : String(x.valid_to),
    status: String(x.status) as DiscountRule['status'],
  }));
}

export interface ServiceCodingDeps {
  sapGet: typeof sapGet;
  loadDiscountRules: typeof loadDiscountRules;
}

const defaultDeps: ServiceCodingDeps = { sapGet, loadDiscountRules };

/** Client code, coded sites and duplicates of a customer (for the form and the config screen). */
export async function readClientSites(sap: SapSession, cardCode: string, deps: Pick<ServiceCodingDeps, 'sapGet'> = defaultDeps): Promise<ClientSites & { cardName: string }> {
  const bp = await deps.sapGet<Record<string, unknown>>(sap, servicePartnerPath(cardCode));
  return { ...clientSites(bp), cardName: String(bp.CardName ?? '') };
}

async function itemNames(sap: SapSession, codes: string[], deps: Pick<ServiceCodingDeps, 'sapGet'>): Promise<Map<string, string>> {
  const unique = [...new Set(codes.filter(Boolean))];
  const out = new Map<string, string>();
  for (let i = 0; i < unique.length; i += 20) {
    const chunk = unique.slice(i, i + 20);
    const filter = chunk.map((c) => `ItemCode eq ${odataString(c)}`).join(' or ');
    const r = await deps.sapGet<{ value?: { ItemCode: string; ItemName: string }[] }>(sap, `Items?$select=ItemCode,ItemName&$filter=${filter}&$orderby=ItemCode&$top=${chunk.length}`);
    for (const it of r.value ?? []) out.set(String(it.ItemCode), String(it.ItemName ?? ''));
  }
  return out;
}

/**
 * Applies the service codes and automatic discounts to the offer lines before they go to SAP.
 * Returns the lines unchanged (and no SAP or database call) when the company does not use service codes.
 * `typedDescriptions` are the descriptions sent by the user (used only when the company lets the user edit them).
 */
export async function enforceServiceCoding<L extends CodedLineInput>(
  p: {
    sap: SapSession;
    companyId: number;
    conf: Pick<SalesCompanyConfig, 'serviceCodingEnabled' | 'serviceTypeRule' | 'descripcionEditable'> | null; // english-check-ignore: legacy SalesCompanyConfig field
    cardCode: string;
    shipToCode: string | null | undefined;
    lines: L[];
    typedDescriptions: (string | null | undefined)[];
    today: string;
  },
  deps: ServiceCodingDeps = defaultDeps
): Promise<{ lines: L[]; errors: { field: string; error: string }[]; applied: boolean }> {
  if (!p.conf?.serviceCodingEnabled) return { lines: p.lines, errors: [], applied: false };
  const bp = await deps.sapGet<Record<string, unknown>>(p.sap, servicePartnerPath(p.cardCode));
  const clientCode = clientSites(bp).clientCode;
  const discounts = clientCode ? await deps.loadDiscountRules(p.companyId, clientCode) : [];
  let descriptions = p.typedDescriptions;
  if (!p.conf.descripcionEditable) { // english-check-ignore: legacy SalesCompanyConfig field
    const names = await itemNames(p.sap, p.lines.map((l) => String(l.ItemCode ?? '').trim()), deps);
    descriptions = p.lines.map((l) => names.get(String(l.ItemCode ?? '').trim()) ?? '');
  }
  const r = applyServiceCoding({
    bp,
    shipToCode: p.shipToCode,
    lines: p.lines,
    descriptions,
    typeRule: parseTypeRule(p.conf.serviceTypeRule ?? DEFAULT_TYPE_RULE),
    discounts,
    today: p.today,
  });
  return { lines: r.lines, errors: r.errors, applied: true };
}
