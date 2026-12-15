import { NextResponse } from 'next/server';
import { findAllowedCompany } from '../../../../lib/it-dashboard/internetDb';
import { PURCHASE_PERIODS, periodRange, summarizePurchases, type PurchasePeriod } from '../../../../lib/it-dashboard/purchases';
import { loadPurchases } from '../../../../lib/it-dashboard/purchasesDb';
import { NO_STORE, itDashboardUser, positiveId } from '../_guard';

export const dynamic = 'force-dynamic';

/**
 * GET ?period=year|month|week|day|range&date=yyyy-mm-dd[&to=yyyy-mm-dd][&company=N]
 * → hardware and software bought in that period (by Fecha de compra), with totals.
 */
export async function GET(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const p = new URL(req.url).searchParams;
    const period = p.get('period') as PurchasePeriod | null;
    if (!period || !PURCHASE_PERIODS.some((x) => x.value === period)) {
      return NextResponse.json({ error: 'Elija el período.' }, { status: 400 });
    }
    const range = periodRange(period, p.get('date') ?? '', p.get('to') ?? undefined);
    if (!range) return NextResponse.json({ error: 'Fechas no válidas.' }, { status: 400 });
    const rawCompany = p.get('company');
    let companyId: number | null = null;
    if (rawCompany) {
      companyId = positiveId(rawCompany);
      if (companyId == null || (await findAllowedCompany(companyId)) == null) {
        return NextResponse.json({ error: 'Empresa no válida.' }, { status: 400 });
      }
    }
    const rows = await loadPurchases(range.from, range.to, companyId);
    return NextResponse.json({ range, rows, summary: summarizePurchases(rows) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET /api/it-dashboard/purchases:', err);
    return NextResponse.json({ error: 'No se pudieron cargar las compras.' }, { status: 500 });
  }
}
