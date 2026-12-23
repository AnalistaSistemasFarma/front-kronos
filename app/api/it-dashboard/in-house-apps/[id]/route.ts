import { NextResponse } from 'next/server';
import { dbErrorDetail } from '../../../../../lib/it-dashboard/dbError';
import { isAllowedRepository, mainLanguages } from '../../../../../lib/it-dashboard/githubActivity';
import { validateInHouseApp } from '../../../../../lib/it-dashboard/inHouseApps';
import { deleteInHouseApp, loadInHouseAppById, updateInHouseApp } from '../../../../../lib/it-dashboard/inHouseAppsDb';
import { findAllowedCompany } from '../../../../../lib/it-dashboard/internetDb';
import { NO_STORE, itDashboardUser, positiveId } from '../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** PUT /api/it-dashboard/in-house-apps/[id] — edits an application; its servers are replaced. */
export async function PUT(req: Request, ctx: Ctx) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const id = positiveId((await ctx.params).id);
    if (id == null) return NextResponse.json({ error: 'Registro inválido.' }, { status: 400 });
    const v = validateInHouseApp(await req.json().catch(() => null));
    if (!v.ok) return NextResponse.json({ error: 'Revise los datos del aplicativo.', fields: v.errors }, { status: 400 });
    if (!(await loadInHouseAppById(id))) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
    if (v.value.companyId != null && (await findAllowedCompany(v.value.companyId)) == null) {
      return NextResponse.json({ error: 'Empresa no válida.' }, { status: 400 });
    }
    if (v.value.repository) {
      if (!isAllowedRepository(v.value.repository)) {
        return NextResponse.json({ error: 'Esa cuenta de GitHub no está autorizada en el tablero.' }, { status: 400 });
      }
      if (!v.value.languages.length) v.value.languages = await mainLanguages(v.value.repository);
    }
    return NextResponse.json({ item: await updateInHouseApp(id, v.value, user) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error PUT /api/it-dashboard/in-house-apps/[id]:', err);
    return NextResponse.json({ error: 'No se pudieron guardar los cambios.', detail: dbErrorDetail(err) }, { status: 500 });
  }
}

/** DELETE /api/it-dashboard/in-house-apps/[id] */
export async function DELETE(_req: Request, ctx: Ctx) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const id = positiveId((await ctx.params).id);
    if (id == null) return NextResponse.json({ error: 'Registro inválido.' }, { status: 400 });
    if (!(await deleteInHouseApp(id))) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
    console.info(`[it-dashboard] own application ${id} deleted by ${user}`);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error DELETE /api/it-dashboard/in-house-apps/[id]:', err);
    return NextResponse.json({ error: 'No se pudo eliminar el aplicativo.' }, { status: 500 });
  }
}
