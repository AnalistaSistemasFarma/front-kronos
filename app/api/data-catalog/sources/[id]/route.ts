import { NextRequest, NextResponse } from 'next/server';
import { getSourceDetail, saveAccess, saveFields, saveRules, updateSettings } from '../../../../../lib/data-catalog/admin';
import { catalogAdminDeps, catalogErrorResponse, NO_STORE, parseSourceId, sessionAdmin } from '../../../../../lib/data-catalog/server';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** GET -> { config, columns, access, errors, warnings, hasCodeSource } */
export async function GET(_request: NextRequest, { params }: Ctx) {
  try {
    const admin = await sessionAdmin();
    if (!admin) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseSourceId((await params).id);
    if (!id) return NextResponse.json({ error: 'Origen inválido' }, { status: 400, headers: NO_STORE });
    return NextResponse.json(await getSourceDetail(catalogAdminDeps, admin, id), { headers: NO_STORE });
  } catch (error) {
    return catalogErrorResponse(error, 'GET source');
  }
}

/**
 * PATCH { section: "settings" | "fields" | "rules" | "access", data }
 * Each section is validated against the real columns of the view, saved in one transaction,
 * logged and takes effect at once.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const admin = await sessionAdmin();
    if (!admin) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseSourceId((await params).id);
    if (!id) return NextResponse.json({ error: 'Origen inválido' }, { status: 400, headers: NO_STORE });
    const body = (await request.json().catch(() => null)) as { section?: string; data?: unknown } | null;
    const section = body?.section;
    if (section === 'settings') await updateSettings(catalogAdminDeps, admin, id, body?.data);
    else if (section === 'fields') await saveFields(catalogAdminDeps, admin, id, body?.data);
    else if (section === 'rules') await saveRules(catalogAdminDeps, admin, id, body?.data);
    else if (section === 'access') await saveAccess(catalogAdminDeps, admin, id, body?.data);
    else return NextResponse.json({ error: 'Sección inválida' }, { status: 400, headers: NO_STORE });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    return catalogErrorResponse(error, 'PATCH source');
  }
}
