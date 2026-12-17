import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import sql from 'mssql';
import sqlConfig from '../../../../../dbconfig.js';
import { authOptions } from '../../../auth/[...nextauth]/route';
import { prisma } from '../../../../../lib/prisma';
import { isReady, salesServiceCodingAccess } from '../../../../../lib/sales/access';
import { salesCompanyConfig } from '../../../../../lib/sales/companyConfig';
import { sapGetAll, sapLogin, sapLogout, SapError } from '../../../../../lib/sap/serviceLayer';
import { clientSites, twoDigitCode, validateDiscountRule } from '../../../../../lib/sales/serviceCoding';

/**
 * "Ventas · Configuración Meditrack": service codes configuration of a company with service_coding_enabled.
 *  GET                      -> { companies } where the user has the permission and the company uses service codes
 *  GET  ?companyId          -> { clients (from SAP: Additional ID and coded sites), rules (discount table) }
 *  POST { companyId, action: 'create', rule }   -> new rule in status "pending"
 *  POST { companyId, action: 'approve', id }    -> pending -> active (by a user other than the creator)
 *  POST { companyId, action: 'deactivate', id } -> active/pending -> inactive (history is kept)
 * Requires the subprocess /process/sales/service-coding in the company. Every change is written to
 * sales_service_discount_log. Client and site codes are maintained in SAP (Additional ID / Address name 2).
 */

async function companiesFor(email: string) {
  const access = await salesServiceCodingAccess(email);
  const out: { idCompany: number; companyName: string; ready: boolean }[] = [];
  for (const a of access) {
    const conf = await salesCompanyConfig(a.idCompany).catch(() => null);
    if (conf?.serviceCodingEnabled) out.push({ idCompany: a.idCompany, companyName: a.companyName, ready: isReady(a) });
  }
  return { access, companies: out };
}

async function canManageServiceCoding(email: string, companyId: number) {
  const { access, companies } = await companiesFor(email);
  if (!companies.some((c) => c.idCompany === companyId)) return null;
  return access.find((a) => a.idCompany === companyId) ?? null;
}

const fmt = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

