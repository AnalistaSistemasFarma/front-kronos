import { NextResponse } from 'next/server';
import { dbErrorDetail } from '../../../../../lib/it-dashboard/dbError';
import { findAllowedCompany, loadAllowedCompanies } from '../../../../../lib/it-dashboard/internetDb';
import { validateVpnImport, validateVpnUser } from '../../../../../lib/it-dashboard/vpnUsers';
import { createVpnUser, deleteVpnUser, importVpnUsers, listVpnUsers, updateVpnUser } from '../../../../../lib/it-dashboard/vpnUsersDb';
import { NO_STORE, itDashboardUser, positiveId } from '../../_guard';

export const dynamic = 'force-dynamic';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const DUPLICATE = 'Ese usuario ya está registrado en la empresa.';

function failure(method: string, err: unknown, error: string) {
  console.error(`Error ${method} /api/it-dashboard/software/vpn-users:`, err);
  return NextResponse.json({ error, detail: dbErrorDetail(err) }, { status: 500 });
}

/** GET ?company=N — VPN users of one company or of all. */
export async function GET(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const companyId = positiveId(new URL(req.url).searchParams.get('company'));
    return NextResponse.json({ users: await listVpnUsers(companyId) }, { headers: NO_STORE });
  } catch (err) {
    return failure('GET', err, 'No se pudieron cargar los usuarios VPN.');
  }
}

/** POST { username, companyId, enabled } registers · POST { action: 'import', rows } adds or updates many. */
export async function POST(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (body?.action === 'import') {
      const rows = validateVpnImport(body.rows);
      if (!rows.ok) return bad(rows.error);
      const allowed = new Set((await loadAllowedCompanies()).map((c) => c.id));
      if (rows.value.some((r) => !allowed.has(r.companyId))) return bad('Hay una empresa no válida en el archivo.');
      return NextResponse.json(await importVpnUsers(rows.value, user), { headers: NO_STORE });
    }
    const v = validateVpnUser(body);
    if (!v.ok) return bad(v.error);
    if ((await findAllowedCompany(v.value.companyId)) == null) return bad('Empresa no encontrada.');
    if ((await createVpnUser(v.value, user)) === 'duplicate') return bad(DUPLICATE, 409);
    return NextResponse.json({ ok: true }, { status: 201, headers: NO_STORE });
  } catch (err) {
    return failure('POST', err, 'No se pudieron guardar los usuarios VPN.');
  }
}

/** PUT { id, username, companyId, enabled } — edits a user. */
export async function PUT(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const id = positiveId(String(body?.id ?? ''));
    if (id == null) return bad('Registro inválido.');
    const v = validateVpnUser(body);
    if (!v.ok) return bad(v.error);
    if ((await findAllowedCompany(v.value.companyId)) == null) return bad('Empresa no encontrada.');
    const r = await updateVpnUser(id, v.value, user);
    if (r === 'duplicate') return bad(DUPLICATE, 409);
    if (r === 'not-found') return bad('Usuario no encontrado.', 404);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return failure('PUT', err, 'No se pudo guardar el usuario VPN.');
  }
}

/** DELETE ?id=N — removes the record from the dashboard; the VPN itself is not touched. */
export async function DELETE(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const id = positiveId(new URL(req.url).searchParams.get('id'));
    if (id == null) return bad('Registro inválido.');
    if (!(await deleteVpnUser(id))) return bad('Usuario no encontrado.', 404);
    console.info(`[it-dashboard] VPN user ${id} deleted by ${user}`);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return failure('DELETE', err, 'No se pudo eliminar el usuario VPN.');
  }
}
