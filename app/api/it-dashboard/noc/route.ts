import { NextResponse } from 'next/server';
import { findAllowedCompany } from '../../../../lib/it-dashboard/internetDb';
import { validateNocTarget } from '../../../../lib/it-dashboard/noc';
import {
  createNocTarget,
  deleteNocTarget,
  diagnoseNocTarget,
  importNocTargets,
  listNocTargets,
  nocHistory,
  nocOverview,
  runNocChecks,
  updateNocTarget,
} from '../../../../lib/it-dashboard/nocDb';
import { NO_STORE, itDashboardUser, positiveId } from '../_guard';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** «Validar servicio» runs ping + traceroute (up to about a minute). */
export const maxDuration = 120;

async function companyFrom(raw: unknown): Promise<number | NextResponse> {
  const companyId = positiveId(String(raw ?? ''));
  if (companyId == null || (await findAllowedCompany(companyId)) == null) {
    return NextResponse.json({ error: 'Elija una empresa.' }, { status: 400 });
  }
  return companyId;
}

/**
 * GET ?company=N                → monitored services with their last status
 * GET ?company=N&history=ID     → last 100 checks of one service
 * GET ?overview=1[&company=N]   → last status of the services of one or all companies (main panel)
 */
export async function GET(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const params = new URL(req.url).searchParams;
    if (params.get('overview') === '1') {
      const raw = params.get('company');
      const scoped = raw ? await companyFrom(raw) : null;
      if (scoped instanceof NextResponse) return scoped;
      return NextResponse.json({ items: await nocOverview(scoped) }, { headers: NO_STORE });
    }
    const companyId = await companyFrom(params.get('company'));
    if (companyId instanceof NextResponse) return companyId;
    const historyId = positiveId(params.get('history'));
    if (historyId != null) return NextResponse.json({ history: await nocHistory(companyId, historyId) }, { headers: NO_STORE });
    return NextResponse.json({ targets: await listNocTargets(companyId) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET /api/it-dashboard/noc:', err);
    return NextResponse.json({ error: 'No se pudo cargar el monitoreo.' }, { status: 500 });
  }
}

/**
 * POST { companyId, action: 'add', kind, name, target } · { companyId, action: 'check' } · { companyId, action: 'import' }
 * POST { companyId, action: 'diagnose', id, ports? } → ping + traceroute (and ports) of one service («Validar servicio»)
 */
export async function POST(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const companyId = await companyFrom(body?.companyId);
    if (companyId instanceof NextResponse) return companyId;
    const action = body?.action;
    if (action === 'diagnose') {
      const id = positiveId(String(body?.id ?? ''));
      if (id == null) return NextResponse.json({ error: 'Servicio inválido.' }, { status: 400 });
      const result = await diagnoseNocTarget(companyId, id, body?.ports === true);
      if (!result) return NextResponse.json({ error: 'Servicio no encontrado.' }, { status: 404 });
      return NextResponse.json({ diagnostic: result }, { headers: NO_STORE });
    }
    let info: Record<string, unknown> = {};
    if (action === 'add') {
      const v = validateNocTarget(body);
      if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
      await createNocTarget(companyId, v.value, 'manual', user);
      await runNocChecks(companyId);
    } else if (action === 'update') {
      // Edit a registered service: kind, name, address and notes (2026-12-03).
      const id = positiveId(String(body?.id ?? ''));
      if (id == null) return NextResponse.json({ error: 'Servicio inválido.' }, { status: 400 });
      const v = validateNocTarget(body);
      if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
      const r = await updateNocTarget(companyId, id, v.value);
      if (r === 'not-found') return NextResponse.json({ error: 'Servicio no encontrado.' }, { status: 404 });
      if (r === 'duplicate') return NextResponse.json({ error: 'Ya hay otro servicio con ese tipo y esa dirección.' }, { status: 409 });
      await runNocChecks(companyId);
    } else if (action === 'import') {
      info = { imported: await importNocTargets(companyId, user) };
      await runNocChecks(companyId);
    } else if (action === 'check') {
      info = await runNocChecks(companyId);
    } else {
      return NextResponse.json({ error: 'Acción inválida.' }, { status: 400 });
    }
    return NextResponse.json({ ...info, targets: await listNocTargets(companyId) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error POST /api/it-dashboard/noc:', err);
    return NextResponse.json({ error: 'No se pudo completar la acción.' }, { status: 500 });
  }
}

/** DELETE ?company=N&id=M — stops monitoring a service (its history is kept until it ages out). */
export async function DELETE(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const params = new URL(req.url).searchParams;
    const companyId = await companyFrom(params.get('company'));
    if (companyId instanceof NextResponse) return companyId;
    const id = positiveId(params.get('id'));
    if (id == null) return NextResponse.json({ error: 'Servicio inválido.' }, { status: 400 });
    if (!(await deleteNocTarget(companyId, id))) return NextResponse.json({ error: 'Servicio no encontrado.' }, { status: 404 });
    return NextResponse.json({ targets: await listNocTargets(companyId) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error DELETE /api/it-dashboard/noc:', err);
    return NextResponse.json({ error: 'No se pudo quitar el servicio.' }, { status: 500 });
  }
}
