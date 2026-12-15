import { NextResponse } from 'next/server';
import {
  CHANGE_NOTE_LIMIT,
  cleanSearch,
  isChangeControlAssetType,
  isChangeTargetType,
  type ChangeTargetType,
} from '../../../../lib/it-dashboard/changeControl';
import {
  createChangeLink,
  deleteChangeLink,
  isChangeRequest,
  loadChangeLinks,
  loadChangeProcesses,
  searchChangeRequests,
} from '../../../../lib/it-dashboard/changeControlDb';
import { loadAssetTypeName } from '../../../../lib/it-dashboard/serverDb';
import { loadSoftwareById } from '../../../../lib/it-dashboard/softwareDb';
import { NO_STORE, itDashboardUser, positiveId } from '../_guard';

export const dynamic = 'force-dynamic';

/** Checks that the target exists: a software record, or a server / firewall asset. */
async function resolveTarget(
  typeRaw: unknown,
  idRaw: unknown
): Promise<{ type: ChangeTargetType; id: number } | NextResponse> {
  const id = positiveId(String(idRaw ?? ''));
  if (!isChangeTargetType(typeRaw) || id == null) {
    return NextResponse.json({ error: 'Registro inválido.' }, { status: 400 });
  }
  if (typeRaw === 'software') {
    if (!(await loadSoftwareById(id))) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
  } else {
    const asset = await loadAssetTypeName(id);
    if (!asset) return NextResponse.json({ error: 'Activo no encontrado.' }, { status: 404 });
    if (!isChangeControlAssetType(asset.type)) {
      return NextResponse.json({ error: 'El control de cambios aplica a servidores y Fortinet.' }, { status: 400 });
    }
  }
  return { type: typeRaw, id };
}

/**
 * GET /api/it-dashboard/change-control?type=software|asset&id=N            → linked requests + processes
 * GET /api/it-dashboard/change-control?type=…&id=N&search=<text>           → change control requests to link
 */
export async function GET(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const params = new URL(req.url).searchParams;
    const target = await resolveTarget(params.get('type'), params.get('id'));
    if (target instanceof NextResponse) return target;
    if (params.has('search')) {
      const candidates = await searchChangeRequests(target.type, target.id, cleanSearch(params.get('search')));
      return NextResponse.json({ candidates }, { headers: NO_STORE });
    }
    const [links, processes] = await Promise.all([loadChangeLinks(target.type, target.id), loadChangeProcesses()]);
    return NextResponse.json({ links, processes }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET /api/it-dashboard/change-control:', err);
    return NextResponse.json({ error: 'No se pudo cargar el control de cambios.' }, { status: 500 });
  }
}

/** POST { type, id, requestId, note } — links a change control request. */
export async function POST(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const target = await resolveTarget(body?.type, body?.id);
    if (target instanceof NextResponse) return target;
    const requestId = positiveId(String(body?.requestId ?? ''));
    if (requestId == null) return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 });
    if (!(await isChangeRequest(requestId))) {
      return NextResponse.json({ error: 'La solicitud no existe o no es de control de cambios.' }, { status: 400 });
    }
    const note = String(body?.note ?? '').trim();
    if (note.length > CHANGE_NOTE_LIMIT) {
      return NextResponse.json({ error: `La nota admite máximo ${CHANGE_NOTE_LIMIT} caracteres.` }, { status: 400 });
    }
    await createChangeLink(target.type, target.id, requestId, note, user);
    return NextResponse.json({ links: await loadChangeLinks(target.type, target.id) }, { status: 201, headers: NO_STORE });
  } catch (err) {
    console.error('Error POST /api/it-dashboard/change-control:', err);
    return NextResponse.json({ error: 'No se pudo vincular la solicitud.' }, { status: 500 });
  }
}

/** DELETE ?type=…&id=N&link=L — removes a link (the request itself is not touched). */
export async function DELETE(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const params = new URL(req.url).searchParams;
    const target = await resolveTarget(params.get('type'), params.get('id'));
    if (target instanceof NextResponse) return target;
    const linkId = positiveId(params.get('link'));
    if (linkId == null) return NextResponse.json({ error: 'Vínculo inválido.' }, { status: 400 });
    if (!(await deleteChangeLink(target.type, target.id, linkId))) {
      return NextResponse.json({ error: 'Vínculo no encontrado.' }, { status: 404 });
    }
    return NextResponse.json({ links: await loadChangeLinks(target.type, target.id) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error DELETE /api/it-dashboard/change-control:', err);
    return NextResponse.json({ error: 'No se pudo quitar el vínculo.' }, { status: 500 });
  }
}
