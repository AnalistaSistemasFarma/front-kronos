import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { sql, withMssqlPool } from '../../../../lib/mssqlPool';
import {
  bindPharmacovigilanceCompanies,
  getPharmacovigilanceCompanyIds,
  getPharmacovigilanceManageCompanyIds,
  onlyPharmacovigilanceSql,
  pharmacovigilanceCompanySql,
} from '../../../../lib/pharmacovigilance/access';
import {
  CLASSIFICATIONS,
  DEFAULT_CASE_STATUS,
  caseStatusOf,
  countByMonth,
  countByStatus,
  isCaseStatusKey,
  isClassificationKey,
  type ClassificationKey,
} from '../../../../lib/pharmacovigilance/cases';
import { loadCases } from '../../../../lib/pharmacovigilance/casesDb';
import { VIGILANCE_PROGRAMS, programFromParam } from '../../../../lib/pharmacovigilance/constants';
import { buildDashboardExtras, isPriorityCase } from '../../../../lib/pharmacovigilance/dashboard';
import { storedLocalToUtcIso } from '../../../../lib/pharmacovigilance/dossier';
import { summarize, type FormValue } from '../../../../lib/pharmacovigilance/fields';

export const dynamic = 'force-dynamic';

const MAX_ROWS = 2000;
const MAX_PAGE_SIZE = 200;

type BaseRow = {
  id: number;
  consecutive: string | null;
  id_company: number;
  company: string;
  process: string;
  created_at: Date;
  status_req: number;
  status: string;
  owners: string | null;
};

type ValueRow = { id_request_general: number; field_label: string; display_order: number | null; value: string | null };

export type PharmacovigilanceInboxRow = {
  id: number;
  consecutive: string | null;
  companyId: number;
  company: string;
  process: string;
  createdAt: string;
  statusId: number;
  status: string;
  caseStatus: string;
  caseStatusLabel: string;
  classification: ClassificationKey;
  open: boolean;
  owners: string | null;
  daysOpen: number;
  lastUpdate: string | null;
  drug: string | null;
  batch: string | null;
  seriousness: string | null;
  serious: boolean;
  eventDate: string | null;
  country: string | null;
};

function daysBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
}

