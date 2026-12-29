import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../auth/[...nextauth]/route';
import { attachmentName, getInvoicesAccess, isCompanyReady, loginCompany, odataLiteral } from '../../../lib/invoices/access';
import { sapsendDepartmentsByName } from '../../../lib/sapsend/departments';
import { departmentKey, getInvoiceCreator, invoiceCreators, invoiceDepartmentNames } from '../../../lib/invoices/authorization';
import {
  departmentFilterClause,
  parseDepartmentFilter,
  resolveInvoiceDepartment,
  type InvoiceDepartment,
} from '../../../lib/invoices/department';
import { prisma } from '../../../lib/prisma';
import { mimeFor } from '../../../lib/purchases/attachments';
import {
  sapGet,
  sapGetAll,
  sapGetBinary,
  sapGetText,
  sapLogout,
  SapError,
  type SapSession,
} from '../../../lib/sap/serviceLayer';
import { brandName } from '../../../lib/brand/config';

const INVOICES_DOC_OBJECT_CODE = 'oPurchaseInvoices';

const PAGE_SIZE = 20;

const EXPORT_CAP = 2000;

const LIST_SELECT = [
  'DocEntry',
  'DocNum',
  'DocCurrency',
  'VatSum',
  'DocTotal',
  'DocTotalSys',
  'CardCode',
  'CardName',
  'U_SEND_UserName',
  'DocDate',
  'CreationDate',
  'Comments',
  'U_SEND_Dep',
  'U_SL_Dep',
  'U_SEND_State',
  'U_SEND_InterComments',
  'U_link_factura',
  'U_consecutivo_drive',
  'U_Motivo_Can_Solicitud',
  'U_SEND_Transability',
  'NumAtCard',
].join(',');

const INVOICE_STATES = ['none', 'B', 'LA', 'A', 'NAD'] as const;
type InvoiceState = (typeof INVOICE_STATES)[number];

interface InvoiceFilters {
  order?: string;
  document?: string;
  state?: string;
  department?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
}

