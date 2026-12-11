import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import sql from 'mssql';
import sqlConfig from '../../../../dbconfig.js';
import { authOptions } from '../../auth/[...nextauth]/route';
import { getSalesOrdersAccess, isReady } from '../../../../lib/sales/access';
import { existingSendFields, pickExisting } from '../../../../lib/sales/sendFields';
import { canCloseOrder, closeTrace, ORDER_SEND_FIELDS, orderLogistics, ORDERS_PAGE, ordersPath, toOrderLine, toOrderRow, type OrderFilters } from '../../../../lib/sales/orders';
import { OBJ, quotationOf, targetsPath, toDoc, uniqueDocs, type RelDoc } from '../../../../lib/sales/relations';
import { prisma } from '../../../../lib/prisma';
import { sapGet, sapGetAll, sapLogin, sapLogout, sapPatch, sapPostText, SapError, type SapSession } from '../../../../lib/sap/serviceLayer';

/**
 * Pedidos de venta en firme de SAP (panel «Pedidos de venta»), como «Órdenes de Venta» de SAPSEND.
 *  GET ?companyId&q&desde&hasta&estado&origen&page   -> { rows, hasMore }
 *  GET ?companyId&...&export=1                       -> { rows } (hasta 2000, para Excel)
 *  GET ?companyId&docEntry=N                         -> { order, lines, relations }
 *  GET ?companies=1 -> { companies } (companies of the board, without credentials)
 *  POST { companyId, docEntry, comment } -> closes the order (see POST below; writes to SAP)
 * Access: «Ordenes de Venta» (/process/sells/salesorders) or any sales offers permission in the company (read);
 * closing an order needs «Ventas · Gestionar ofertas».
 */
async function requestsByDraft(companyId: number, drafts: number[]): Promise<Map<number, number>> {
  const ids = [...new Set(drafts.filter((n) => Number.isInteger(n) && n > 0))];
  const map = new Map<number, number>();
  if (!ids.length) return map;
  const pool = await sql.connect(sqlConfig);
  const r = await pool.request().input('c', sql.Int, companyId).query(
    `SELECT doc_entry, id_request_general FROM dbo.sales_authorization WHERE id_company = @c AND doc_entry IN (${ids.join(',')});`
  );
  for (const x of r.recordset) map.set(Number(x.doc_entry), Number(x.id_request_general));
  return map;
}

async function detail(sap: SapSession, companyId: number, docEntry: number, canClose: boolean) {
  const o = await sapGet<Record<string, unknown> & { DocumentLines?: Record<string, unknown>[] }>(sap, `Orders(${docEntry})`);
  const row = toOrderRow(o);
  const relations: RelDoc[] = [];
  const warnings: string[] = [];
  if (row.draftDocEntry) {
    const d = await sapGet<Record<string, unknown> & { DocumentLines?: Record<string, unknown>[] }>(sap, `Drafts(${row.draftDocEntry})`).catch(() => null);
    if (d) {
      const q = quotationOf(d);
      if (q) {
        const qd = await sapGet<Record<string, unknown>>(sap, `Quotations(${q})?$select=DocEntry,DocNum,DocDate,DocTotal,DocumentStatus,Cancelled,U_SEND_State`).catch(() => null);
        if (qd) relations.push(toDoc('quotation', qd));
      }
      relations.push(toDoc('draft', d));
    }
  } else {
    const q = quotationOf(o);
    if (q) {
      const qd = await sapGet<Record<string, unknown>>(sap, `Quotations(${q})?$select=DocEntry,DocNum,DocDate,DocTotal,DocumentStatus,Cancelled,U_SEND_State`).catch(() => null);
      if (qd) relations.push(toDoc('quotation', qd));
    }
  }
  relations.push(toDoc('order', o));
  try {
    const dp = targetsPath('DeliveryNotes', OBJ.order, [docEntry]);
    const dels = dp ? uniqueDocs('delivery', 'DeliveryNotes', (await sapGet<{ value?: Record<string, unknown>[] }>(sap, dp)).value ?? []) : [];
    relations.push(...dels);
    const a = targetsPath('Invoices', OBJ.order, [docEntry]);
    const b = targetsPath('Invoices', OBJ.delivery, dels.map((x) => x.docEntry));
    const inv = [
      ...(a ? (await sapGet<{ value?: Record<string, unknown>[] }>(sap, a)).value ?? [] : []),
      ...(b ? (await sapGet<{ value?: Record<string, unknown>[] }>(sap, b)).value ?? [] : []),
    ];
    relations.push(...uniqueDocs('invoice', 'Invoices', inv));
  } catch (e) {
    warnings.push(`No se pudieron leer entregas y facturas: ${e instanceof SapError ? e.friendly : (e as Error).message}`);
  }
  const req = row.draftDocEntry ? (await requestsByDraft(companyId, [row.draftDocEntry])).get(row.draftDocEntry) ?? null : null;
  return {
    order: {
      ...row, address: String(o.Address2 ?? ''), requestId: req, logistics: orderLogistics(o), closeReason: String(o.U_SEND_Transability ?? ''),
      canClose: canClose && canCloseOrder(o),
    },
    lines: (o.DocumentLines ?? []).map(toOrderLine),
    relations,
    warnings,
  };
}