async function readRules(companyId: number) {
  const pool = await sql.connect(sqlConfig);
  const r = await pool.request().input('c', sql.Int, companyId).query(`
    SELECT d.id, d.client_code, d.category, d.discount_percent, CONVERT(char(10), d.valid_from, 23) AS valid_from,
           CONVERT(char(10), d.valid_to, 23) AS valid_to, d.status, d.approved_by, d.notes,
           d.created_at, cu.name AS created_by_name, d.activated_at, au.name AS activated_by_name,
           d.deactivated_at, du.name AS deactivated_by_name, d.created_by
    FROM dbo.sales_service_discount d
    LEFT JOIN dbo.[user] cu ON cu.id = d.created_by
    LEFT JOIN dbo.[user] au ON au.id = d.activated_by
    LEFT JOIN dbo.[user] du ON du.id = d.deactivated_by
    WHERE d.id_company = @c
    ORDER BY CASE d.status WHEN N'pending' THEN 0 WHEN N'active' THEN 1 ELSE 2 END, d.client_code, d.category, d.valid_from DESC;`);
  return r.recordset.map((x: Record<string, unknown>) => ({
    id: Number(x.id),
    clientCode: String(x.client_code),
    category: x.category == null ? null : String(x.category),
    percent: Number(x.discount_percent),
    validFrom: String(x.valid_from),
    validTo: x.valid_to == null ? null : String(x.valid_to),
    status: String(x.status),
    approvedBy: String(x.approved_by ?? ''),
    notes: x.notes == null ? null : String(x.notes),
    createdBy: x.created_by == null ? null : String(x.created_by),
    createdByName: x.created_by_name == null ? null : String(x.created_by_name),
    createdAt: fmt(x.created_at),
    activatedByName: x.activated_by_name == null ? null : String(x.activated_by_name),
    activatedAt: fmt(x.activated_at),
    deactivatedByName: x.deactivated_by_name == null ? null : String(x.deactivated_by_name),
    deactivatedAt: fmt(x.deactivated_at),
  }));
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const companyId = Number(new URL(request.url).searchParams.get('companyId'));
    if (!companyId) {
      const { companies } = await companiesFor(email);
      return NextResponse.json({ companies });
    }
    const a = await canManageServiceCoding(email, companyId);
    if (!a) return NextResponse.json({ error: 'No tiene el permiso Ventas · Configuración Meditrack en esta empresa.' }, { status: 403 });
    const rules = await readRules(companyId);
    let clients: Record<string, unknown>[] = [];
    let sapError: string | null = null;
    if (a.endpoint && isReady(a)) {
      const sap = await sapLogin(a.endpoint);
      try {
        const bps = await sapGetAll<Record<string, unknown>>(
          sap,
          "BusinessPartners?$select=CardCode,CardName,AdditionalID,BPAddresses&$filter=CardType eq 'cCustomer' and AdditionalID ne null&$orderby=CardCode",
          { cap: 2000 }
        );
        clients = bps
          .map((bp) => ({ cardCode: String(bp.CardCode), cardName: String(bp.CardName ?? ''), rawAdditionalId: String(bp.AdditionalID ?? ''), ...clientSites(bp) }))
          .filter((c) => c.rawAdditionalId.trim() !== '')
          .sort((x, y) => String(x.clientCode ?? 'zz').localeCompare(String(y.clientCode ?? 'zz')));
      } catch (e) {
        sapError = e instanceof SapError ? e.friendly : 'No se pudieron leer los clientes de SAP.';
      } finally {
        await sapLogout(sap);
      }
    } else sapError = 'La empresa no tiene conexión a SAP configurada.';
    const count = new Map<string, number>();
    for (const c of clients) if (c.clientCode) count.set(String(c.clientCode), (count.get(String(c.clientCode)) ?? 0) + 1);
    const duplicateClientCodes = [...count.entries()].filter(([, n]) => n > 1).map(([k]) => k);
    return NextResponse.json({ companyId, companyName: a.companyName, clients, duplicateClientCodes, rules, sapError });
  } catch (error) {
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('Error reading the service codes configuration:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await request.json().catch(() => ({}));
    const companyId = Number(body.companyId);
    const action = String(body.action ?? '');
    if (!companyId || !['create', 'approve', 'deactivate'].includes(action)) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 });
    const a = await canManageServiceCoding(email, companyId);
    if (!a) return NextResponse.json({ error: 'No tiene el permiso Ventas · Configuración Meditrack en esta empresa.' }, { status: 403 });
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) return NextResponse.json({ error: 'Usuario no encontrado.' }, { status: 401 });
    const pool = await sql.connect(sqlConfig);

    if (action === 'create') {
      const r = (body.rule ?? {}) as Record<string, unknown>;
      const rule = {
        clientCode: twoDigitCode(r.clientCode) ?? String(r.clientCode ?? '').trim(),
        category: r.category == null || String(r.category).trim() === '' ? null : String(r.category).trim(),
        percent: Number(r.percent),
        validFrom: String(r.validFrom ?? '').trim(),
        validTo: r.validTo == null || String(r.validTo).trim() === '' ? null : String(r.validTo).trim(),
        approvedBy: String(r.approvedBy ?? '').trim().slice(0, 150),
      };
      const notes = String(r.notes ?? '').trim().slice(0, 300) || null;
      const errors = validateDiscountRule(rule);
      if (errors.length) return NextResponse.json({ error: errors[0].error, errors }, { status: 422 });
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        const ins = await new sql.Request(tx)
          .input('c', sql.Int, companyId).input('k', sql.NVarChar(2), rule.clientCode).input('g', sql.NVarChar(2), rule.category)
          .input('p', sql.Decimal(5, 2), rule.percent).input('f', sql.Date, rule.validFrom).input('t', sql.Date, rule.validTo)
          .input('a', sql.NVarChar(150), rule.approvedBy).input('n', sql.NVarChar(300), notes).input('u', sql.NVarChar(50), user.id)
          .query(`INSERT INTO dbo.sales_service_discount (id_company, client_code, category, discount_percent, valid_from, valid_to, status, approved_by, notes, created_by)
                  OUTPUT INSERTED.id VALUES (@c, @k, @g, @p, @f, @t, N'pending', @a, @n, @u);`);
        const id = Number(ins.recordset[0].id);
        await new sql.Request(tx).input('d', sql.Int, id).input('c', sql.Int, companyId).input('u', sql.NVarChar(50), user.id).input('e', sql.NVarChar(150), email)
          .input('j', sql.NVarChar(sql.MAX), JSON.stringify({ ...rule, notes }))
          .query(`INSERT INTO dbo.sales_service_discount_log (id_discount, id_company, action, detail, id_user, user_email) VALUES (@d, @c, N'create', @j, @u, @e);`);
        await tx.commit();
        return NextResponse.json({ ok: true, id, status: 'pending' }, { status: 201 });
      } catch (e) {
        await tx.rollback().catch(() => undefined);
        throw e;
      }
    }

    const id = Number(body.id);
    if (!id) return NextResponse.json({ error: 'Falta el descuento' }, { status: 400 });
    const cur = await pool.request().input('i', sql.Int, id).input('c', sql.Int, companyId)
      .query(`SELECT id, status, created_by FROM dbo.sales_service_discount WHERE id = @i AND id_company = @c;`);
    const row = cur.recordset[0];
    if (!row) return NextResponse.json({ error: 'El descuento no existe en esta empresa.' }, { status: 404 });
    if (action === 'approve') {
      if (row.status !== 'pending') return NextResponse.json({ error: 'Solo se aprueba un descuento pendiente.' }, { status: 409 });
      // Two people: who registers the discount cannot activate it.
      if (String(row.created_by) === String(user.id)) return NextResponse.json({ error: 'Otra persona con el permiso debe aprobar el descuento que usted registró.' }, { status: 409 });
    } else if (row.status === 'inactive') return NextResponse.json({ error: 'El descuento ya está inactivo.' }, { status: 409 });

    const next = action === 'approve' ? 'active' : 'inactive';
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const upd = await new sql.Request(tx).input('i', sql.Int, id).input('s', sql.NVarChar(10), next).input('o', sql.NVarChar(10), String(row.status)).input('u', sql.NVarChar(50), user.id)
        .query(action === 'approve'
          ? `UPDATE dbo.sales_service_discount SET status = @s, activated_by = @u, activated_at = SYSUTCDATETIME() WHERE id = @i AND status = @o;`
          : `UPDATE dbo.sales_service_discount SET status = @s, deactivated_by = @u, deactivated_at = SYSUTCDATETIME() WHERE id = @i AND status = @o;`);
      if (upd.rowsAffected[0] !== 1) {
        await tx.rollback();
        return NextResponse.json({ error: 'El descuento cambió mientras tanto; recargue la página.' }, { status: 409 });
      }
      await new sql.Request(tx).input('d', sql.Int, id).input('c', sql.Int, companyId).input('a', sql.NVarChar(20), action).input('u', sql.NVarChar(50), user.id).input('e', sql.NVarChar(150), email)
        .input('j', sql.NVarChar(sql.MAX), JSON.stringify({ from: row.status, to: next }))
        .query(`INSERT INTO dbo.sales_service_discount_log (id_discount, id_company, action, detail, id_user, user_email) VALUES (@d, @c, @a, @j, @u, @e);`);
      await tx.commit();
    } catch (e) {
      await tx.rollback().catch(() => undefined);
      throw e;
    }
    return NextResponse.json({ ok: true, id, status: next });
  } catch (error) {
    console.error('Error saving the service codes configuration:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