interface ListRequestBody {
  companyId?: number;
  filters?: InvoiceFilters;
  page?: number;
  withCounts?: boolean;
  export?: boolean;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function stateClause(state: string): string | null {
  if (state === 'none') return 'U_SEND_State eq null';
  if ((INVOICE_STATES as readonly string[]).includes(state)) return `U_SEND_State eq '${state}'`;
  return null;
}

function buildFilter(filters: InvoiceFilters, department: InvoiceDepartment | null, state?: string): string {
  const clauses = [`DocObjectCode eq '${INVOICES_DOC_OBJECT_CODE}'`];

  const order = filters.order?.trim();
  if (order) clauses.push(`contains(U_consecutivo_drive, '${odataLiteral(order)}')`);

  const document = filters.document?.replace(/\D/g, '');
  if (document) clauses.push(`DocEntry eq ${Number(document)}`);

  if (department) clauses.push(`(${departmentFilterClause(department)})`);

  if (filters.dateFrom && ISO_DATE.test(filters.dateFrom)) clauses.push(`CreationDate ge '${filters.dateFrom}'`);
  if (filters.dateTo && ISO_DATE.test(filters.dateTo)) clauses.push(`CreationDate le '${filters.dateTo}'`);

  const search = filters.search?.trim();
  if (search) {
    const term = odataLiteral(search);
    clauses.push(
      `(contains(CardName, '${term}') or contains(CardCode, '${term}') or contains(NumAtCard, '${term}'))`
    );
  }

  const stateFilter = state ? stateClause(state) : null;
  if (stateFilter) clauses.push(stateFilter);

  return clauses.join(' and ');
}

async function departmentOptions(companyId: number) {
  const synerlink = await prisma.department.findMany({
    select: { id_department: true, department: true },
    orderBy: { department: 'asc' },
  });
  return [
    {
      group: brandName(),
      items: synerlink.map((d) => ({ value: `synerlink:${d.id_department}`, label: d.department })),
    },
    {
      group: 'SAPSEND',
      items: sapsendDepartmentsByName(companyId).map((d) => ({ value: `sapsend:${d.id}`, label: d.name })),
    },
  ];
}

async function detailDepartment(invoice: Record<string, unknown>, companyId: number) {
  const department = resolveInvoiceDepartment(invoice, companyId);
  const names = await invoiceDepartmentNames([department], companyId);
  return { departmentKey: departmentKey(department) || null, departmentName: names.get(departmentKey(department)) ?? null };
}

function listPath(filter: string, top: number, skip: number): string {
  const query = new URLSearchParams();
  query.set('$filter', filter);
  query.set('$select', LIST_SELECT);
  query.set('$orderby', 'DocEntry desc');
  query.set('$top', String(top));
  query.set('$skip', String(skip));
  return `Drafts?${query.toString()}`;
}

async function countDrafts(session: SapSession, filter: string): Promise<number | null> {
  try {
    const text = await sapGetText(session, `Drafts/$count?$filter=${encodeURIComponent(filter)}`);
    const n = Number(text.trim());
    return Number.isFinite(n) ? n : null;
  } catch (error) {
    console.error('Error counting supplier invoices:', error);
    return null;
  }
}

async function stateCounts(session: SapSession, filters: InvoiceFilters, department: InvoiceDepartment | null) {
  const keys = ['all', ...INVOICE_STATES] as const;
  const values = await Promise.all(
    keys.map((key) => countDrafts(session, buildFilter(filters, department, key === 'all' ? undefined : key)))
  );
  return Object.fromEntries(keys.map((key, i) => [key, values[i]])) as Record<'all' | InvoiceState, number | null>;
}

export async function POST(request: NextRequest) {
  let companies: { idCompany: number; companyName: string }[] = [];
  let failedCompany: { idCompany: number; companyName: string } | undefined;
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body: ListRequestBody = await request.json().catch(() => ({}));
    const filters = body.filters ?? {};
    const page = Math.max(0, Math.floor(Number(body.page) || 0));

    const access = (await getInvoicesAccess(session.user.email)).filter(isCompanyReady);
    companies = access.map((a) => ({ idCompany: a.idCompany, companyName: a.companyName }));
    const company =
      body.companyId != null ? access.find((a) => a.idCompany === Number(body.companyId)) : access[0];

    if (!company) {
      if (body.companyId != null && access.length > 0) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
      return NextResponse.json({ companyId: null, companies, rows: [], hasMore: false });
    }

    // The SAPSEND departments change with the company: a filter that does not exist in this one matches nothing.
    const departmentFilter = filters.department?.trim() ? parseDepartmentFilter(filters.department, company.idCompany) : null;
    if (filters.department?.trim() && !departmentFilter) {
      return NextResponse.json({ error: 'Ese departamento no existe en esta empresa', companies, companyId: company.idCompany }, { status: 400 });
    }

    failedCompany = { idCompany: company.idCompany, companyName: company.companyName };
    const sap = await loginCompany(company);

    try {
      const filter = buildFilter(filters, departmentFilter, filters.state);
      const tagAll = async (rows: Record<string, unknown>[]) => {
        const departments = rows.map((row) => resolveInvoiceDepartment(row, company.idCompany));
        const [names, creators] = await Promise.all([
          invoiceDepartmentNames(departments, company.idCompany),
          invoiceCreators(company.idCompany, rows.map((row) => Number(row.DocEntry))),
        ]);
        return rows.map((row, i) => ({
          ...row,
          createdByName: creators.get(Number(row.DocEntry))?.name ?? null,
          companyId: company.idCompany,
          companyName: company.companyName,
          departmentKey: departmentKey(departments[i]) || null,
          departmentName: names.get(departmentKey(departments[i])) ?? null,
        }));
      };

      if (body.export) {
        const rows = await sapGetAll<Record<string, unknown>>(sap, listPath(filter, EXPORT_CAP, 0), {
          pageSize: 500,
          cap: EXPORT_CAP,
        });
        return NextResponse.json({
          companyId: company.idCompany,
          companies,
          rows: await tagAll(rows),
          hasMore: false,
          truncated: rows.length >= EXPORT_CAP,
        });
      }

      const [pageData, counts] = await Promise.all([
        sapGet<{ value?: Record<string, unknown>[] }>(sap, listPath(filter, PAGE_SIZE, page * PAGE_SIZE), {
          Prefer: `odata.maxpagesize=${PAGE_SIZE}`,
        }),
        body.withCounts ? stateCounts(sap, filters, departmentFilter) : Promise.resolve(undefined),
      ]);
      const rows = pageData.value ?? [];

      return NextResponse.json({
        companyId: company.idCompany,
        companies,
        rows: await tagAll(rows),
        hasMore: rows.length >= PAGE_SIZE,
        counts,
        departments: body.withCounts ? await departmentOptions(company.idCompany) : undefined,
      });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) {
      console.error('SAP error listing supplier invoices:', error.message);
      return NextResponse.json(
        { error: error.message, companies, companyId: failedCompany?.idCompany ?? null },
        { status: 502 }
      );
    }
    console.error('Error listing supplier invoices:', error);
    return NextResponse.json(
      { error: 'Internal server error', companies, companyId: failedCompany?.idCompany ?? null },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const sp = new URL(request.url).searchParams;
    const companyId = Number(sp.get('companyId'));
    const docEntry = Number(sp.get('docEntry'));
    const lineParam = sp.get('line');
    const line = lineParam == null ? null : Number(lineParam);
    if (!companyId || !Number.isInteger(docEntry) || docEntry <= 0) {
      return NextResponse.json({ error: 'Falta companyId o docEntry' }, { status: 400 });
    }
    if (line != null && (!Number.isInteger(line) || line < 0)) {
      return NextResponse.json({ error: 'Línea de anexo inválida' }, { status: 400 });
    }

    const company = (await getInvoicesAccess(session.user.email)).find(
      (a) => a.idCompany === companyId && isCompanyReady(a)
    );
    if (!company) {
      return NextResponse.json({ error: 'Sin acceso a esta empresa' }, { status: 403 });
    }

    const sap = await loginCompany(company);

    try {
      const invoice = await sapGet<Record<string, unknown>>(sap, `Drafts(${docEntry})`);
      if (invoice.DocObjectCode !== INVOICES_DOC_OBJECT_CODE) {
        return NextResponse.json({ error: 'Factura no encontrada' }, { status: 404 });
      }

      const attachmentEntry = Number(invoice.AttachmentEntry) || null;
      let attachmentLines: Record<string, unknown>[] = [];
      if (attachmentEntry) {
        try {
          const att = await sapGet<{ Attachments2_Lines?: Record<string, unknown>[] }>(
            sap,
            `Attachments2(${attachmentEntry})`
          );
          attachmentLines = att.Attachments2_Lines ?? [];
        } catch (error) {
          if (!(error instanceof SapError) || error.status !== 404 || line != null) throw error;
        }
      }

      if (line != null) {
        const target = attachmentLines.find((l) => Number(l.LineNum) === line);
        if (!attachmentEntry || !target) {
          return NextResponse.json({ error: 'Anexo no encontrado' }, { status: 404 });
        }
        const name = attachmentName(target);
        const file = await sapGetBinary(
          sap,
          `Attachments2(${attachmentEntry})/$value?filename='${encodeURIComponent(name.replace(/'/g, "''"))}'`
        );
        const type = mimeFor(name);
        return new NextResponse(new Uint8Array(file.data), {
          headers: {
            'Content-Type': type !== 'application/octet-stream' ? type : file.contentType,
            'Content-Disposition': `${sp.get('download') === '1' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`,
            'Cache-Control': 'private, no-store',
          },
        });
      }

      const attachments = attachmentLines.map((l) => ({
        line: Number(l.LineNum),
        name: attachmentName(l),
        date: l.AttachmentDate ?? null,
      }));

      return NextResponse.json(
        {
          invoice: {
            ...invoice,
            companyId: company.idCompany,
            companyName: company.companyName,
            createdByName: (await getInvoiceCreator(company.idCompany, docEntry))?.name ?? null,
            ...(await detailDepartment(invoice, company.idCompany)),
          },
          attachments,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) {
      const notFound = error.status === 404;
      return NextResponse.json(
        { error: notFound ? 'Factura no encontrada' : error.friendly },
        { status: notFound ? 404 : 502 }
      );
    }
    console.error('Error reading supplier invoice:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
