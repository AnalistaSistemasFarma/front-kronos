import { NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../lib/chat/http';
import {
  departmentKey,
  getInvoiceAuthorizerScope,
  invoiceCreators,
  invoiceCompanySap,
  invoiceDepartmentNames,
  INVOICE_DRAFT_OBJECT,
  PENDING_STATE,
  type InvoiceCompanyScope,
  type InvoiceCreator,
} from '../../../../lib/invoices/authorization';
import { hasAssigneeEmail, selectFields } from '../../../../lib/invoices/assigneeFields';
import { invoiceAccessType, invoiceAssignee } from '../../../../lib/invoices/assignment';
import { resolveInvoiceDepartment, type InvoiceDepartment } from '../../../../lib/invoices/department';
import { sapGetAll, sapLogout, SapError } from '../../../../lib/sap/serviceLayer';

const FIELDS = [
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
  'U_SEND_UserId',
  'U_SEND_UserEmail',
  'U_SEND_State',
  'U_SEND_Transability',
];
const INVOICES = `DocObjectCode eq '${INVOICE_DRAFT_OBJECT}'`;
const PENDING_FILTER = `${INVOICES} and U_SEND_State eq '${PENDING_STATE}'`;
/** Authorized and not authorized invoices created in this window stay in the list, with their result. */
const HISTORY_DAYS = 90;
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
  U_SEND_UserId?: number | string | null;
  U_SEND_UserEmail?: string | null;
  U_SEND_State?: string | null;
  U_SEND_Transability?: string | null;
}

interface CompanyResult {
  scope: InvoiceCompanyScope;
  mine: { row: DraftRow; department: InvoiceDepartment | null; accessType: string; creator: InvoiceCreator | null }[];
  unassigned: { docEntry: number; sendDep: string | null }[];
}

async function readCompany(scope: InvoiceCompanyScope, userId: string): Promise<CompanyResult> {
  const sap = await invoiceCompanySap(scope.companyId);
  const since = new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const read = (select: string, filter: string) =>
    sapGetAll<DraftRow>(sap, `Drafts?$select=${select}&$filter=${filter}&$orderby=DocEntry desc`, {
      pageSize: 200,
      cap: MAX_DRAFTS_PER_COMPANY,
    });
  let rows: DraftRow[];
  try {
    // Two reads: a long history never leaves a pending invoice out.
    const select = selectFields(FIELDS, await hasAssigneeEmail(sap));
    const pending = await read(select, PENDING_FILTER);
    const decided = await read(select, `${INVOICES} and (U_SEND_State eq 'A' or U_SEND_State eq 'NAD') and CreationDate ge '${since}'`);
    rows = [...pending, ...decided];
  } finally {
    await sapLogout(sap);
  }
  const creators = await invoiceCreators(
    scope.companyId,
    rows.map((r) => r.DocEntry)
  );

  const mine: CompanyResult['mine'] = [];
  const unassigned: CompanyResult['unassigned'] = [];
  for (const row of rows) {
    const department = resolveInvoiceDepartment(row);
    const accessType = invoiceAccessType(scope, department, invoiceAssignee(row));
    if (!accessType) {
      if (!department && scope.byDepartment && row.U_SEND_State === PENDING_STATE) {
        unassigned.push({ docEntry: row.DocEntry, sendDep: row.U_SEND_Dep ? String(row.U_SEND_Dep).trim() : null });
      }
      continue;
    }
    const creator = creators.get(row.DocEntry) ?? null;
    if (creator?.id !== userId) mine.push({ row, department, accessType, creator });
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
        mine.map(({ row, department, accessType, creator }) => ({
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
          createdBy: creator?.name ?? creator?.email ?? null,
          assignedTo: row.U_SEND_UserName ?? null,
          authorizationType: accessType,
          state: row.U_SEND_State ?? '',
          approvalTrace: row.U_SEND_Transability ?? '',
          department: names.get(departmentKey(department)) ?? '',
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
