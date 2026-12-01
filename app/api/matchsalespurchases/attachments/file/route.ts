import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../../auth/[...nextauth]/route';
import { SapError } from '@/lib/sap/serviceLayer';
import { mimeFor } from '@/lib/purchases/attachments';
import {
  getPurchaseOrderAttachmentFile,
  MatchConfigError,
} from '../../../../(hub)/process/sales/matchpurchasesalessorders/lib/sap';

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const sp = new URL(request.url).searchParams;
    const supplierId = Number(sp.get('supplier'));
    const docEntry = Number(sp.get('docEntry'));
    const line = Number(sp.get('line'));
    if (!supplierId || !Number.isInteger(docEntry) || docEntry <= 0 || !Number.isInteger(line) || line < 0) {
      return NextResponse.json({ error: 'Faltan supplier, docEntry o line' }, { status: 400 });
    }

    const file = await getPurchaseOrderAttachmentFile(supplierId, docEntry, line);
    if (!file) return NextResponse.json({ error: 'Anexo no encontrado' }, { status: 404 });

    const disposition = sp.get('download') === '1' ? 'attachment' : 'inline';
    return new NextResponse(new Uint8Array(file.data), {
      headers: {
        'Content-Type': mimeFor(file.name) !== 'application/octet-stream' ? mimeFor(file.name) : file.contentType,
        'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    if (error instanceof MatchConfigError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('Error descargando anexo de la OC:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
