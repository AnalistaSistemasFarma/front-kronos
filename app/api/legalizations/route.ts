import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../lib/chat/http';
import { legalizationAccess, legalizationCompany } from '../../../lib/legalizations/draftService';
import { nitDigits } from '../../../lib/legalizations/invoiceReading';
import { lookUpInvoices, loginLegalizationCompany, readCatalog, readPersonHistory, type LegalizationCompany } from '../../../lib/legalizations/sapCatalog';
import { sapLogout, SapError, type SapSession } from '../../../lib/sap/serviceLayer';

// api-auth-audit: permission legalizationAccess() (lib/legalizations/draftService.ts): only who works on the request in accounting, the process owner or an admin
/** What SAP knows to read the invoices of a legalization. This route only READS from SAP. */

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' };
const MAX_INVOICES = 200;

async function withSap(rawId: unknown, read: (sap: SapSession, company: LegalizationCompany, creditor: string) => Promise<unknown>) {
  const user = await resolveSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const requestId = Number(rawId);
    const access = Number.isInteger(requestId) && requestId > 0 ? await legalizationAccess(requestId, user.id) : null;
    if (!access?.canCreate) return NextResponse.json({ error: 'Sin acceso a esta solicitud' }, { status: 403 });
    const company = await legalizationCompany(access);
    if (!company) return NextResponse.json({ error: 'La empresa no tiene conexión activa con SAP.' }, { status: 409 });
    const sap = await loginLegalizationCompany(company);
    try {
      return NextResponse.json(await read(sap, company, access.legalization.creditor), { headers: NO_STORE });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) {
      console.error('Legalizations: SAP error:', error.message);
      return NextResponse.json({ error: 'No se pudo consultar SAP. Intenta de nuevo.' }, { status: 502 });
    }
    console.error('Legalizations: error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/** ?requestId=N: the SAP lists, and how the person who is paid back was recorded before. */
export const GET = (request: NextRequest) =>
  withSap(request.nextUrl.searchParams.get('requestId'), async (sap, company, creditor) => ({
    catalog: await readCatalog(sap, company.companyName),
    history: await readPersonHistory(sap, creditor),
  }));

/** { requestId, invoices }: which ones are already in a legalization, and what SAP knows of their suppliers. */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { requestId?: unknown; invoices?: unknown } | null;
  const refs = (Array.isArray(body?.invoices) ? body.invoices : [])
    .slice(0, MAX_INVOICES)
    .map((x: { supplierNit?: unknown; documentNumber?: unknown } | null) => ({
      supplierNit: nitDigits(x?.supplierNit).slice(0, 20),
      documentNumber: String(x?.documentNumber ?? '').slice(0, 100),
    }))
    .filter((x) => x.supplierNit);
  return withSap(body?.requestId, async (sap) => (refs.length ? lookUpInvoices(sap, refs) : { recorded: {}, suppliers: {} }));
}
