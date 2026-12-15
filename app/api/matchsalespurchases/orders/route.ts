import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { SapError } from '@/lib/sap/serviceLayer';
import {
  MatchConfigError,
  searchMatchOrders,
} from '../../../(hub)/process/sales/matchpurchasesalessorders/lib/sap';
import { isExternalCompanyId } from '../../../(hub)/process/sales/matchpurchasesalessorders/types';

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const sp = new URL(request.url).searchParams;
    const supplierId = Number(sp.get('supplier'));
    const clientIds = [...new Set(sp.getAll('client').map(Number).filter((n) => Number.isInteger(n) && n > 0))];

    if (!Number.isInteger(supplierId) || (supplierId <= 0 && !isExternalCompanyId(supplierId))) {
      return NextResponse.json({ error: 'Selecciona la Empresa Cliente' }, { status: 400 });
    }
    if (clientIds.length === 0) {
      return NextResponse.json({ error: 'Selecciona al menos una Empresa Proveedor' }, { status: 400 });
    }

    const skip = Math.max(0, Math.trunc(Number(sp.get('skip')) || 0));
    const result = await searchMatchOrders({
      supplierId,
      clientIds,
      purchaseOrderId: sp.get('purchase_order_id') ?? undefined,
      salesOrderId: sp.get('sales_order_id') ?? undefined,
      purchaseStatus: sp.get('purchase_status') ?? undefined,
      salesStatus: sp.get('sales_status') ?? undefined,
      hasSalesOrder: sp.get('has_sales_order') ?? undefined,
      dateFrom: sp.get('date_from') ?? undefined,
      dateTo: sp.get('date_to') ?? undefined,
      skip,
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof MatchConfigError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof SapError) {
      return NextResponse.json({ error: error.message }, { status: error.status >= 400 ? 502 : 500 });
    }
    console.error('Error consultando el cruce OV/OC:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
