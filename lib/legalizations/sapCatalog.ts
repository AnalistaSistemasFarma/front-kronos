import 'server-only';
import { prisma } from '../prisma';
import type { CompanySapEndpoint } from '../invoices/access';
import { sapGet, sapGetAll, sapLogin, sapPost, type SapSession } from '../sap/serviceLayer';
import {
  chunk,
  cityName,
  codeKey,
  documentKey,
  nitDigits,
  summarizeHabits,
  summarizePerson,
  NO_HISTORY,
  type PersonHistory,
  type SupplierFacts,
  usualOf,
  type LegalizationCatalog,
} from './invoiceReading';

export const LEGALIZATIONS_URL = '/process/legalizations';

/** Lines of history that show how accounting treats each supplier (about one year in Farmalogica). */
const HISTORY_LINES = 1200;
const CANCELLED = 4;

export interface LegalizationCompany {
  idCompany: number;
  companyName: string;
  endpoint: CompanySapEndpoint;
}

/** Companies where the user has the module and SAP is configured. */
export async function getLegalizationCompanies(userEmail: string): Promise<LegalizationCompany[]> {
  const rows = await prisma.subprocessUserCompany.findMany({
    where: { companyUser: { user: { email: userEmail } }, subprocess: { subprocess_url: LEGALIZATIONS_URL } },
    include: { companyUser: { include: { company: { include: { sap_endpoints: true } } } } },
  });
  const companies = new Map<number, LegalizationCompany>();
  for (const { companyUser } of rows) {
    const company = companyUser.company;
    const ep = company.sap_endpoints.find((e) => e.is_active);
    if (!ep?.base_url || !ep.client) continue;
    companies.set(company.id_company, {
      idCompany: company.id_company,
      companyName: company.company.trim(),
      endpoint: { baseUrl: ep.base_url, username: ep.username ?? '', password: ep.password ?? '', companyDB: ep.client },
    });
  }
  return [...companies.values()].sort((a, b) => a.companyName.localeCompare(b.companyName, 'es'));
}

export const loginLegalizationCompany = (company: LegalizationCompany): Promise<SapSession> => sapLogin(company.endpoint);

type Row = Record<string, unknown>;
const str = (v: unknown) => String(v ?? '').trim();

/** Tax ID of the company, to check who the invoice was billed to. Without it that check is skipped. */
async function readCompanyNit(sap: SapSession): Promise<string> {
  try {
    const info = await sapPost<Row>(sap, 'CompanyService_GetAdminInfo', {});
    return nitDigits(info.FederalTaxID);
  } catch (error) {
    console.warn('Legalizations: SAP did not return the company tax ID.', error);
    return '';
  }
}

/** Everything the agent needs from SAP. Read only: the tables belong to the localization add-on. */
export async function readCatalog(sap: SapSession, companyName: string): Promise<LegalizationCatalog> {
  const [concepts, taxes, centers, history, companyNit] = await Promise.all([
    sapGetAll<Row>(sap, 'U_HBT_LEGCON?$select=Code,U_Codigo,U_Descripcion,U_AcctCode,U_Inactivo&$orderby=Code asc'),
    sapGetAll<Row>(sap, "SalesTaxCodes?$select=Code,Name,Rate&$filter=ValidForAP eq 'tYES' and Inactive eq 'tNO'&$orderby=Code asc"),
    sapGetAll<Row>(sap, "ProfitCenters?$select=CenterCode,CenterName&$filter=InWhichDimension eq 1 and Active eq 'tYES'&$orderby=CenterCode asc"),
    sapGetAll<Row>(
      sap,
      'U_HBT_LEGDET?$select=Code,U_CardCode,U_CardName,U_CodeConcepto,U_CodeIva,U_ProfitCode&$orderby=Code desc',
      { cap: HISTORY_LINES }
    ),
    readCompanyNit(sap),
  ]);
  return {
    companyName,
    companyNit,
    // A concept without account only works as the generic one; the others are functions of the SAP screen.
    concepts: concepts
      .filter((c) => str(c.U_Inactivo) !== 'Y' && (str(c.U_AcctCode) || codeKey(c.U_Codigo) === 'OTROS')) // english-check-ignore: SAP field name
      .map((c) => ({ code: str(c.U_Codigo), name: str(c.U_Descripcion).replace(/^[-*\s]+/, ''), account: str(c.U_AcctCode) })), // english-check-ignore: SAP field name
    taxCodes: taxes.map((t) => ({ code: String(t.Code ?? ''), name: str(t.Name), rate: Number(t.Rate) || 0 })),
    costCenters: centers.map((c) => ({ code: str(c.CenterCode), name: str(c.CenterName) })),
    habits: summarizeHabits(
      history.map((h) => ({
        nit: nitDigits(h.U_CardCode),
        name: str(h.U_CardName),
        concept: str(h.U_CodeConcepto),
        taxCode: String(h.U_CodeIva ?? ''),
        costCenter: str(h.U_ProfitCode),
      }))
    ),
  };
}