/**
 * Pharmacovigilance inbox and dashboard.
 * GET ?company=&status=open|closed|all&caseStatus=<key>&classification=<key>&serious=yes|no
 *     &priority=1&from=YYYY-MM-DD&to=YYYY-MM-DD&search=&page=&pageSize=
 * `priority=1` keeps only priority cases (serious per Pharmacovigilance, or unclassified and
 * marked serious by the reporter).
 * Only the companies where the user has the module subprocess. Open serious cases first.
 * `dashboard` is computed over the companies and dates filters only, so the charts and the
 * status tiles do not change when a status is selected.
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ? String(session.user.email) : null;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

  const url = new URL(req.url);
  // ?program=technovigilance serves the technovigilance inbox; default is pharmacovigilance.
  const program = programFromParam(url.searchParams.get('program'));
  const allowed = await getPharmacovigilanceCompanyIds(email, program);
  if (allowed.length === 0) {
    return NextResponse.json(
      { error: `No tiene permiso para ver las solicitudes de ${VIGILANCE_PROGRAMS[program].label.toLowerCase()}.` },
      { status: 403 }
    );
  }

  const manageCompanies = await getPharmacovigilanceManageCompanyIds(email, program);
  const companyParam = Number(url.searchParams.get('company'));
  if (url.searchParams.get('company') && !allowed.includes(companyParam)) {
    return NextResponse.json({ error: 'No tiene permiso para esa empresa.' }, { status: 403 });
  }
  const companies = url.searchParams.get('company') ? [companyParam] : allowed;
  const status = (url.searchParams.get('status') ?? 'open').trim().toLowerCase();
  const caseStatusParam = url.searchParams.get('caseStatus');
  const caseStatus = isCaseStatusKey(caseStatusParam) ? caseStatusParam : null;
  const classificationParam = url.searchParams.get('classification');
  const classification = isClassificationKey(classificationParam) ? classificationParam : null;
  const serious = (url.searchParams.get('serious') ?? '').trim().toLowerCase();
  const priorityOnly = url.searchParams.get('priority') === '1';
  const from = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('from') ?? '') ? url.searchParams.get('from') : null;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('to') ?? '') ? url.searchParams.get('to') : null;
  const search = (url.searchParams.get('search') ?? '').trim().toLowerCase().slice(0, 100);
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') ?? '50', 10) || 50));

  try {
    const { base, values, companyNames, cases, casesAvailable } = await withMssqlPool(async (pool) => {
      const namesRequest = pool.request();
      bindPharmacovigilanceCompanies(namesRequest, allowed);
      const companyNames = (
        await namesRequest.query<{ id_company: number; company: string }>(
          `SELECT id_company, company FROM company WHERE 1=1${pharmacovigilanceCompanySql('id_company', allowed)} ORDER BY company`
        )
      ).recordset.map((c) => ({ id: c.id_company, name: c.company.trim() }));

      const request = pool.request();
      bindPharmacovigilanceCompanies(request, companies);
      request.input('maxRows', sql.Int, MAX_ROWS);
      let where = ' WHERE 1=1' + pharmacovigilanceCompanySql('rg.id_company', companies) + onlyPharmacovigilanceSql('pc.id_category_request', program);
      if (from) {
        where += ' AND rg.created_at >= @dateFrom';
        request.input('dateFrom', sql.Date, from);
      }
      if (to) {
        where += ' AND rg.created_at < DATEADD(day, 1, @dateTo)';
        request.input('dateTo', sql.Date, to);
      }
      const baseResult = await request.query<BaseRow>(`
        SELECT TOP (@maxRows)
          rg.id, rg.consecutive, rg.id_company, c.company, pc.process, rg.created_at,
          rg.status_req, sc.status, owners.names AS owners
        FROM requests_general rg
        INNER JOIN company c ON c.id_company = rg.id_company
        INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
        INNER JOIN process_category pc ON pc.id = pcrg.id_process_category
        INNER JOIN status_case sc ON sc.id_status_case = rg.status_req
        OUTER APPLY (
          SELECT STUFF((
            SELECT ', ' + up.name
            FROM user_process_category_request_general upcrg
            INNER JOIN [user] up ON up.id = upcrg.id_user
            WHERE upcrg.id_process_category = pc.id
            FOR XML PATH(''), TYPE
          ).value('.', 'NVARCHAR(MAX)'), 1, 2, '') AS names
        ) owners
        ${where}
        ORDER BY rg.id DESC
      `);
      const ids = baseResult.recordset.map((r) => r.id);
      if (ids.length === 0) {
        return { base: [] as BaseRow[], values: [] as ValueRow[], companyNames, cases: new Map(), casesAvailable: true };
      }
      const [valuesResult, caseRows] = await Promise.all([
        pool
          .request()
          .input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
          .query<ValueRow>(`
            SELECT v.id_request_general, f.field_label, f.display_order, COALESCE(o.option_label, v.value_text) AS value
            FROM request_form_value v
            INNER JOIN process_form_field f ON f.id = v.id_form_field
            LEFT JOIN process_form_field_option o ON o.id = v.id_option
            WHERE v.id_request_general IN (SELECT CAST([value] AS INT) FROM OPENJSON(@ids))
          `),
        loadCases(pool, ids),
      ]);
      return { base: baseResult.recordset, values: valuesResult.recordset, companyNames, cases: caseRows.cases, casesAvailable: caseRows.available };
    });

    const valuesByRequest = new Map<number, FormValue[]>();
    for (const v of values) {
      const list = valuesByRequest.get(v.id_request_general) ?? [];
      list.push({ label: v.field_label, value: v.value, displayOrder: v.display_order });
      valuesByRequest.set(v.id_request_general, list);
    }

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const all: PharmacovigilanceInboxRow[] = base.map((r) => {
      const s = summarize(valuesByRequest.get(r.id) ?? []);
      const c = cases.get(r.id);
      const st = caseStatusOf(c?.statusKey ?? DEFAULT_CASE_STATUS);
      const createdAt = storedLocalToUtcIso(r.created_at) ?? now.toISOString();
      const created = new Date(createdAt);
      const closedAt = st.closed && c?.updatedAt ? new Date(c.updatedAt) : null;
      return {
        id: r.id,
        consecutive: r.consecutive,
        companyId: r.id_company,
        company: r.company.trim(),
        process: r.process,
        createdAt,
        statusId: r.status_req,
        status: r.status,
        caseStatus: st.key,
        caseStatusLabel: st.label,
        classification: c?.classification ?? 'unclassified',
        open: !st.closed,
        owners: r.owners,
        daysOpen: daysBetween(created, closedAt ?? now),
        lastUpdate: c?.updatedAt ?? null,
        ...s,
      };
    });

    // Dashboard: whole set for the company/date filters (status filters ignored).
    const closed = all.filter((r) => !r.open);
    const companyCounts = new Map<string, number>();
    for (const r of all) companyCounts.set(r.company, (companyCounts.get(r.company) ?? 0) + 1);
    const dashboard = {
      byStatus: countByStatus(all.map((r) => r.caseStatus)),
      byClassification: Object.fromEntries(CLASSIFICATIONS.map((c) => [c.key, all.filter((r) => r.classification === c.key).length])),
      byMonth: countByMonth(all.map((r) => new Date(r.createdAt)), now, 12),
      byCompany: [...companyCounts.entries()].map(([company, count]) => ({ company, count })).sort((a, b) => b.count - a.count),
      reportedSerious: all.filter((r) => r.serious).length,
      avgDaysToClose: closed.length ? Math.round((closed.reduce((acc, r) => acc + r.daysOpen, 0) / closed.length) * 10) / 10 : null,
      oldestOpenDays: all.filter((r) => r.open).reduce((acc, r) => Math.max(acc, r.daysOpen), 0),
      ...buildDashboardExtras(all, now),
    };
    const counts = {
      open: all.filter((r) => r.open).length,
      seriousOpen: all.filter((r) => r.open && isPriorityCase(r)).length,
      thisMonth: all.filter((r) => new Date(r.createdAt) >= monthStart).length,
      closed: closed.length,
      total: all.length,
    };

    const filtered = all
      .filter((r) => (status === 'open' ? r.open : status === 'closed' ? !r.open : true))
      .filter((r) => !caseStatus || r.caseStatus === caseStatus)
      .filter((r) => !classification || r.classification === classification)
      .filter((r) => (serious === 'yes' ? r.serious : serious === 'no' ? !r.serious : true))
      .filter((r) => !priorityOnly || isPriorityCase(r))
      .filter((r) => {
        if (!search) return true;
        const haystack = [String(r.id), r.consecutive, r.drug, r.batch, r.country, r.company, r.caseStatusLabel]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return haystack.includes(search);
      })
      .sort((a, b) => {
        const priority = (r: PharmacovigilanceInboxRow) => Number(r.open && isPriorityCase(r));
        return priority(b) - priority(a) || b.id - a.id;
      });

    return NextResponse.json(
      {
        rows: filtered.slice((page - 1) * pageSize, page * pageSize),
        total: filtered.length,
        page,
        pageSize,
        counts,
        dashboard,
        casesAvailable,
        companies: companyNames,
        manageCompanies,
        program,
        truncated: base.length >= MAX_ROWS,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('Error listing pharmacovigilance requests:', err);
    return NextResponse.json({ error: 'No se pudieron consultar las solicitudes de farmacovigilancia.' }, { status: 500 });
  }
}
