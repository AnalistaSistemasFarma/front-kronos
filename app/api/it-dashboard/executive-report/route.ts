import { NextResponse } from 'next/server';
import { loadItAssetList } from '../../../../lib/it-dashboard/db';
import { buildExecutiveReport } from '../../../../lib/it-dashboard/executiveReport';
import { findAllowedCompany, loadInternet } from '../../../../lib/it-dashboard/internetDb';
import { loadServiceProviders } from '../../../../lib/it-dashboard/serviceProviderDb';
import { loadSoftware } from '../../../../lib/it-dashboard/softwareDb';
import { loadTelephony } from '../../../../lib/it-dashboard/telephonyDb';
import { NO_STORE, itDashboardUser, positiveId } from '../_guard';

export const dynamic = 'force-dynamic';

/** GET ?company=N → executive summary of the company: Hardware, Software and Proveedores. */
export async function GET(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const companyId = positiveId(new URL(req.url).searchParams.get('company'));
    const name = companyId == null ? null : await findAllowedCompany(companyId);
    if (companyId == null || name == null) return NextResponse.json({ error: 'Elija una empresa.' }, { status: 400 });

    const [assets, software, internet, telephony, services] = await Promise.all([
      loadItAssetList({ companyId, typeId: null, includeRetired: false }),
      loadSoftware(companyId),
      loadInternet(companyId),
      loadTelephony(companyId),
      loadServiceProviders(companyId),
    ]);
    const report = buildExecutiveReport({
      company: { id: companyId, name },
      assets,
      software,
      internet,
      telephony,
      services,
    });
    return NextResponse.json({ report }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET /api/it-dashboard/executive-report:', err);
    return NextResponse.json({ error: 'No se pudo generar el informe.' }, { status: 500 });
  }
}
