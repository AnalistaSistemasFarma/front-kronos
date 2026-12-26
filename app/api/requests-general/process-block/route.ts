import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { checkAdminPrivileges } from '../../../../lib/access-control';
import { parseProcessIds, toBlockView, upcomingBlockMessage, validateBlockInput } from '../../../../lib/requests-general/processBlock';
import { listProcessBlocks, ProcessBlockAdminError, removeProcessBlocks, saveProcessBlocks } from '../../../../lib/requests-general/processBlockAdmin';
import { brandText } from '../../../../lib/brand/config';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

/**
 * Temporary block of flows.
 * GET ?id=ID → { block, notice } what a person sees before creating a request (null = open; notice = a block that has not started); administrators also get { canManage, current }.
 * GET        → { canManage, blocks[] } blocks in force; administrators also get the scheduled ones and their author.
 * POST { processIds[], reason, endsAt, startsAt? } → blocks or edits (dates "YYYY-MM-DDTHH:mm", Bogotá). Administrators only.
 * DELETE { processIds[] } → removes the block before its end. Administrators only.
 */
async function sessionEmail(): Promise<string | null> {
  const session = await getServerSession(authOptions);
  return session?.user?.email ? String(session.user.email) : null;
}

async function requireAdmin(): Promise<{ email: string } | Response> {
  const email = await sessionEmail();
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  if (!(await checkAdminPrivileges(email))) return NextResponse.json({ error: brandText('Solo un administrador de SynerLink puede bloquear o desbloquear un proceso.') }, { status: 403 });
  return { email };
}

function failure(error: unknown, action: string) {
  if (error instanceof ProcessBlockAdminError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error(`Error process-block ${action}:`, error);
  return NextResponse.json({ error: 'No se pudo completar la acción. Intente de nuevo.' }, { status: 500 });
}

export async function GET(req: Request) {
  const email = await sessionEmail();
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const rawId = new URL(req.url).searchParams.get('id');
  const id = rawId === null ? null : Number(rawId);
  if (id !== null && (!Number.isInteger(id) || id <= 0)) return NextResponse.json({ error: 'Proceso no válido' }, { status: 400 });
  try {
    const [canManage, rows] = await Promise.all([checkAdminPrivileges(email), listProcessBlocks(id)]);
    if (id !== null) {
      const live = rows.find((r) => r.active);
      const next = live ? undefined : rows[0];
      const notice = next ? upcomingBlockMessage(next.reason, next.startsAt, next.endsAt) : null;
      return NextResponse.json({ block: live ? toBlockView(live.reason, live.endsAt) : null, notice, canManage, ...(canManage ? { current: rows[0] ?? null } : {}) }, NO_STORE);
    }
    const blocks = canManage ? rows : rows.filter((r) => r.active).map(({ idProcess, reason, startsAt, endsAt, active }) => ({ idProcess, reason, startsAt, endsAt, active }));
    return NextResponse.json({ canManage, blocks }, NO_STORE);
  } catch (error) {
    return failure(error, 'GET');
  }
}

export async function POST(req: Request) {
  const guard = await requireAdmin();
  if (guard instanceof Response) return guard;
  const parsed = validateBlockInput((await req.json().catch(() => null)) as Record<string, unknown> | null);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, ...(await saveProcessBlocks(parsed.value, guard.email)) });
  } catch (error) {
    return failure(error, 'POST');
  }
}

export async function DELETE(req: Request) {
  const guard = await requireAdmin();
  if (guard instanceof Response) return guard;
  const processIds = parseProcessIds(((await req.json().catch(() => null)) as Record<string, unknown> | null)?.processIds);
  if (!processIds) return NextResponse.json({ error: 'Elija al menos un proceso.' }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, ...(await removeProcessBlocks(processIds, guard.email)) });
  } catch (error) {
    return failure(error, 'DELETE');
  }
}
