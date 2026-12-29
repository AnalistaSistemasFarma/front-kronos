import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { getInvoicesCompany, loginCompany, odataLiteral } from '../../../../lib/invoices/access';
import { hasAssigneeEmail, selectFields } from '../../../../lib/invoices/assigneeFields';
import { assigneeStatus, invoiceAccessType, invoiceAssignee, isAssignedTo } from '../../../../lib/invoices/assignment';
import { invoiceDepartmentNames, listCompanyInvoiceAuthorizers } from '../../../../lib/invoices/authorization';
import { resolveInvoiceDepartment } from '../../../../lib/invoices/department';
import { readOrderDrafts } from '../../../../lib/invoices/creationGuards';
import { availableQuantity, pendingByLine, type OrderDrafts } from '../../../../lib/invoices/orderQuantity';
import { prisma } from '../../../../lib/prisma';
import { sapGet, sapLogout, SapError } from '../../../../lib/sap/serviceLayer';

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

const DETAIL_FIELDS = [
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
  'U_SL_Dep',
  'AttachmentEntry',
  'DocumentLines',
];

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
      const select = selectFields(DETAIL_FIELDS, await hasAssigneeEmail(sap));
      const order = await sapGet<Record<string, unknown>>(sap, `PurchaseOrders(${docEntry})?$select=${select}`);
      let orderDrafts: OrderDrafts | null = null;
      try {
        orderDrafts = await readOrderDrafts(sap, company.idCompany, docEntry);
      } catch (error) {
        console.error('Error reading the invoices of a purchase order:', error);
      }
      const related = orderDrafts?.drafts ?? [];
      const pending = orderDrafts ? pendingByLine(orderDrafts) : null;
      const documentLines = Array.isArray(order.DocumentLines)
        ? (order.DocumentLines as Record<string, unknown>[]).map((line) => {
            if (!pending) return line;
            const held = pending.get(Number(line.LineNum)) ?? 0;
            return {
              ...line,
              PendingInvoiceQuantity: held,
              AvailableQuantity: availableQuantity(Number(line.RemainingOpenQuantity ?? 0), held),
            };
          })
        : order.DocumentLines;
      const department = resolveInvoiceDepartment(order, company.idCompany);
      const sessionEmail = session.user.email.toLowerCase();
      const assignee = invoiceAssignee(order);
      const me = await prisma.companyUser.findFirst({
        where: { id_company: company.idCompany, user: { email: session.user.email } },
        select: { id_user_sapsend: true },
      });
      const [names, people] = department
        ? await Promise.all([
            invoiceDepartmentNames([department], company.idCompany),
            listCompanyInvoiceAuthorizers(company.idCompany),
          ])
        : [new Map<string, string>(), []];
      const departmentName = department ? (names.get(`${department.source}:${department.id}`) ?? null) : null;
      return NextResponse.json(
        {
          order: {
            ...order,
            DocumentLines: documentLines,
            companyId: company.idCompany,
            companyName: company.companyName,
            departmentName,
            department: department ? { ...department, name: departmentName } : null,
            authorizers: people
              .filter((p) => p.email.toLowerCase() !== sessionEmail && invoiceAccessType(p, department, assignee) != null)
              .map(({ id, name, email }) => ({ id, name, email })),
            assignee: {
              name: assignee.name,
              isCreator: isAssignedTo(assignee, { email: sessionEmail, sapsendUserId: me?.id_user_sapsend ?? null }),
              status: assigneeStatus(people, department, assignee),
            },
            relatedInvoices: related,
            relatedInvoicesError: orderDrafts == null,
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
