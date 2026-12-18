import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../app/api/auth/[...nextauth]/route';
import { checkHelpDeskOperatorAccess } from './access';
import { extractBearer, isValidIntegrationApiKey } from '../integration/apiKeyAuth';

/** Actor recorded when the integration API key (Power Automate mail-to-case flow) is used. */
export const HELP_DESK_INTEGRATION_ACTOR = 'integration:power-automate';
/** Actor recorded when create_ticket is called with no credential at all (temporary). */
export const HELP_DESK_ANONYMOUS_ACTOR = 'anonymous:mail-to-case';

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
 * Caller of POST /api/help-desk/create_ticket.
 *
 * TEMPORARILY PUBLIC: the Power Automate mail-to-case flow calls this route
 * without a session or any credential, so requiring one (PR #1429) stopped
 * every case from mail. The integration API key
 * (Authorization: Bearer <INTEGRATION_API_KEYS>) is accepted but not required;
 * a Bearer that is present but invalid is still rejected.
 * TODO: once the flow sends the key, require it (or a technician session) and
 * drop the anonymous branch.
 */
export async function resolveCreateTicketCaller(req: Request): Promise<GuardResult> {
  const bearer = extractBearer(req.headers.get('authorization'));
  if (bearer) {
    if (isValidIntegrationApiKey(bearer)) return { ok: true, email: HELP_DESK_INTEGRATION_ACTOR };
    return { ok: false, response: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) };
  }
  const session = await getServerSession(authOptions);
  return { ok: true, email: session?.user?.email ?? HELP_DESK_ANONYMOUS_ACTOR };
}
