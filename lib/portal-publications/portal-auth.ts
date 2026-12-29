/**
 * Guard of the routes the third-party portal calls (/api/portal-publications/...). No session:
 * only a valid portal token whose company + CardCode decide what can be read. Fail closed.
 */
import 'server-only';
import { NextResponse } from 'next/server';
import { portalPublicKey } from './access';
import { bearerToken, verifyPortalToken, type PortalClaims, type PublicationScope } from './token';

export const NO_STORE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } as const;

export function portalGuard(
  request: Request,
  scope: PublicationScope
): { ok: true; claims: PortalClaims } | { ok: false; response: NextResponse } {
  const pem = portalPublicKey();
  if (!pem) {
    return { ok: false, response: NextResponse.json({ error: 'No configurado' }, { status: 503, headers: NO_STORE }) };
  }
  const token = bearerToken(request.headers.get('authorization'));
  const result = token ? verifyPortalToken(token, pem, scope) : { ok: false as const, reason: 'missing' };
  if (!result.ok) {
    console.warn(`[portal-publications] token rejected: ${result.reason}`);
    return { ok: false, response: NextResponse.json({ error: 'No autorizado' }, { status: 401, headers: NO_STORE }) };
  }
  return { ok: true, claims: result.claims };
}
