import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { SapError } from '@/lib/sap/serviceLayer';
import {
  getMatchOrderDetail,
  MatchConfigError,
} from '../../../(hub)/process/sales/matchpurchasesalessorders/lib/sap';
import { isExternalCompanyId } from '../../../(hub)/process/sales/matchpurchasesalessorders/types';

const isPositiveInt = (n: number) => Number.isInteger(n) && n > 0;

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const sp = new URL(request.url).searchParams;
    const supplierId = Number(sp.get('supplier'));
    const clientId = Number(sp.get('client'));
    const purchaseOrder = Number(sp.get('purchase_order'));
    const salesOrders = [...new Set(sp.getAll('sales_order').map(Number).filter(isPositiveInt))].slice(0, 20);

    const external = isExternalCompanyId(supplierId);
    if (!isPositiveInt(supplierId) && !external) {
      return NextResponse.json({ error: 'Falta la empresa cliente' }, { status: 400 });
    }
    if (!external && !isPositiveInt(purchaseOrder)) {
      return NextResponse.json({ error: 'Falta el número de la orden de compra' }, { status: 400 });
    }
    if (external && (!isPositiveInt(clientId) || salesOrders.length === 0)) {
      return NextResponse.json({ error: 'Faltan la empresa proveedor o la orden de venta' }, { status: 400 });
    }

    const result = await getMatchOrderDetail({
      supplierId,
      clientId: isPositiveInt(clientId) ? clientId : null,
      purchaseOrder: external ? null : purchaseOrder,
      salesOrders,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof MatchConfigError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof SapError) {
      return NextResponse.json({ error: error.message }, { status: error.status >= 400 ? 502 : 500 });
    }
    console.error('Error consultando el detalle del cruce OV/OC:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
