import { NextResponse } from 'next/server';
import { dbErrorDetail } from '../../../../lib/it-dashboard/dbError';
import { isAllowedRepository, mainLanguages } from '../../../../lib/it-dashboard/githubActivity';
import { validateInHouseApp } from '../../../../lib/it-dashboard/inHouseApps';
import { createInHouseApp, loadInHouseApps } from '../../../../lib/it-dashboard/inHouseAppsDb';
import { findAllowedCompany } from '../../../../lib/it-dashboard/internetDb';
import { NO_STORE, itDashboardUser, positiveId } from '../_guard';

export const dynamic = 'force-dynamic';

/** GET /api/it-dashboard/in-house-apps?company= — own applications of the company and of the whole group. */
export async function GET(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const companyId = positiveId(new URL(req.url).searchParams.get('company'));
    return NextResponse.json({ items: await loadInHouseApps(companyId) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET /api/it-dashboard/in-house-apps:', err);
    return NextResponse.json({ error: 'No se pudieron cargar los aplicativos.' }, { status: 500 });
  }
}

/** POST — registers an own application with its servers and ports. */
export async function POST(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const v = validateInHouseApp(await req.json().catch(() => null));
    if (!v.ok) return NextResponse.json({ error: 'Revise los datos del aplicativo.', fields: v.errors }, { status: 400 });
    if (v.value.companyId != null && (await findAllowedCompany(v.value.companyId)) == null) {
      return NextResponse.json({ error: 'Empresa no válida.' }, { status: 400 });
    }
    if (v.value.repository) {
      if (!isAllowedRepository(v.value.repository)) {
        return NextResponse.json({ error: 'Esa cuenta de GitHub no está autorizada en el tablero.' }, { status: 400 });
      }
      if (!v.value.languages.length) v.value.languages = await mainLanguages(v.value.repository);
    }
    return NextResponse.json({ item: await createInHouseApp(v.value, user) }, { status: 201, headers: NO_STORE });
  } catch (err) {
    console.error('Error POST /api/it-dashboard/in-house-apps:', err);
    return NextResponse.json({ error: 'No se pudo registrar el aplicativo.', detail: dbErrorDetail(err) }, { status: 500 });
  }
}
