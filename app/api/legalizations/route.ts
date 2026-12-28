import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../lib/chat/http';
import { nitDigits, documentKey } from '../../../lib/legalizations/invoiceReading';
import {
  findRecordedInvoices,
  getLegalizationCompanies,
  loginLegalizationCompany,
  readCatalog,
  readPersonHistory,
} from '../../../lib/legalizations/sapCatalog';
import { sapLogout, SapError } from '../../../lib/sap/serviceLayer';

/** Expense legalizations (pilot). This route only READS from SAP. */

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' };
const MAX_INVOICES = 60;

function failure(error: unknown) {
  if (error instanceof SapError) {
    console.error('Legalizations: SAP error:', error.message);
    return NextResponse.json({ error: 'No se pudo consultar SAP. Intenta de nuevo.' }, { status: 502 });
  }
  console.error('Legalizations: error:', error);
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}

/** Without companyId: companies of the user. With it: the SAP lists. With person too: how that person was recorded before. */
export async function GET(request: NextRequest) {
  const user = await resolveSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const companies = await getLegalizationCompanies(user.email);
    const raw = request.nextUrl.searchParams.get('companyId');
    if (!raw) {
      return NextResponse.json(
        { companies: companies.map(({ idCompany, companyName }) => ({ idCompany, companyName })) },
        { headers: NO_STORE }
      );
    }
    const company = companies.find((c) => c.idCompany === Number(raw));
    if (!company) return NextResponse.json({ error: 'Sin acceso a esta empresa' }, { status: 403 });
    const sap = await loginLegalizationCompany(company);
    try {
      const person = request.nextUrl.searchParams.get('person');
      if (person) return NextResponse.json({ history: await readPersonHistory(sap, person.slice(0, 50)) }, { headers: NO_STORE });
      return NextResponse.json({ catalog: await readCatalog(sap, company.companyName) }, { headers: NO_STORE });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    return failure(error);
  }
}

/** Which of these invoices are already in a legalization. */
export async function POST(request: NextRequest) {
  const user = await resolveSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await request.json().catch(() => null)) as { companyId?: unknown; invoices?: unknown } | null;
    const company = (await getLegalizationCompanies(user.email)).find((c) => c.idCompany === Number(body?.companyId));
    if (!company) return NextResponse.json({ error: 'Sin acceso a esta empresa' }, { status: 403 });
    const refs = (Array.isArray(body?.invoices) ? body.invoices : [])
      .slice(0, MAX_INVOICES)
      .map((x: { supplierNit?: unknown; documentNumber?: unknown } | null) => ({
        supplierNit: nitDigits(x?.supplierNit).slice(0, 20),
        documentNumber: String(x?.documentNumber ?? '').slice(0, 100),
      }))
      .filter((x) => x.supplierNit && documentKey(x.documentNumber));
    if (!refs.length) return NextResponse.json({ recorded: {} }, { headers: NO_STORE });
    const sap = await loginLegalizationCompany(company);
    try {
      return NextResponse.json({ recorded: await findRecordedInvoices(sap, refs) }, { headers: NO_STORE });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    return failure(error);
  }
}
