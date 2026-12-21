import { createHmac, timingSafeEqual } from 'node:crypto';
import { readClientOrigin } from '../chat/client-origin';
import { SgcRateLimiter, type SgcRateRule } from '../sgc/rateLimit';

/**
 * Anti-abuse for the PUBLIC external forms (/formulario-externo/<id>), which anyone can submit
 * without an account. Three layers, no new services:
 * - rate limit per client IP and a global cap per form (in memory, per Node instance);
 * - honeypot: a hidden field people never fill; a filled one means a bot;
 * - form token: the form GET returns a token signed with NEXTAUTH_SECRET holding the time the
 *   form was opened; a submit needs it and must come at least MIN_FILL_MS later.
 */

export const SUBMIT_RULE_PER_IP: SgcRateRule = { max: 5, windowMs: 10 * 60_000 };
export const SUBMIT_RULE_PER_FORM: SgcRateRule = { max: 100, windowMs: 60 * 60_000 };
export const HONEYPOT_FIELD = 'website';
export const MIN_FILL_MS = 3_000;
export const FORM_TOKEN_TTL_MS = 24 * 60 * 60_000;

const limiter = new SgcRateLimiter(5_000);

/**
 * Client IP for rate limits: same source as the chat audit (X-Forwarded-For written by IIS ARR).
 * A client can forge that header, so the global cap per form is what bounds the volume.
 */
export function rateLimitClientIp(request: Request): string {
  return readClientOrigin(request).clientIp ?? 'unknown';
}

export type SubmitRateDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** Counts one submit attempt for the IP and the form; the per-IP rule is checked first. */
export function checkSubmitRate(ip: string, processId: number, now = Date.now()): SubmitRateDecision {
  const perIp = limiter.check(`external-submit:ip:${processId}:${ip}`, SUBMIT_RULE_PER_IP, now);
  if (!perIp.allowed) return { allowed: false, retryAfterSeconds: perIp.retryAfterSeconds };
  const perForm = limiter.check(`external-submit:form:${processId}`, SUBMIT_RULE_PER_FORM, now);
  if (!perForm.allowed) return { allowed: false, retryAfterSeconds: perForm.retryAfterSeconds };
  return { allowed: true };
}

/** True when the hidden honeypot field came with any content. */
export function honeypotFilled(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const value = (body as Record<string, unknown>)[HONEYPOT_FIELD];
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function sign(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(`external-form:${payload}`).digest('base64url');
}

export function createFormToken(secret: string, processId: number, now = Date.now()): string {
  const payload = `${processId}.${now}`;
  return `${payload}.${sign(secret, payload)}`;
}

export type FormTokenCheck = 'ok' | 'invalid' | 'expired' | 'too_fast';

export function verifyFormToken(secret: string, token: unknown, processId: number, now = Date.now()): FormTokenCheck {
  if (typeof token !== 'string' || token.length > 200) return 'invalid';
  const parts = token.split('.');
  if (parts.length !== 3) return 'invalid';
  const [proc, issued, mac] = parts;
  const a = Buffer.from(mac);
  const b = Buffer.from(sign(secret, `${proc}.${issued}`));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return 'invalid';
  const issuedAt = Number(issued);
  if (Number(proc) !== processId || !Number.isFinite(issuedAt)) return 'invalid';
  if (now - issuedAt > FORM_TOKEN_TTL_MS) return 'expired';
  if (now - issuedAt < MIN_FILL_MS) return 'too_fast';
  return 'ok';
}