/**
 * Close a sales order (SAPSEND ModalAlertCancelOrder): the reason goes to U_SEND_Transability as «Name: comment»
 * (If-Match on the order), then POST Orders(n)/Close. Only open, non-cancelled orders.
 * POST { companyId, docEntry, comment }. Requires «Ventas · Gestionar ofertas» in the company.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await request.json().catch(() => ({}));
    const companyId = Number(body.companyId);
    const docEntry = Number(body.docEntry);
    const comment = String(body.comment ?? '').trim();
    if (!companyId || !Number.isInteger(docEntry) || docEntry <= 0) return NextResponse.json({ error: 'Falta companyId o docEntry' }, { status: 400 });
    if (!comment) return NextResponse.json({ error: 'Escriba el motivo por el que se cierra la orden.' }, { status: 422 });
    const a = (await getSalesOrdersAccess(email)).find((x) => x.idCompany === companyId && isReady(x));
    if (!a?.endpoint || !a.canWrite) return NextResponse.json({ error: 'No tiene permiso para cerrar órdenes de venta en esta empresa (Ventas · Gestionar ofertas).' }, { status: 403 });
    const user = await prisma.user.findUnique({ where: { email }, select: { name: true } });
    const sap = await sapLogin(a.endpoint);
    try {
      const o = await sapGet<Record<string, unknown>>(sap, `Orders(${docEntry})?$select=DocEntry,DocNum,DocumentStatus,Cancelled`);
      if (!canCloseOrder(o)) return NextResponse.json({ error: 'La orden ya está cerrada o cancelada.' }, { status: 409 });
      await sapPatch(sap, `Orders(${docEntry})`, { U_SEND_Transability: closeTrace(String(user?.name || email), comment) }, false, {
        ifMatch: o['odata.etag'] as string | undefined,
      });
      await sapPostText(sap, `Orders(${docEntry})/Close`, {});
      console.info('[sales] order closed from SynerLink', { companyId, docEntry, docNum: o.DocNum, by: email });
      return NextResponse.json({ ok: true, docNum: o.DocNum });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) {
      const msg = error.isPreconditionFailed ? 'La orden cambió mientras se cerraba. Recargue e intente de nuevo.' : error.friendly;
      return NextResponse.json({ error: msg }, { status: error.isPreconditionFailed ? 409 : error.status });
    }
    console.error('Error closing a sales order:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const sp = new URL(request.url).searchParams;
    const access = await getSalesOrdersAccess(session.user.email);
    if (sp.get('companies') === '1') {
      return NextResponse.json({ companies: access.map((x) => ({ idCompany: x.idCompany, companyName: x.companyName, ready: isReady(x) })) });
    }
    const companyId = Number(sp.get('companyId'));
    if (!companyId) return NextResponse.json({ error: 'Falta companyId' }, { status: 400 });
    const a = access.find((x) => x.idCompany === companyId && isReady(x));
    if (!a?.endpoint) return NextResponse.json({ error: 'Sin acceso a las órdenes de venta de esta empresa.' }, { status: 403 });
    const sap = await sapLogin(a.endpoint);
    try {
      const docEntry = Number(sp.get('docEntry'));
      if (docEntry) return NextResponse.json(await detail(sap, companyId, docEntry, a.canWrite), { headers: { 'Cache-Control': 'no-store' } });
      const f: OrderFilters = {
        q: (sp.get('q') ?? '').slice(0, 60),
        desde: sp.get('desde') ?? undefined,
        hasta: sp.get('hasta') ?? undefined,
        estado: (sp.get('estado') as OrderFilters['estado']) ?? 'todos',
        origen: (sp.get('origen') as OrderFilters['origen']) ?? 'todos',
        page: Number(sp.get('page') ?? 0) || 0,
      };
      let raw: Record<string, unknown>[];
      // Only the SAPSEND fields this database has (a missing one makes the Service Layer reject the query).
      const fields = pickExisting(ORDER_SEND_FIELDS, await existingSendFields(sap, 'ORDR'));
      if (sp.get('export') === '1') {
        const path = ordersPath({ ...f, page: 0 }, fields).replace(/&\$top=\d+&\$skip=\d+$/, '');
        raw = await sapGetAll<Record<string, unknown>>(sap, path, { cap: 2000 });
      } else {
        const d = await sapGet<{ value?: Record<string, unknown>[] }>(sap, ordersPath(f, fields), { Prefer: `odata.maxpagesize=${ORDERS_PAGE}` });
        raw = d.value ?? [];
      }
      const rows = raw.map(toOrderRow);
      const reqs = await requestsByDraft(companyId, rows.map((r) => r.draftDocEntry ?? 0));
      const out = rows.map((r) => ({ ...r, requestId: r.draftDocEntry ? reqs.get(r.draftDocEntry) ?? null : null }));
      return NextResponse.json({ rows: out, hasMore: sp.get('export') !== '1' && rows.length >= ORDERS_PAGE }, { headers: { 'Cache-Control': 'no-store' } });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('Error consultando pedidos de venta:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
