import { NextRequest, NextResponse } from 'next/server';
import { canAuditAgents } from '../../../../../lib/chat/audit-access';
import { readClientOrigin } from '../../../../../lib/chat/client-origin';
import { NO_STORE, readJsonBody, rejectOversizedBody, resolveSessionUser, unauthorized } from '../../../../../lib/chat/http';
import { readPinHash, verifyPin } from '../../../../../lib/agent-audit/pin-hash';
import {
  PIN_AUDIT_ACTIONS,
  activePinLock,
  clearPinFailures,
  logPinAttempt,
  recordPinFailure,
} from '../../../../../lib/agent-audit/pin-attempts';
import { clearUnlockCookie, getAgentAuditStepUpState, setUnlockCookie, unlockExpiry } from '../../../../../lib/agent-audit/step-up';
import { STEP_UP_ERROR_CODES, STEP_UP_NOT_CONFIGURED_MESSAGE } from '../../../../../lib/agent-audit/step-up-gate';

export const dynamic = 'force-dynamic';

/**
 * Unlock of the agent audit module with the module PIN (step-up).
 *
 *   POST   { pin }  -> 200 { expiresAt } and the unlock cookie (15 min, this user and session)
 *   DELETE          -> locks the module again for this browser
 *
 * Order: session -> module permission (unchanged rule) -> PIN configured -> lock -> PIN.
 * 5 wrong PINs in 15 minutes lock the user out of the module for 15 minutes. Every attempt
 * is logged in dbo.user_audit_log without the PIN. A database error refuses (fail closed).
 */

const MAX_PIN_LENGTH = 128;

function json(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  const tooLarge = rejectOversizedBody(request);
  if (tooLarge) return tooLarge;

  const user = await resolveSessionUser();
  if (!user) return unauthorized();

  let allowed = false;
  try {
    allowed = await canAuditAgents(user.email);
  } catch (error) {
    console.error('[agent-audit-pin] permission check failed:', error instanceof Error ? error.message : error);
    return json({ error: 'No se pudo validar el acceso. Intente de nuevo.' }, 503);
  }
  if (!allowed) return json({ error: 'La auditoría de agentes está reservada a la administración.' }, 403);

  const pinHash = readPinHash({ fresh: true });
  if (!pinHash) return json({ error: STEP_UP_NOT_CONFIGURED_MESSAGE, code: STEP_UP_ERROR_CODES.notConfigured }, 403);

  const state = await getAgentAuditStepUpState();
  if (state.status === 'no-session') return unauthorized();
  if (state.status === 'not-configured') {
    return json({ error: STEP_UP_NOT_CONFIGURED_MESSAGE, code: STEP_UP_ERROR_CODES.notConfigured }, 403);
  }
  // The JWT and the database must agree on who this is (the cookie is bound to that id).
  if (state.userId !== user.id) return unauthorized();

  const body = await readJsonBody(request);
  const pin = typeof body?.pin === 'string' ? body.pin : '';
  if (!pin || pin.length > MAX_PIN_LENGTH) return json({ error: 'Escriba el PIN.' }, 400);

  const { clientIp } = readClientOrigin(request);
  try {
    const lockMinutes = await activePinLock(user.id);
    if (lockMinutes !== null) {
      await logPinAttempt({ userId: user.id, email: user.email, action: PIN_AUDIT_ACTIONS.refusedWhileLocked, clientIp });
      return json({ error: `Demasiados intentos fallidos. Intente de nuevo en ${lockMinutes} min.`, lockMinutes }, 429);
    }

    if (!(await verifyPin(pin, pinHash))) {
      const outcome = await recordPinFailure(user.id);
      await logPinAttempt({ userId: user.id, email: user.email, action: PIN_AUDIT_ACTIONS.failed, clientIp });
      if (outcome.locked) {
        await logPinAttempt({ userId: user.id, email: user.email, action: PIN_AUDIT_ACTIONS.locked, clientIp });
        return json(
          { error: `PIN incorrecto. Acceso bloqueado por ${outcome.lockMinutes} min.`, lockMinutes: outcome.lockMinutes },
          429
        );
      }
      return json({ error: `PIN incorrecto. Le quedan ${outcome.remaining} intentos.`, remaining: outcome.remaining }, 401);
    }

    await clearPinFailures(user.id);
    await logPinAttempt({ userId: user.id, email: user.email, action: PIN_AUDIT_ACTIONS.ok, clientIp });
  } catch (error) {
    console.error('[agent-audit-pin] attempt store failed:', error instanceof Error ? error.message : error);
    return json({ error: 'No se pudo validar el PIN. Intente de nuevo.' }, 503);
  }

  const expiresAt = unlockExpiry();
  const response = json({ ok: true, expiresAt }, 200);
  await setUnlockCookie(response, { userId: state.userId, authAt: state.authAt }, pinHash, expiresAt);
  return response;
}

export async function DELETE() {
  const user = await resolveSessionUser();
  if (!user) return unauthorized();
  const response = json({ ok: true }, 200);
  clearUnlockCookie(response);
  return response;
}
