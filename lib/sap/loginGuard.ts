/**
 * Keeps two logins of this process from receiving the SAME SAP session.
 *
 * The Service Layer builds the session id as a version 1 UUID (clock + machine) when a login
 * starts. Two logins that reach two nodes at the same clock reading get the same id. Both callers
 * then share one session: the first one that logs out closes it for the other, whose next call
 * answers 401. Measured on 2026-12-22 in the Service Layer logs: 22 of the 24 401 answers of that
 * day on calls without a node cookie were on an id given to two logins.
 *
 * Two defenses: logins to one server start at least LOGIN_GAP_MS apart, and an id already held by
 * a live session of this process is not accepted (see sapLogin). Other processes (SAPSEND,
 * connectors) can still collide; reads recover from that with one new login (see serviceLayer.ts).
 */

export const LOGIN_GAP_MS = 150;

interface GuardState {
  /** Server (host:port) -> earliest start of its next login. */
  nextStart: Map<string, number>;
  /** Live session id -> expiry. */
  held: Map<string, number>;
}
declare global {
  // One per process: every route bundle must share the same turns.
  var __sapLoginGuard: GuardState | undefined;
}
const state = (globalThis.__sapLoginGuard ??= { nextStart: new Map(), held: new Map() });

/** Waits for the turn of this login. It does not wait for the previous login to finish. */
export async function waitLoginTurn(baseUrl: string): Promise<void> {
  const host = new URL(baseUrl).host.toLowerCase();
  const now = Date.now();
  const start = Math.max(now, state.nextStart.get(host) ?? 0);
  state.nextStart.set(host, start + LOGIN_GAP_MS);
  if (start > now) await new Promise((resolve) => setTimeout(resolve, start - now));
}

/** Registers a new session id. False when a live session of this process already has it. */
export function holdSession(sessionId: string, expiresAt: number): boolean {
  const now = Date.now();
  for (const [id, expiry] of state.held) if (expiry <= now) state.held.delete(id);
  if (state.held.has(sessionId)) return false;
  state.held.set(sessionId, expiresAt);
  return true;
}

export function releaseSession(sessionId: string): void {
  state.held.delete(sessionId);
}

/** Tests only. */
export function __resetLoginGuardForTests(): void {
  state.nextStart.clear();
  state.held.clear();
}
