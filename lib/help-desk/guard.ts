import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../app/api/auth/[...nextauth]/route';
import { checkHelpDeskOperatorAccess } from './access';
import { extractBearer, isValidIntegrationApiKey } from '../integration/apiKeyAuth';

/** Actor recorded when the integration API key (Power Automate mail-to-case flow) is used. */
export const HELP_DESK_INTEGRATION_ACTOR = 'integration:power-automate';

type GuardResult = { ok: true; email: string } | { ok: false; response: NextResponse };

/** Session email, or a 401 response. */
export async function requireSessionEmail(): Promise<GuardResult> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) {
    return { ok: false, response: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) };
  }
  return { ok: true, email };
}

/**
 * Help-desk technician (subprocess 1, the operator panel): 401 without session,
 * 403 when the user is not in the technician roster.
 */
export async function requireHelpDeskOperator(): Promise<GuardResult> {
  const auth = await requireSessionEmail();
  if (!auth.ok) return auth;

  if (!(await checkHelpDeskOperatorAccess(auth.email))) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'No tiene permiso para el panel de mesa de ayuda.' },
        { status: 403 }
      ),
    };
  }
  return auth;
}

/**
 * Help-desk technician session OR the integration API key
 * (Authorization: Bearer <INTEGRATION_API_KEYS>). Used only by create_ticket,
 * which the Power Automate mail-to-case flow calls without a browser session.
 * A Bearer that is present but invalid is rejected (no cookie fallback).
 */
export async function requireHelpDeskOperatorOrIntegration(req: Request): Promise<GuardResult> {
  const bearer = extractBearer(req.headers.get('authorization'));
  if (bearer) {
    if (isValidIntegrationApiKey(bearer)) return { ok: true, email: HELP_DESK_INTEGRATION_ACTOR };
    return { ok: false, response: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) };
  }
  return requireHelpDeskOperator();
}
