/**
 * KEEP-ALIVE ROUTES (2026-12-15) — screens that stay open 24/7 on the plant floor.
 *
 * While one of these pages is open, the idle guard keeps the session alive on its own:
 *   - no idle logout in the browser (the page counts as activity, like a meeting recording);
 *   - one silent heartbeat per minute tells the server, so its idle limit does not expire either;
 *   - optionally (on by default) the heartbeat also renews the absolute session limit, which is then
 *     measured from the last renewal instead of the sign-in.
 * Every other page keeps the global idle timeout and absolute limit unchanged.
 *
 * Configuration (server .env, read at runtime and sent to the browser in the session):
 *   SESSION_KEEP_ALIVE_PATHS             comma-separated path prefixes. Unset = the default list.
 *                                        "none" (or empty) = no exempt routes.
 *   SESSION_KEEP_ALIVE_RENEWS_ABSOLUTE   "false" keeps the absolute limit on these routes too.
 *
 * The browser claims the path in the heartbeat; the server only accepts paths in its own list,
 * and only for an already valid session (CSRF token + session cookie).
 */
import { idleStage } from './session-policy';

/** Default exempt routes: the process logbook plant screens. */
export const DEFAULT_KEEP_ALIVE_PATHS: readonly string[] = Object.freeze(['/process/bitacora-proceso']);

const MAX_PATH_LENGTH = 300;
const PATH_PATTERN = /^\/[A-Za-z0-9\-._~/]*$/;

function normalizePath(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_PATH_LENGTH || !PATH_PATTERN.test(trimmed)) return null;
  const withoutTrailing = trimmed.length > 1 ? trimmed.replace(/\/+$/, '') : trimmed;
  // "/" alone would exempt the whole system: never accepted.
  if (withoutTrailing === '/' || withoutTrailing === '') return null;
  return withoutTrailing;
}

/** Parses SESSION_KEEP_ALIVE_PATHS. Unset = defaults; "none" or blank = no exempt routes. */
export function parseKeepAlivePaths(raw: string | undefined | null): string[] {
  if (raw === undefined || raw === null) return [...DEFAULT_KEEP_ALIVE_PATHS];
  const value = raw.trim();
  if (!value || value.toLowerCase() === 'none') return [];
  const out: string[] = [];
  for (const part of value.split(',')) {
    const path = normalizePath(part);
    if (path && !out.includes(path)) out.push(path);
  }
  return out;
}

/** Parses SESSION_KEEP_ALIVE_RENEWS_ABSOLUTE (default true). */
export function parseRenewsAbsolute(raw: string | undefined | null): boolean {
  if (raw === undefined || raw === null || raw.trim() === '') return true;
  return !['false', '0', 'no', 'off'].includes(raw.trim().toLowerCase());
}

/** True when `pathname` is one of the prefixes or below it ("/a" matches "/a" and "/a/b", not "/ab"). */
export function isKeepAlivePath(pathname: string | null | undefined, paths: readonly string[]): boolean {
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || pathname.length > MAX_PATH_LENGTH) return false;
  const clean = pathname.split(/[?#]/)[0];
  return paths.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`));
}

export interface KeepAliveConfig {
  paths: string[];
  renewsAbsolute: boolean;
}

/** Server side: the configuration from the environment. */
export function keepAliveConfigFromEnv(env: Record<string, string | undefined> = process.env): KeepAliveConfig {
  return {
    paths: parseKeepAlivePaths(env.SESSION_KEEP_ALIVE_PATHS),
    renewsAbsolute: parseRenewsAbsolute(env.SESSION_KEEP_ALIVE_RENEWS_ABSOLUTE),
  };
}

/**
 * Server side: does this heartbeat payload (the `data` of POST /api/auth/session) renew the
 * absolute limit? Only a keep-alive heartbeat from an exempt path, and only when enabled.
 */
export function heartbeatRenewsAbsolute(payload: unknown, config: KeepAliveConfig): boolean {
  if (!config.renewsAbsolute || !payload || typeof payload !== 'object') return false;
  const path = (payload as { keepAlivePath?: unknown }).keepAlivePath;
  return typeof path === 'string' && isKeepAlivePath(path, config.paths);
}

export type GuardTick =
  | { action: 'logout'; reason: 'idle' | 'absolute' }
  | { action: 'keep-alive' }
  | { action: 'active' }
  | { action: 'warning'; secondsLeft: number };

/**
 * Browser side: what the idle guard does on each clock tick (pure, so it can be unit tested).
 * On a keep-alive route the idle limit never applies; the absolute limit applies only when the
 * keep-alive heartbeat does not renew it.
 */
export function guardTick(input: {
  now: number;
  idleMs: number;
  keepAlive: boolean;
  keepAliveRenewsAbsolute: boolean;
  idleTimeoutMinutes: number;
  idleWarningSeconds: number;
  /** Absolute end from the session (epoch ms) or null. */
  sessionAbsoluteEnd: number | null;
  /** Absolute end renewed by a keep-alive heartbeat (epoch ms), 0 or null when none. */
  renewedAbsoluteEnd?: number | null;
}): GuardTick {
  const renewed = input.renewedAbsoluteEnd ?? 0;
  const absoluteEnd =
    input.sessionAbsoluteEnd && renewed > 0 ? Math.max(input.sessionAbsoluteEnd, renewed) : input.sessionAbsoluteEnd;
  if (absoluteEnd && input.now >= absoluteEnd && !(input.keepAlive && input.keepAliveRenewsAbsolute)) {
    return { action: 'logout', reason: 'absolute' };
  }
  if (input.keepAlive) return { action: 'keep-alive' };
  const stage = idleStage(input.idleMs, {
    idleTimeoutMinutes: input.idleTimeoutMinutes,
    idleWarningSeconds: input.idleWarningSeconds,
  });
  if (stage.stage === 'expired') return { action: 'logout', reason: 'idle' };
  if (stage.stage === 'warning') return { action: 'warning', secondsLeft: stage.secondsLeft };
  return { action: 'active' };
}
