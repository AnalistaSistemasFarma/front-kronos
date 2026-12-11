import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { checkAdminPrivileges } from '@/lib/access-control';
import { lockIdentifier } from '@/lib/auth/account-security/lockout';
import { unlockIdentifier } from '@/lib/auth/account-security/lockout-store';
import { prisma } from '@/lib/prisma';
import { authOptions } from '../../../auth/[...nextauth]/route';

export const dynamic = 'force-dynamic';

/**
 * POST /api/users/[id]/unlock -> removes the failed-login lock of the user (email and, for a
 * supplier, NIT) and resets the counter. Users administrators only; audited in user_audit_log.
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  if (!(await checkAdminPrivileges(session.user.email))) {
    return NextResponse.json({ error: 'Se requiere ser administrador de usuarios' }, { status: 403 });
  }
  const { id } = await params;
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true, email: true, nit: true } });
  if (!user) return NextResponse.json({ error: 'Usuario no encontrado' }, { status: 404 });

  try {
    let unlocked = false;
    const emailId = lockIdentifier('credentials', user.email);
    if (emailId) unlocked = (await unlockIdentifier({ identifier: emailId, userId: user.id, actorEmail: session.user.email })) || unlocked;
    const nitId = user.nit ? lockIdentifier('supplier-nit', user.nit) : null;
    if (nitId) unlocked = (await unlockIdentifier({ identifier: nitId, userId: null, actorEmail: session.user.email })) || unlocked;
    return NextResponse.json({ unlocked });
  } catch (error) {
    console.error('[account-security] Unlock failed:', error);
    return NextResponse.json({ error: 'No se pudo desbloquear la cuenta' }, { status: 500 });
  }
}
