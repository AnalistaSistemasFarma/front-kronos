import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../../lib/chat/http';
import { hasAssigneeEmail, selectFields } from '../../../../../lib/invoices/assigneeFields';
import { checkInvoiceAccess, invoiceCompanySap } from '../../../../../lib/invoices/authorization';
import { sapGet, sapLogout, SapError, type SapSession } from '../../../../../lib/sap/serviceLayer';

const DRAFT_FIELDS = [
  'DocEntry',
  'DocObjectCode',
  'U_SEND_State',
  'CreationDate',
  'U_SL_Dep',
  'U_SEND_Dep',
  'U_SEND_UserId',
  'U_SEND_UserEmail',
  'DocumentLines',
];
const PURCHASE_ORDER = 22;
const PURCHASE_REQUEST = 1470000113;
const MAX_ORDERS = 20;

interface Line {
  BaseType?: number | null;
  BaseEntry?: number | null;
}

function baseEntries(lines: Line[] | undefined, baseType: number): number[] {
  const entries = (lines ?? [])
    .filter((l) => Number(l.BaseType) === baseType && Number(l.BaseEntry) > 0)
    .map((l) => Number(l.BaseEntry));
  return [...new Set(entries)];
}

async function readDocument(
  sap: SapSession,
  path: string
): Promise<{ DocEntry: number; DocNum?: number; CreationDate?: string; DocumentLines?: Line[] } | null> {
  try {
    return await sapGet(sap, path);
  } catch (error) {
    if (error instanceof SapError && error.status === 404) return null;
    throw error;
  }
}

export async function GET(request: NextRequest) {
  try {
    const user = await resolveSessionUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const sp = new URL(request.url).searchParams;
    const companyId = Number(sp.get('companyId'));
    const docEntry = Number(sp.get('docEntry'));
    if (!Number.isInteger(companyId) || companyId <= 0 || !Number.isInteger(docEntry) || docEntry <= 0) {
      return NextResponse.json({ error: 'Falta companyId o docEntry' }, { status: 400 });
    }

    const sap = await invoiceCompanySap(companyId);
    try {
      let draft: Record<string, unknown>;
      try {
        draft = await sapGet<Record<string, unknown>>(
          sap,
          `Drafts(${docEntry})?$select=${selectFields(DRAFT_FIELDS, await hasAssigneeEmail(sap))}`
        );
      } catch (error) {
        if (error instanceof SapError && error.status === 404) {
          return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 });
        }
        throw error;
      }
      const access = await checkInvoiceAccess(user.id, companyId, draft);
      if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

      const orderEntries = baseEntries(draft.DocumentLines as Line[] | undefined, PURCHASE_ORDER).slice(0, MAX_ORDERS);
      const orders = [];
      for (const entry of orderEntries) {
        const order = await readDocument(sap, `PurchaseOrders(${entry})?$select=DocEntry,DocNum,CreationDate,DocumentLines`);
        if (!order) {
          orders.push({ docEntry: entry, docNum: null, date: null, missing: true, requests: [] });
          continue;
        }
        const requests = [];
        for (const requestEntry of baseEntries(order.DocumentLines, PURCHASE_REQUEST)) {
          const req = await readDocument(sap, `PurchaseRequests(${requestEntry})?$select=DocEntry,DocNum,CreationDate`);
          requests.push({ docEntry: requestEntry, docNum: req?.DocNum ?? null, date: req?.CreationDate ?? null, missing: !req });
        }
        orders.push({ docEntry: order.DocEntry, docNum: order.DocNum ?? null, date: order.CreationDate ?? null, missing: false, requests });
      }

      return NextResponse.json(
        {
          invoice: { docEntry, state: draft.U_SEND_State ?? null, createdAt: draft.CreationDate ?? null },
          orders,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) {
      return NextResponse.json({ error: error.friendly || error.message }, { status: 502 });
    }
    console.error('Error reading the supplier invoice trace:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
