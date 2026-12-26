import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import sql from 'mssql';
import sqlConfig from '../../../../dbconfig.js';
import { authOptions } from '../../auth/[...nextauth]/route';
import { prisma } from '../../../../lib/prisma';
import { salesEndpointForUser } from '../../../../lib/sales/access';
import { applyOfferOptions, buildOfferDraftPayload, buildQuotationPayload, sanitizeOfferLine, validateOffer, type OfferHeader } from '../../../../lib/sales/offer';
import { salesCompanyConfig } from '../../../../lib/sales/companyConfig';
import { enforceServiceCoding } from '../../../../lib/sales/serviceCodingServer';
import { todayBogota } from '../../../../lib/purchases/drafts';
import { isProcessBlockedError, processBlockedBody } from '../../../../lib/requests-general/processBlock';
import { assertProcessNotBlocked } from '../../../../lib/requests-general/processBlockQuery';
import { createDraftOfferRequest, startOfferFlow } from '../../../../lib/sales/offerFlow';
import { sapLogin, sapLogout, sapPost, sapUploadFiles, SapError } from '../../../../lib/sap/serviceLayer';
import { mimeFor, uniqueSapFilename, validateAttachments } from '../../../../lib/purchases/attachments';
import { SALES_ATTACHMENT_RULES } from '../../../../lib/sales/attachments';
import { randomUUID } from 'crypto';
import { brandName } from '../../../../lib/brand/config';

