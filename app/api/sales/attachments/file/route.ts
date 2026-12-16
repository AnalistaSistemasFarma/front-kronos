import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../../auth/[...nextauth]/route';
import { companySap } from '../../../../../lib/purchases/authorization';
import { mimeFor } from '../../../../../lib/purchases/attachments';
import { salesEndpointForUser } from '../../../../../lib/sales/access';
import { attachmentFiles } from '../../../../../lib/sales/attachments';
import { canReadLinkedSale, saleLinkOfRequest } from '../../../../../lib/sales/requestAccess';
import { sapGet, sapGetBinary, sapLogin, sapLogout, SapError, type SapSession } from '../../../../../lib/sap/serviceLayer';
import { NO_SALE_ACCESS_MESSAGE } from '../../../../../lib/sales/directOrder';

/**
 * View or download one annex of a sales offer from SAP Attachments2.
 * GET ?requestId&line[&download=1]       -> from the request detail (requester, authorizers or sales readers).
 * GET ?companyId&docEntry&line[&download=1] -> from the offer form (sales read access in the company).
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const sp = new URL(request.url).searchParams;
    const line = Number(sp.get('line'));
    if (!Number.isInteger(line) || line < 0) return NextResponse.json({ error: 'Falta line' }, { status: 400 });

    let sap: SapSession;
    let docEntry: number;
    const requestId = Number(sp.get('requestId'));
    if (requestId) {
      const link = await saleLinkOfRequest(requestId);
      if (!link) return NextResponse.json({ error: 'La solicitud no es una oferta de venta' }, { status: 404 });
      if (!(await canReadLinkedSale(email, requestId, link.idCompany))) return NextResponse.json({ error: NO_SALE_ACCESS_MESSAGE }, { status: 403 });
      sap = await companySap(link.idCompany);
      docEntry = link.docEntry;
    } else {
      const companyId = Number(sp.get('companyId'));
      docEntry = Number(sp.get('docEntry'));
      if (!companyId || !Number.isInteger(docEntry) || docEntry <= 0) return NextResponse.json({ error: 'Falta requestId o companyId y docEntry' }, { status: 400 });
      const access = await salesEndpointForUser(email, companyId);
      if (!access?.endpoint) return NextResponse.json({ error: 'Sin acceso a ventas en esta empresa' }, { status: 403 });
      sap = await sapLogin(access.endpoint);
    }
    try {
      const draft = await sapGet<{ AttachmentEntry?: number | null; DocObjectCode?: string }>(sap, `Drafts(${docEntry})?$select=AttachmentEntry,DocObjectCode`);
      if (draft.DocObjectCode !== 'oOrders' || !draft.AttachmentEntry) return NextResponse.json({ error: 'La oferta no tiene anexos' }, { status: 404 });
      const att = await sapGet<{ Attachments2_Lines?: Record<string, unknown>[] }>(sap, `Attachments2(${draft.AttachmentEntry})`);
      const f = attachmentFiles(att).find((x) => x.line === line);
      if (!f) return NextResponse.json({ error: 'Anexo no encontrado' }, { status: 404 });
      const file = await sapGetBinary(sap, `Attachments2(${draft.AttachmentEntry})/$value?filename='${encodeURIComponent(f.name.replace(/'/g, "''"))}'`);
      const disposition = sp.get('download') === '1' ? 'attachment' : 'inline';
      return new NextResponse(new Uint8Array(file.data), {
        headers: {
          'Content-Type': mimeFor(f.name) !== 'application/octet-stream' ? mimeFor(f.name) : file.contentType,
          'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
          'Cache-Control': 'private, no-store',
        },
      });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('Error downloading a sales offer attachment:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
