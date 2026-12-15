import { getToken } from 'next-auth/jwt';
import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSecuritySettings } from '@/lib/auth/account-security/settings-store';
import { getSignaturePasswordStatus, saveSignaturePassword, type SgcSessionInfo } from '@/lib/sgc/db/signaturePassword';
import { errorResponse, getSgcRequestContext, jsonNoStore, rateLimitResponse, readJson } from '@/app/api/sgc/_lib/context';

export const dynamic = 'force-dynamic';

/**
 * COD-15 (URS-FIR-02) — personal SIGNATURE PASSWORD of the person of the SESSION (who logs in with
 * Microsoft and has no SynerLink password).
 * GET  /api/sgc/signature/password — status (re-authentication mode, configured, policy lines).
 * POST { action: set|change|reset, password, confirmation, currentPassword? } — set it (Microsoft
 *      session), change it (current signature password) or reset it (recent Microsoft sign-in).
 * The email is NEVER taken from the body; the password is never logged.
 */
async function sessionInfo(request: NextRequest): Promise<SgcSessionInfo> {
  const token = await getToken({ req: request });
  return {
    provider: typeof token?.authProvider === 'string' ? token.authProvider : null,
    authAt: typeof token?.authAt === 'number' ? token.authAt : null,
  };
}

export async function GET(request: NextRequest) {
  try {
    const ctx = await getSgcRequestContext(request);
    if (ctx instanceof Response) return ctx;
    const [session, settings] = await Promise.all([sessionInfo(request), getSecuritySettings()]);
    return jsonNoStore(await getSignaturePasswordStatus(prisma, ctx.email, session, settings, new Date()));
  } catch (error) {
    return errorResponse(error, 'firmas:contrasena');
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await getSgcRequestContext(request);
    if (ctx instanceof Response) return ctx;
    const limited = rateLimitResponse('signaturePassword', ctx.email);
    if (limited) return limited;
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const [session, settings] = await Promise.all([sessionInfo(request), getSecuritySettings()]);
    return jsonNoStore(await saveSignaturePassword(prisma, body, ctx.actor, session, settings));
  } catch (error) {
    return errorResponse(error, 'firmas:contrasena:guardar');
  }
}
