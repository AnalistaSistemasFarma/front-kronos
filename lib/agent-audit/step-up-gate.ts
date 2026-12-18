/**
 * Middleware gate for the agent audit API (Edge-safe: no Prisma, no Node APIs).
 *
 * Every request to /api/chat/auditoria/** made with a browser session must carry a valid
 * unlock cookie (step-up-token.ts). Requests with an `Authorization: Bearer` header are left
 * to the route: only the inventory collector uses one, and the route checks its key; a
 * session that adds a fake Bearer header still meets the route-level gate
 * (resolveAuditSessionUser in step-up.ts), so this is defense in depth, not the only lock.
 *
 * Pages under /process/chat/auditoria/** are gated by their server layout, which shows the
 * PIN form instead of the page.
 */
import { AGENT_AUDIT_STEP_UP_COOKIE, sessionBinding, verifyStepUpToken } from './step-up-token';

export const AGENT_AUDIT_API_PREFIX = '/api/chat/auditoria';
export const AGENT_AUDIT_PAGE_PREFIX = '/process/chat/auditoria';

export const STEP_UP_ERROR_CODES = {
  required: 'AGENT_AUDIT_PIN_REQUIRED',
  notConfigured: 'AGENT_AUDIT_PIN_NOT_CONFIGURED',
} as const;

export const STEP_UP_REQUIRED_MESSAGE = 'Ingrese el PIN de auditoría para continuar.';
export const STEP_UP_NOT_CONFIGURED_MESSAGE = 'PIN de auditoría no configurado';

function underPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isAgentAuditApiPath(pathname: string): boolean {
  return underPrefix(pathname, AGENT_AUDIT_API_PREFIX);
}

export function isAgentAuditPagePath(pathname: string): boolean {
  return underPrefix(pathname, AGENT_AUDIT_PAGE_PREFIX);
}

export interface GateRefusal {
  status: 401 | 403;
  body: { error: string; code?: string };
}

export async function agentAuditApiGate(input: {
  pathname: string;
  authorization: string | null;
  token: Record<string, unknown> | null | undefined;
  unlockCookie: string | null | undefined;
  secret: string | null | undefined;
  now: number;
}): Promise<GateRefusal | null> {
  if (!isAgentAuditApiPath(input.pathname)) return null;
  if (/^Bearer\s+\S/i.test(input.authorization ?? '')) return null;

  const binding = sessionBinding(input.token);
  if (!binding) return { status: 401, body: { error: 'Unauthorized' } };

  const claims = await verifyStepUpToken(input.unlockCookie, input.secret, { ...binding, now: input.now });
  if (claims) return null;
  return { status: 403, body: { error: STEP_UP_REQUIRED_MESSAGE, code: STEP_UP_ERROR_CODES.required } };
}

export { AGENT_AUDIT_STEP_UP_COOKIE };
