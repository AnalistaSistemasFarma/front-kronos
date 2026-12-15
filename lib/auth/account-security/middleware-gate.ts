/**
 * What the middleware does with a browser session (pure, edge-safe): idle / absolute limit on
 * pages and the forced password change. A request with a Bearer API key (agents, MCP,
 * integrations) is never touched: its key governs it.
 */
import { PASSWORD_CHANGE_PAGE, allowedDuringForcedChange } from './password-policy';
import { sessionExpiry, type SessionExpiryReason } from './session-policy';

export interface GateToken {
  authAt?: unknown;
  lastActivityAt?: unknown;
  sessionRenewedAt?: unknown;
  idleTimeoutMinutes?: unknown;
  absoluteSessionHours?: unknown;
  passwordChangeReason?: unknown;
}

export type GateDecision =
  | { action: 'next' }
  | { action: 'login'; reason: SessionExpiryReason }
  | { action: 'change-password-page' }
  | { action: 'change-password-api' };

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export function accountSecurityGate(input: {
  token: GateToken | null | undefined;
  pathname: string;
  authorization: string | null;
  now: number;
}): GateDecision {
  const { token, pathname } = input;
  if (!token) return { action: 'next' };
  if (/^Bearer\s+\S/i.test(input.authorization || '')) return { action: 'next' };
  const isApi = pathname.startsWith('/api/');
  // Pages only: API routes enforce the limit through getServerSession (the jwt callback ends the
  // session), so public APIs keep working with an old cookie.
  if (!isApi) {
    const expired = sessionExpiry(
      { authAt: num(token.authAt), lastActivityAt: num(token.lastActivityAt), renewedAt: num(token.sessionRenewedAt) },
      { idleTimeoutMinutes: num(token.idleTimeoutMinutes) ?? 0, absoluteSessionHours: num(token.absoluteSessionHours) ?? 0 },
      input.now
    );
    if (expired) return { action: 'login', reason: expired };
  }
  if (typeof token.passwordChangeReason === 'string' && token.passwordChangeReason && !allowedDuringForcedChange(pathname)) {
    return isApi ? { action: 'change-password-api' } : { action: 'change-password-page' };
  }
  return { action: 'next' };
}

export { PASSWORD_CHANGE_PAGE };
