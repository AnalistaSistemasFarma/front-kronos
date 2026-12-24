import { NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../lib/chat/http';
import {
  departmentKey,
  getInvoiceAuthorizerScope,
  invoiceCompanySap,
  invoiceDepartmentNames,
  INVOICE_DRAFT_OBJECT,
  PENDING_STATE,
  type InvoiceCompanyScope,
} from '../../../../lib/invoices/authorization';
import { matchesUserDepartment, resolveInvoiceDepartment, type InvoiceDepartment } from '../../../../lib/invoices/department';
import { prisma } from '../../../../lib/prisma';
import { sapGetAll, sapLogout, SapError } from '../../../../lib/sap/serviceLayer';

const SELECT = [
  'DocEntry',
  'DocNum',
  'CardCode',
  'CardName',
  'NumAtCard',
  'DocTotal',
  'DocCurrency',
  'CreationDate',
  'U_SL_Dep',
  'U_SEND_Dep',
  'U_SEND_UserName',
].join(',');
const FILTER = `DocObjectCode eq '${INVOICE_DRAFT_OBJECT}' and U_SEND_State eq '${PENDING_STATE}'`;
const MAX_DRAFTS_PER_COMPANY = 2000;

interface DraftRow {
  DocEntry: number;
  DocNum?: number;
  CardCode?: string;
  CardName?: string;
  NumAtCard?: string | null;
  DocTotal?: number;
  DocCurrency?: string;
  CreationDate?: string;
  U_SL_Dep?: string | null;
  U_SEND_Dep?: string | null;
  U_SEND_UserName?: string | null;
}

interface CompanyResult {
  scope: InvoiceCompanyScope;
  mine: { row: DraftRow; department: InvoiceDepartment }[];
  unassigned: { docEntry: number; sendDep: string | null }[];
}

async function readCompany(scope: InvoiceCompanyScope, userId: string): Promise<CompanyResult> {
  const sap = await invoiceCompanySap(scope.companyId);
  let rows: DraftRow[];
  try {
    rows = await sapGetAll<DraftRow>(sap, `Drafts?$select=${SELECT}&$filter=${FILTER}&$orderby=DocEntry desc`, {
      pageSize: 200,
      cap: MAX_DRAFTS_PER_COMPANY,
    });
  } finally {
    await sapLogout(sap);
  }
  const created = await prisma.supplierInvoiceDraft.findMany({
    where: { company_id: scope.companyId, created_by: userId, draft_doc_entry: { in: rows.map((r) => r.DocEntry) } },
    select: { draft_doc_entry: true },
  });
  const ownDrafts = new Set(created.map((c) => c.draft_doc_entry));

  const mine: CompanyResult['mine'] = [];
  const unassigned: CompanyResult['unassigned'] = [];
  for (const row of rows) {
    const department = resolveInvoiceDepartment(row);
    if (!department) {
      unassigned.push({ docEntry: row.DocEntry, sendDep: row.U_SEND_Dep ? String(row.U_SEND_Dep).trim() : null });
      continue;
    }
    if (ownDrafts.has(row.DocEntry)) continue;
    if (matchesUserDepartment(department, scope)) mine.push({ row, department });
  }
  return { scope, mine, unassigned };
}

export async function GET() {
  try {
    const user = await resolveSessionUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const scopes = await getInvoiceAuthorizerScope(user.id);
    if (scopes.length === 0) {
      return NextResponse.json({ enabled: false, invoices: [], unassigned: [], failedCompanies: [] });
    }

    const settled = await Promise.allSettled(scopes.map((scope) => readCompany(scope, user.id)));
    const results: CompanyResult[] = [];
    const failedCompanies: { companyId: number; company: string; error: string }[] = [];
    settled.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        results.push(r.value);
        return;
      }
      const scope = scopes[i];
      const reason = r.reason;
      console.error(`Invoice authorizations: cannot read SAP of company ${scope.companyId}:`, reason);
      failedCompanies.push({
        companyId: scope.companyId,
        company: scope.company,
        error: reason instanceof SapError ? reason.friendly || reason.message : 'No se pudo conectar con SAP.',
      });
    });

    const names = await invoiceDepartmentNames(results.flatMap((r) => r.mine.map((m) => m.department)));
    const invoices = results
      .flatMap(({ scope, mine }) =>
        mine.map(({ row, department }) => ({
          companyId: scope.companyId,
          company: scope.company,
          docEntry: row.DocEntry,
          docNum: row.DocNum ?? null,
          cardCode: row.CardCode ?? '',
          cardName: row.CardName ?? '',
          invoiceNumber: row.NumAtCard ?? '',
          total: Number(row.DocTotal ?? 0),
          currency: row.DocCurrency ?? '',
          createdAt: row.CreationDate ?? null,
          createdBy: row.U_SEND_UserName ?? null,
          department: names.get(departmentKey(department)) ?? '',
          departmentSource: department.source,
        }))
      )
      .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')) || b.docEntry - a.docEntry);

    const unassigned = results
      .filter((r) => r.unassigned.length > 0)
      .map((r) => ({ companyId: r.scope.companyId, company: r.scope.company, drafts: r.unassigned }));

    return NextResponse.json(
      { enabled: true, invoices, unassigned, failedCompanies },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (error) {
    console.error('Error listing supplier invoice authorizations:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
