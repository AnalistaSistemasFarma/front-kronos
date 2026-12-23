import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { getInvoicesCompany, loginCompany, odataLiteral } from '../../../../lib/invoices/access';
import { sapsendDepartmentName } from '../../../../lib/sapsend/departments';
import { sapGet, sapLogout, SapError, type SapSession } from '../../../../lib/sap/serviceLayer';

const PAGE_SIZE = 20;

const LIST_SELECT = [
  'DocEntry',
  'DocNum',
  'CardCode',
  'CardName',
  'U_SEND_UserName',
  'DocDate',
  'Comments',
  'DocTotal',
  'DocCurrency',
].join(',');

const DETAIL_SELECT = [
  'DocEntry',
  'DocNum',
  'DocumentStatus',
  'CardCode',
  'CardName',
  'DocDate',
  'DocDueDate',
  'CreationDate',
  'RequriedDate',
  'Comments',
  'DocTotal',
  'DocTotalSys',
  'VatSum',
  'DocCurrency',
  'DocRate',
  'U_SEND_UserId',
  'U_SEND_UserName',
  'U_SEND_UserEmail',
  'U_SEND_Dep',
  'AttachmentEntry',
  'DocumentLines',
].join(',');

interface OrderFilters {
  order?: string;
  supplier?: string;
  requester?: string;
}

function buildFilter(filters: OrderFilters): string {
  const clauses = ["DocumentStatus eq 'bost_Open'"];
  const order = filters.order?.replace(/\D/g, '');
  if (order) clauses.push(`DocNum eq ${Number(order)}`);
  const supplier = filters.supplier?.trim();
  if (supplier) clauses.push(`contains(CardName, '${odataLiteral(supplier)}')`);
  const requester = filters.requester?.trim();
  if (requester) clauses.push(`contains(U_SEND_UserName, '${odataLiteral(requester)}')`);
  return clauses.join(' and ');
}

const RELATED_SELECT = [
  'DocEntry',
  'DocNum',
  'CardCode',
  'CardName',
  'NumAtCard',
  'U_SEND_UserName',
  'U_SEND_State',
  'DocDate',
  'CreationDate',
  'Comments',
  'DocTotal',
  'DocCurrency',
].join(',');

const RELATED_CAP = 200;

interface RelatedInvoice {
  DocEntry: number;
  DocNum?: number;
  CardCode?: string;
  CardName?: string;
  NumAtCard?: string | null;
  U_SEND_UserName?: string | null;
  U_SEND_State?: string | null;
  DocDate?: string | null;
  CreationDate?: string | null;
  Comments?: string | null;
  DocTotal?: number | null;
  DocCurrency?: string | null;
}

async function relatedInvoices(sap: SapSession, orderDocEntry: number): Promise<RelatedInvoice[]> {
  const filter = [
    'Drafts/DocEntry eq Drafts/DocumentLines/DocEntry',
    "Drafts/DocObjectCode eq 'oPurchaseInvoices'",
    'Drafts/DocumentLines/BaseType eq 22',
    `Drafts/DocumentLines/BaseEntry eq ${orderDocEntry}`,
  ].join(' and ');
  const path = encodeURI(
    `$crossjoin(Drafts,Drafts/DocumentLines)?$expand=Drafts($select=${RELATED_SELECT})&$filter=${filter}&$top=${RELATED_CAP}`
  );
  try {
    const data = await sapGet<{ value?: { Drafts?: RelatedInvoice }[] }>(sap, path, {
      Prefer: `odata.maxpagesize=${RELATED_CAP}`,
    });
    const byEntry = new Map<number, RelatedInvoice>();
    for (const row of data.value ?? []) {
      const draft = row.Drafts;
      if (draft && !byEntry.has(draft.DocEntry)) byEntry.set(draft.DocEntry, draft);
    }
    return [...byEntry.values()].sort((a, b) => b.DocEntry - a.DocEntry);
  } catch (error) {
    console.error('Error reading the invoices of a purchase order:', error);
    return [];
  }
}

function sapErrorResponse(error: unknown, what: string) {
  if (error instanceof SapError) {
    console.error(`SAP error ${what}:`, error.message);
    return NextResponse.json({ error: error.friendly || error.message }, { status: 502 });
  }
  console.error(`Error ${what}:`, error);
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await request.json().catch(() => ({}));
    const companyId = Number(body.companyId);
    const page = Math.max(0, Math.floor(Number(body.page) || 0));
    const company = Number.isInteger(companyId) ? await getInvoicesCompany(session.user.email, companyId) : null;
    if (!company) return NextResponse.json({ error: 'Sin acceso a esta empresa' }, { status: 403 });

    const query = new URLSearchParams();
    query.set('$filter', buildFilter(body.filters ?? {}));
    query.set('$select', LIST_SELECT);
    query.set('$orderby', 'DocEntry desc');
    query.set('$top', String(PAGE_SIZE));
    query.set('$skip', String(page * PAGE_SIZE));

    const sap = await loginCompany(company);
    try {
      const data = await sapGet<{ value?: Record<string, unknown>[] }>(sap, `PurchaseOrders?${query.toString()}`, {
        Prefer: `odata.maxpagesize=${PAGE_SIZE}`,
      });
      const rows = data.value ?? [];
      return NextResponse.json({ rows, hasMore: rows.length >= PAGE_SIZE });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    return sapErrorResponse(error, 'listing purchase orders for invoices');
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const params = request.nextUrl.searchParams;
    const companyId = Number(params.get('companyId'));
    const docEntry = Number(params.get('docEntry'));
    if (!Number.isInteger(companyId) || !Number.isInteger(docEntry) || docEntry <= 0) {
      return NextResponse.json({ error: 'Parámetros inválidos' }, { status: 400 });
    }
    const company = await getInvoicesCompany(session.user.email, companyId);
    if (!company) return NextResponse.json({ error: 'Sin acceso a esta empresa' }, { status: 403 });

    const sap = await loginCompany(company);
    try {
      const order = await sapGet<Record<string, unknown>>(sap, `PurchaseOrders(${docEntry})?$select=${DETAIL_SELECT}`);
      const related = await relatedInvoices(sap, docEntry);
      return NextResponse.json(
        {
          order: {
            ...order,
            companyId: company.idCompany,
            companyName: company.companyName,
            departmentName: sapsendDepartmentName(order.U_SEND_Dep),
            relatedInvoices: related,
            hasOpenInvoice: related.some((r) => r.U_SEND_State !== 'NAD'),
          },
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError && error.status === 404) {
      return NextResponse.json({ error: 'La orden de compra no existe' }, { status: 404 });
    }
    return sapErrorResponse(error, 'reading a purchase order for invoices');
  }
}
