import { NextResponse } from 'next/server';
import { findAllowedCompany, loadAllowedCompanies } from '../../../../lib/it-dashboard/internetDb';
import { validateServiceProvider } from '../../../../lib/it-dashboard/serviceProvider';
import { createServiceProvider, loadServiceProviders } from '../../../../lib/it-dashboard/serviceProviderDb';
import { NO_STORE, itDashboardUser, positiveId } from '../_guard';

export const dynamic = 'force-dynamic';

/** GET /api/it-dashboard/service-providers?company= — service providers and the company list. */
export async function GET(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const companyId = positiveId(new URL(req.url).searchParams.get('company'));
    const [items, companies] = await Promise.all([loadServiceProviders(companyId), loadAllowedCompanies()]);
    return NextResponse.json({ items, companies }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET /api/it-dashboard/service-providers:', err);
    return NextResponse.json({ error: 'No se pudieron cargar los proveedores.' }, { status: 500 });
  }
}

/** POST { companyId, ...fields } — adds a service provider to a company. */
export async function POST(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const companyId = positiveId(String(body?.companyId ?? ''));
    if (companyId == null || (await findAllowedCompany(companyId)) == null) {
      return NextResponse.json({ error: 'Empresa no válida.' }, { status: 400 });
    }
    const v = validateServiceProvider(body);
    if (!v.ok) return NextResponse.json({ error: 'Revise los datos del proveedor.', fields: v.errors }, { status: 400 });
    const item = await createServiceProvider(companyId, v.value, user);
    return NextResponse.json({ item }, { status: 201, headers: NO_STORE });
  } catch (err) {
    console.error('Error POST /api/it-dashboard/service-providers:', err);
    return NextResponse.json({ error: 'No se pudo agregar el proveedor.' }, { status: 500 });
  }
}