/**
 * Crea una oferta de venta desde «Mis solicitudes» y la manda por su flujo:
 *  1) POST Quotations (ER) y POST Drafts oOrders (B) en SAP, como SAPSEND;
 *  2) crea la solicitud del workflow con el proceso «Oferta de venta» de la empresa;
 *  3) enlaza solicitud <-> borrador (sales_authorization) y arranca las Tareas SAP
 *     (evaluar reglas -> autorizaciones -> pedido).
 * Body: { companyId, header: OfferHeader, lines: OfferLine[], modo?: 'enviar' | 'borrador' | 'directo' }
 * (compatibilidad: enviar=false equivale a 'borrador'). 'borrador': queda en SAP en B con su solicitud abierta
 * y se envía después. 'directo': solo si la empresa tiene flujo «Pedido directo» (crea el pedido sin
 * autorizaciones, como Kelab/Meditrack en SAPSEND).
 * Requiere «Ventas · Gestionar ofertas» en la empresa.
 * Annexes (2026-12-01): send multipart/form-data with the JSON above in the «payload» field plus the files. They are
 * uploaded to SAP Attachments2 BEFORE the offer is created, so the quotation, the draft and the order (even a direct
 * one created in this same request) carry the same AttachmentEntry. Names are cleaned (accents, ñ, special characters).
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    let body: Record<string, unknown> = {};
    let files: File[] = [];
    if ((request.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const form = await request.formData().catch(() => null);
      if (!form) return NextResponse.json({ error: 'No se pudo leer el formulario' }, { status: 400 });
      try {
        body = JSON.parse(String(form.get('payload') ?? '{}'));
      } catch {
        return NextResponse.json({ error: 'Datos de la oferta inválidos' }, { status: 400 });
      }
      files = [...form.values()].filter((v): v is File => typeof v === 'object' && v !== null && 'arrayBuffer' in v);
    } else {
      body = await request.json().catch(() => ({}));
    }
    if (files.length) {
      const check = validateAttachments(files.map((f) => ({ name: f.name, size: f.size })), SALES_ATTACHMENT_RULES);
      if (check.error || check.rejected.length) {
        return NextResponse.json({ error: check.error ?? 'Hay anexos que no cumplen las reglas.', rejected: check.rejected }, { status: 422 });
      }
    }
    const companyId = Number(body.companyId);
    if (!companyId) return NextResponse.json({ error: 'Falta companyId' }, { status: 400 });
    const header = (body.header ?? {}) as OfferHeader;
    const modo: 'enviar' | 'borrador' | 'directo' = body.modo === 'borrador' || body.modo === 'directo' ? body.modo : body.enviar === false ? 'borrador' : 'enviar';
    const conf = await salesCompanyConfig(companyId);
    const opts = { descripcionEditable: Boolean(conf?.descripcionEditable), exigeOc: conf?.exigeOc ?? true, allowLineDiscount: Boolean(conf?.allowLineDiscount) };
    const sanitized = (Array.isArray(body.lines) ? body.lines : []).map((l: Record<string, unknown>) => sanitizeOfferLine(l));
    let lines = applyOfferOptions(sanitized, opts);
    const today = todayBogota();
    if (modo === 'directo' && !conf?.processDirecta) return NextResponse.json({ error: 'Esta empresa no tiene habilitado el pedido directo.' }, { status: 422 });
    const errors = validateOffer(header, lines, today, opts);
    if (errors.length) return NextResponse.json({ error: 'Datos inválidos', errors }, { status: 422 });

    const access = await salesEndpointForUser(email, companyId, 'write');
    if (!access?.endpoint) return NextResponse.json({ error: 'No tiene permiso para crear ofertas en esta empresa (Ventas · Gestionar ofertas).' }, { status: 403 });

    // Antes de escribir en SAP: la empresa debe tener el flujo configurado (si se va a enviar).
    // The temporary block is also checked here: a refusal must not leave documents in SAP. Drafts are allowed.
    if (modo === 'directo') await assertProcessNotBlocked(await sql.connect(sqlConfig), Number(conf?.processDirecta));
    if (modo === 'enviar') {
      const pool0 = await sql.connect(sqlConfig);
      const cfg = await pool0.request().input('c', sql.Int, companyId).query(
        `SELECT TOP 1 id_process_category_oferta AS p FROM dbo.sales_company_config WHERE id_company = @c AND activo = 1;`
      );
      if (!Number(cfg.recordset[0]?.p ?? 0)) return NextResponse.json({ error: 'La empresa no tiene configurado el flujo de oferta de venta.' }, { status: 422 });
      await assertProcessNotBlocked(pool0, Number(cfg.recordset[0].p));
    }

    const user = await prisma.user.findUnique({ where: { email }, select: { id: true, name: true } });
    if (!user) return NextResponse.json({ error: 'Usuario no encontrado.' }, { status: 401 });

    const trace = `${new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'medium' }).format(new Date())} | Oferta creada por ${user.name ?? email} en ${brandName()}`;
    const sap = await sapLogin(access.endpoint);
    let quotation: { DocEntry: number; DocNum?: number; DocumentLines?: { LineNum: number }[] };
    let draft: { DocEntry: number; DocTotal?: number; CardCode?: string; CardName?: string; DocumentLines?: { ItemDescription?: string; ItemCode?: string }[] };
    try {
      let attachment: { AttachmentEntry: number } | Record<string, never> = {};
      if (files.length) {
        const uniqueId = randomUUID().slice(0, 8);
        const parts = await Promise.all(files.map(async (f) => ({ filename: uniqueSapFilename(f.name, uniqueId), contentType: mimeFor(f.name), data: Buffer.from(await f.arrayBuffer()) })));
        const created = await sapUploadFiles<{ AbsoluteEntry: number }>(sap, 'Attachments2', parts, 'POST');
        const entry = Number(created?.AbsoluteEntry);
        if (!entry) return NextResponse.json({ error: 'SAP no devolvió el registro de anexos; la oferta no se creó.' }, { status: 502 });
        attachment = { AttachmentEntry: entry };
      }
      // Service codes (companies with service_coding_enabled): client and site codes from SAP, 10-digit code at
      // the start of each description and the automatic discount. Other companies: no change.
      const coded = await enforceServiceCoding({
        sap, companyId, conf, cardCode: header.CardCode, shipToCode: header.ShipToCode, lines, typedDescriptions: sanitized.map((l: { ItemDescription?: string }) => l.ItemDescription), today,
      });
      if (coded.errors.length) return NextResponse.json({ error: coded.errors[0].error, errors: coded.errors }, { status: 422 });
      lines = coded.lines;
      quotation = await sapPost(sap, 'Quotations', { ...buildQuotationPayload(header, lines, today, trace), ...attachment });
      draft = await sapPost(sap, 'Drafts', { ...buildOfferDraftPayload(header, lines, quotation, today, trace), ...attachment });
    } finally {
      await sapLogout(sap);
    }

    // Interruptor del formulario: «Enviar a autorización» (por defecto) o dejarla en borrador, como SAPSEND.
    if (modo === 'borrador') {
      const pool = await sql.connect(sqlConfig);
      // La solicitud se crea abierta (aparece en Mis solicitudes y en los reportes); el flujo no arranca hasta enviarla.
      const idDraftRequest = await createDraftOfferRequest(companyId, user.id, { ...draft, Comments: header.Comments, NumAtCard: header.NumAtCard });
      await pool.request().input('c', sql.Int, companyId).input('d', sql.Int, draft.DocEntry).input('q', sql.Int, quotation.DocEntry).input('u', sql.NVarChar(50), user.id).input('r', sql.Int, idDraftRequest).query(
        `INSERT INTO dbo.sales_offer_draft (id_company, doc_entry, quotation_doc_entry, id_user, status, id_request_general) VALUES (@c, @d, @q, @u, N'borrador', @r);`
      );
      return NextResponse.json({ ok: true, saved: true, idRequest: idDraftRequest, docEntry: draft.DocEntry, quotationDocEntry: quotation.DocEntry }, { status: 201 });
    }
    const started = await startOfferFlow({
      companyId, userId: user.id, draft: { ...draft, Comments: header.Comments, NumAtCard: header.NumAtCard }, quotationDocEntry: quotation.DocEntry, linesCount: lines.length,
      processId: modo === 'directo' ? conf?.processDirecta : null,
      blockChecked: true,
    });
    if (!started.ok) {
      return NextResponse.json({ error: `Se creó la oferta #${draft.DocEntry} en SAP, pero no se pudo enviar al flujo: ${started.error}`, docEntry: draft.DocEntry }, { status: started.status });
    }
    const idRequest = started.idRequest;
    return NextResponse.json({ ok: true, idRequest, docEntry: draft.DocEntry, quotationDocEntry: quotation.DocEntry }, { status: 201 });
  } catch (error) {
    if (isProcessBlockedError(error)) return NextResponse.json(processBlockedBody(error), { status: error.status });
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('Error creando la oferta de venta:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
