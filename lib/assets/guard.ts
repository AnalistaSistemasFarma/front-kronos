import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../app/api/auth/[...nextauth]/route';
import { getAssetsAccess, type AssetsAccess } from './access';

export type AssetsAccessLevel = 'read' | 'write' | 'companies';

const ALLOWED: Record<AssetsAccessLevel, (access: AssetsAccess) => boolean> = {
  read: (access) => access.canRead,
  write: (access) => access.canWrite,
  companies: (access) => access.canListCompanies,
};

/**
 * Session + assets subprocess check for the /api/assets routes.
 * 401 without session, 403 without the permission the level needs.
 */
export async function requireAssetsAccess(
  level: AssetsAccessLevel
): Promise<
  { ok: true; email: string; access: AssetsAccess } | { ok: false; response: NextResponse }
> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) {
    return { ok: false, response: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) };
  }

  const access = await getAssetsAccess(email);
  if (!ALLOWED[level](access)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'No tiene permiso para el módulo de activos.' },
        { status: 403 }
      ),
    };
  }
  return { ok: true, email, access };
}