const POSTED = 3;
const PERSON_LEGALIZATIONS = 40;
/** Codes in one filter: longer ones make the URL too long for the Service Layer. */
const CODES_PER_QUERY = 15;

/** Digits of a SAP partner code: the same person has one code for cards and another for refunds (123TC, 123LG). */
export const personDigits = (cardCode: string) => /^\d+/.exec(cardCode.trim())?.[0] ?? '';

/** Posted legalizations of a person, summarized. The name and the document do not leave this function. */
export async function readPersonHistory(sap: SapSession, cardCode: string): Promise<PersonHistory> {
  const digits = personDigits(cardCode);
  if (digits.length < 5) return NO_HISTORY;
  const headers = await sapGetAll<Row>(
    sap,
    `U_HBT_LEGENC?$select=Code,U_CardCode&$filter=startswith(U_CardCode,'${digits}') and U_Estado eq ${POSTED}&$orderby=Code desc`,
    { cap: PERSON_LEGALIZATIONS }
  );
  const codes = headers.filter((h) => personDigits(str(h.U_CardCode)) === digits).map((h) => str(h.Code)).filter((c) => /^\d+$/.test(c));
  const lines: Row[] = [];
  for (const group of chunk(codes, CODES_PER_QUERY)) {
    const filter = group.map((c) => `U_CodeLegEnc eq '${c}'`).join(' or ');
    lines.push(...(await sapGetAll<Row>(sap, `U_HBT_LEGDET?$select=Code,U_CodeConcepto,U_CodeIva,U_ProfitCode,U_Comentario&$filter=${filter}&$orderby=Code desc`)));
  }
  return summarizePerson(
    lines.map((l) => ({ concept: str(l.U_CodeConcepto), taxCode: String(l.U_CodeIva ?? ''), costCenter: str(l.U_ProfitCode), comment: str(l.U_Comentario) })) // english-check-ignore: SAP field name
  );
}

export interface InvoiceRef {
  supplierNit: string;
  documentNumber: string;
}

/** The supplier in SAP, if it exists, and its city. */
export async function readSupplier(sap: SapSession, nit: string): Promise<Pick<SupplierFacts, 'registered' | 'city' | 'cardCode' | 'cardName'>> {
  const rows = await sapGetAll<Row>(
    sap,
    `BusinessPartners?$select=CardCode,CardName,City&$filter=CardType eq 'cSupplier' and (CardCode eq '${nit}' or startswith(FederalTaxID,'${nit}'))&$orderby=CardCode asc`,
    { cap: 20 }
  );
  const own = rows.find((r) => str(r.CardCode) === nit) ?? rows[0];
  return { registered: own !== undefined, city: cityName(str(own?.City)), ...(own ? { cardCode: str(own.CardCode), cardName: str(own.CardName) } : {}) };
}

/**
 * For each invoice, the legalization that already has it (by invoiceKey; cancelled ones do not count) and, for each
 * supplier, what SAP knows to complete the line.
 */
export async function lookUpInvoices(sap: SapSession, refs: InvoiceRef[]): Promise<{ recorded: Record<string, string>; suppliers: Record<string, SupplierFacts> }> {
  const wanted = new Set(refs.map((r) => `${r.supplierNit}|${documentKey(r.documentNumber)}`));
  const found = new Map<string, string[]>();
  const suppliers: Record<string, SupplierFacts> = {};
  for (const nit of new Set(refs.map((r) => r.supplierNit))) {
    const rows = await sapGetAll<Row>(
      sap,
      `U_HBT_LEGDET?$select=Code,U_IdDocumento,U_CodeLegEnc,U_CodeConcepto,U_ProfitCode&$filter=U_CardCode eq '${nit}'&$orderby=Code desc`,
      { cap: 2000 }
    );
    for (const r of rows) {
      const key = `${nit}|${documentKey(r.U_IdDocumento)}`; // english-check-ignore: SAP field name
      if (wanted.has(key)) found.set(key, [...new Set([...(found.get(key) ?? []), str(r.U_CodeLegEnc)])]);
    }
    const recent = rows.slice(0, 30);
    suppliers[nit] = {
      ...(await readSupplier(sap, nit)),
      usualCostCenter: usualOf(recent.map((r) => str(r.U_ProfitCode))),
      usualConcept: usualOf(recent.map((r) => str(r.U_CodeConcepto))),
    };
  }
  const recorded: Record<string, string> = {};
  for (const [key, codes] of found) {
    for (const code of codes) {
      if (!/^\d+$/.test(code)) continue;
      const data = await sapGet<{ value?: Row[] }>(sap, `U_HBT_LEGENC?$select=Code,U_Estado&$filter=Code eq '${code}'`);
      if (data.value?.[0] && Number(data.value[0].U_Estado) !== CANCELLED) { // english-check-ignore: SAP field name
        recorded[key] = String(Number(code));
        break;
      }
    }
  }
  return { recorded, suppliers };
}
