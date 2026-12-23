import { NextResponse } from 'next/server';
import { GithubError, githubActivity, githubStack } from '../../../../../../lib/it-dashboard/githubActivity';
import { loadInHouseAppById } from '../../../../../../lib/it-dashboard/inHouseAppsDb';
import { NO_STORE, itDashboardUser, positiveId } from '../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/it-dashboard/in-house-apps/[id]/github?branch= — latest changes, pull requests and runs
 * GET /api/it-dashboard/in-house-apps/[id]/github?view=stack — languages and dependencies
 * The repository and the branches are always the registered ones.
 */
export async function GET(req: Request, ctx: Ctx) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const id = positiveId((await ctx.params).id);
    const app = id == null ? null : await loadInHouseAppById(id);
    if (!app) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
    if (!app.repository) return NextResponse.json({ error: 'El aplicativo no tiene repositorio.' }, { status: 400 });
    const params = new URL(req.url).searchParams;
    if (params.get('view') === 'stack') {
      return NextResponse.json({ stack: await githubStack(app.repository) }, { headers: NO_STORE });
    }
    const branch = params.get('branch') || app.branches[0] || '';
    if (branch && !app.branches.includes(branch)) return NextResponse.json({ error: 'Rama no válida.' }, { status: 400 });
    return NextResponse.json({ activity: await githubActivity(app.repository, branch) }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof GithubError) return NextResponse.json({ error: err.message }, { status: 502 });
    console.error('Error GET /api/it-dashboard/in-house-apps/[id]/github:', err);
    return NextResponse.json({ error: 'No se pudo consultar GitHub.' }, { status: 500 });
  }
}
