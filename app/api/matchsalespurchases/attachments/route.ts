import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { SapError } from '@/lib/sap/serviceLayer';
import {
  listPurchaseOrderAttachments,
  MatchConfigError,
} from '../../../(hub)/process/sales/matchpurchasesalessorders/lib/sap';

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const supplierId = Number(searchParams.get('supplier'));
    const docEntry = Number(searchParams.get('docEntry'));
    if (!supplierId || !Number.isInteger(docEntry) || docEntry <= 0) {
      return NextResponse.json({ error: 'Falta supplier o docEntry' }, { status: 400 });
    }

    return NextResponse.json(await listPurchaseOrderAttachments(supplierId, docEntry));
  } catch (error) {
    if (error instanceof MatchConfigError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('Error listando anexos de la OC:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
