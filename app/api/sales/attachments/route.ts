import { randomUUID } from 'crypto';
import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { salesEndpointForUser } from '../../../../lib/sales/access';
import { attachmentFiles, canAttachToOffer, SALES_ATTACHMENT_RULES } from '../../../../lib/sales/attachments';
import { mimeFor, uniqueSapFilename, validateAttachments } from '../../../../lib/purchases/attachments';
import { sapGet, sapLogin, sapLogout, sapPatch, sapUploadFiles, SapError } from '../../../../lib/sap/serviceLayer';

/**
 * Annexes of a sales offer in SAP Attachments2 (the customer PO, quotes, supporting files).
 * GET  ?companyId&docEntry -> { attachmentEntry, files } (sales read access in the company).
 * POST multipart: companyId, docEntry, files (any field name). Sales write access; offer draft open and without
 *      order. No record yet: POST Attachments2 + PATCH Drafts { AttachmentEntry } with If-Match; with a record:
 *      PATCH Attachments2(n) adds the files. Names are cleaned (accents, ñ, special characters) and made unique.
 * The sales order created from the offer inherits the AttachmentEntry (lib/sales/publish.ts).
 */
function errorResponse(error: unknown, context: string) {
  if (error instanceof SapError) {
    const msg = error.isPreconditionFailed ? 'La oferta cambió mientras se adjuntaba. Recargue e intente de nuevo.' : error.friendly;
    return NextResponse.json({ error: msg }, { status: error.isPreconditionFailed ? 409 : error.status });
  }
  console.error(context, error);
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const sp = new URL(request.url).searchParams;
    const companyId = Number(sp.get('companyId'));
    const docEntry = Number(sp.get('docEntry'));
    if (!companyId || !Number.isInteger(docEntry) || docEntry <= 0) return NextResponse.json({ error: 'Falta companyId o docEntry' }, { status: 400 });
    const access = await salesEndpointForUser(session.user.email, companyId);
    if (!access?.endpoint) return NextResponse.json({ error: 'Sin acceso a ventas en esta empresa' }, { status: 403 });
    const sap = await sapLogin(access.endpoint);
    try {
      const draft = await sapGet<{ AttachmentEntry?: number | null; DocObjectCode?: string }>(sap, `Drafts(${docEntry})?$select=AttachmentEntry,DocObjectCode`);
      if (draft.DocObjectCode !== 'oOrders') return NextResponse.json({ error: 'El documento no es una oferta de venta' }, { status: 404 });
      if (!draft.AttachmentEntry) return NextResponse.json({ attachmentEntry: null, files: [] });
      const att = await sapGet<{ Attachments2_Lines?: Record<string, unknown>[] }>(sap, `Attachments2(${draft.AttachmentEntry})`);
      return NextResponse.json({ attachmentEntry: draft.AttachmentEntry, files: attachmentFiles(att) }, { headers: { 'Cache-Control': 'no-store' } });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    return errorResponse(error, 'Error listing sales offer attachments:');
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const form = await request.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: 'El cuerpo debe ser multipart/form-data' }, { status: 400 });
    const companyId = Number(form.get('companyId'));
    const docEntry = Number(form.get('docEntry'));
    if (!companyId || !Number.isInteger(docEntry) || docEntry <= 0) return NextResponse.json({ error: 'Falta companyId o docEntry' }, { status: 400 });

    const files = [...form.values()].filter((v): v is File => typeof v === 'object' && v !== null && 'arrayBuffer' in v);
    const check = validateAttachments(files.map((f) => ({ name: f.name, size: f.size })), SALES_ATTACHMENT_RULES);
    if (check.error) return NextResponse.json({ error: check.error }, { status: 400 });
    if (check.rejected.length > 0) {
      return NextResponse.json(
        { error: 'Hay archivos que no cumplen las reglas de anexos.', rejected: check.rejected },
        { status: check.rejected.some((r) => r.reason === 'size') ? 413 : 422 }
      );
    }
    const access = await salesEndpointForUser(session.user.email, companyId, 'write');
    if (!access?.endpoint) return NextResponse.json({ error: 'Sin permiso para crear ofertas en esta empresa' }, { status: 403 });

    const uniqueId = randomUUID().slice(0, 8);
    const parts = await Promise.all(
      files.map(async (f) => ({ filename: uniqueSapFilename(f.name, uniqueId), contentType: mimeFor(f.name), data: Buffer.from(await f.arrayBuffer()) }))
    );
    const sap = await sapLogin(access.endpoint);
    try {
      const draft = await sapGet<Record<string, unknown>>(sap, `Drafts(${docEntry})?$select=DocEntry,DocObjectCode,DocumentStatus,U_SEND_State,AttachmentEntry`);
      const allowed = canAttachToOffer(draft);
      if (!allowed.ok) return NextResponse.json({ error: allowed.error }, { status: 409 });
      const existing = Number(draft.AttachmentEntry) || 0;
      if (existing > 0) {
        await sapUploadFiles(sap, `Attachments2(${existing})`, parts, 'PATCH');
        return NextResponse.json({ ok: true, attachmentEntry: existing, uploaded: parts.map((p) => p.filename) }, { status: 201 });
      }
      const created = await sapUploadFiles<{ AbsoluteEntry: number }>(sap, 'Attachments2', parts, 'POST');
      const entry = Number(created?.AbsoluteEntry);
      if (!entry) return NextResponse.json({ error: 'SAP no devolvió el registro de anexos' }, { status: 502 });
      await sapPatch(sap, `Drafts(${docEntry})`, { AttachmentEntry: entry }, false, { ifMatch: draft['odata.etag'] as string | undefined });
      return NextResponse.json({ ok: true, attachmentEntry: entry, uploaded: parts.map((p) => p.filename) }, { status: 201 });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    return errorResponse(error, 'Error attaching files to a sales offer:');
  }
}
