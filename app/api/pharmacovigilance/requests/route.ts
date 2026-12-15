import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { sql, withMssqlPool } from '../../../../lib/mssqlPool';
import {
  bindPharmacovigilanceCompanies,
  getPharmacovigilanceCompanyIds,
  onlyPharmacovigilanceSql,
  pharmacovigilanceCompanySql,
} from '../../../../lib/pharmacovigilance/access';
import { summarize, type FormValue } from '../../../../lib/pharmacovigilance/fields';

export const dynamic = 'force-dynamic';

const MAX_ROWS = 2000;
const MAX_PAGE_SIZE = 200;
const OPEN_STATUSES = [1, 4, 5, 6, 7];

type BaseRow = {
  id: number;
  consecutive: string | null;
  id_company: number;
  company: string;
  process: string;
  created_at: Date;
  date_resolution: Date | null;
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
  open: boolean;
  owners: string | null;
  daysOpen: number;
  drug: string | null;
  batch: string | null;
  seriousness: string | null;
  serious: boolean;
  eventDate: string | null;
  country: string | null;
};

function statusFilter(status: string): number[] | null {
  if (status === 'open') return OPEN_STATUSES;
  if (status === 'done') return [2];
  if (status === 'cancelled') return [3];
  return null;
}

function daysBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
}

/**
 * Pharmacovigilance inbox. GET ?company=&status=open|done|cancelled|all&serious=yes|no
 *   &from=YYYY-MM-DD&to=YYYY-MM-DD&search=&page=&pageSize=
 * Only the companies where the user has the module subprocess. Serious events first.
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ? String(session.user.email) : null;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

  const allowed = await getPharmacovigilanceCompanyIds(email);
  if (allowed.length === 0) {
    return NextResponse.json({ error: 'No tiene permiso para ver las solicitudes de farmacovigilancia.' }, { status: 403 });
  }

  const url = new URL(req.url);
  const companyParam = Number(url.searchParams.get('company'));
  if (url.searchParams.get('company') && !allowed.includes(companyParam)) {
    return NextResponse.json({ error: 'No tiene permiso para esa empresa.' }, { status: 403 });
  }
  const companies = url.searchParams.get('company') ? [companyParam] : allowed;
  const statuses = statusFilter((url.searchParams.get('status') ?? 'open').trim().toLowerCase());
  const serious = (url.searchParams.get('serious') ?? '').trim().toLowerCase();
  const from = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('from') ?? '') ? url.searchParams.get('from') : null;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('to') ?? '') ? url.searchParams.get('to') : null;
  const search = (url.searchParams.get('search') ?? '').trim().toLowerCase().slice(0, 100);
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') ?? '50', 10) || 50));

  try {
    const { base, values, companyNames } = await withMssqlPool(async (pool) => {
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
      let where = ' WHERE 1=1' + pharmacovigilanceCompanySql('rg.id_company', companies) + onlyPharmacovigilanceSql('pc.id_category_request');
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
          rg.id, rg.consecutive, rg.id_company, c.company, pc.process, rg.created_at, rg.date_resolution,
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
      if (ids.length === 0) return { base: [] as BaseRow[], values: [] as ValueRow[], companyNames };
      const valuesResult = await pool
        .request()
        .input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
        .query<ValueRow>(`
          SELECT v.id_request_general, f.field_label, f.display_order, COALESCE(o.option_label, v.value_text) AS value
          FROM request_form_value v
          INNER JOIN process_form_field f ON f.id = v.id_form_field
          LEFT JOIN process_form_field_option o ON o.id = v.id_option
          WHERE v.id_request_general IN (SELECT CAST([value] AS INT) FROM OPENJSON(@ids))
        `);
      return { base: baseResult.recordset, values: valuesResult.recordset, companyNames };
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
      const open = OPEN_STATUSES.includes(r.status_req);
      const created = new Date(r.created_at);
      return {
        id: r.id,
        consecutive: r.consecutive,
        companyId: r.id_company,
        company: r.company.trim(),
        process: r.process,
        createdAt: created.toISOString(),
        statusId: r.status_req,
        status: r.status,
        open,
        owners: r.owners,
        daysOpen: daysBetween(created, open || !r.date_resolution ? now : new Date(r.date_resolution)),
        ...s,
      };
    });

    // Cards: same set without the status filter, so they do not change when the status changes.
    const counts = {
      open: all.filter((r) => r.open).length,
      seriousOpen: all.filter((r) => r.open && r.serious).length,
      thisMonth: all.filter((r) => new Date(r.createdAt) >= monthStart).length,
      total: all.length,
    };

    const filtered = all
      .filter((r) => !statuses || statuses.includes(r.statusId))
      .filter((r) => (serious === 'yes' ? r.serious : serious === 'no' ? !r.serious : true))
      .filter((r) => {
        if (!search) return true;
        const haystack = [String(r.id), r.consecutive, r.drug, r.batch, r.country, r.company].filter(Boolean).join(' ').toLowerCase();
        return haystack.includes(search);
      })
      .sort((a, b) => Number(b.open && b.serious) - Number(a.open && a.serious) || b.id - a.id);

    return NextResponse.json(
      {
        rows: filtered.slice((page - 1) * pageSize, page * pageSize),
        total: filtered.length,
        page,
        pageSize,
        counts,
        companies: companyNames,
        truncated: base.length >= MAX_ROWS,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('Error listing pharmacovigilance requests:', err);
    return NextResponse.json({ error: 'No se pudieron consultar las solicitudes de farmacovigilancia.' }, { status: 500 });
  }
}
