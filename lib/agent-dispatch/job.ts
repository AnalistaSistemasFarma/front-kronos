import 'server-only';
import { randomUUID } from 'node:crypto';
import { decideAgentActions } from './rules';
import type { DispatchStore, PushAlert } from './store';

/**
 * Loop of the agent task dispatch. Starts once per process (instrumentation.ts) and works only
 * while the global switch in SQL is on and this process holds the lease.
 */
const TICK_MS = 3_000;
const OFF_MS = 15_000;
const NO_TABLES_MS = 5 * 60_000;
const ERROR_MS = 15_000;
const LEASE_SECONDS = 30;

export interface RoundResult {
  waitMs: number;
  created: number;
  actions: number;
}

export async function runDispatchRound(
  store: DispatchStore,
  owner: string,
  push: (alert: PushAlert) => Promise<unknown>,
  now: () => Date = () => new Date()
): Promise<RoundResult> {
  const idle = (waitMs: number): RoundResult => ({ waitMs, created: 0, actions: 0 });
  const settings = await store.readSettings();
  if (!settings) return idle(NO_TABLES_MS);
  if (!settings.enabled) return idle(OFF_MS);
  if (!(await store.acquireLease(owner, LEASE_SECONDS))) return idle(TICK_MS);

  const alerts: PushAlert[] = [];
  await store.syncClosures();
  store.collectReplies?.();
  const queued = await store.enqueue(settings);
  alerts.push(...queued.alerts);
  let actions = 0;
  for (const work of await store.loadWork()) {
    for (const action of decideAgentActions(work.open, work.context, settings, now())) {
      const alert = await store.apply(action, settings);
      actions += 1;
      if (alert) alerts.push(alert);
    }
  }
  for (const alert of alerts) {
    await push(alert).catch((error) => console.error('[agent-dispatch] push failed:', error));
  }
  return { waitMs: TICK_MS, created: queued.created, actions };
}

declare global {
  var __kronosAgentDispatchStarted: boolean | undefined;
}

export function startAgentDispatch(): void {
  if (globalThis.__kronosAgentDispatchStarted) return;
  if (process.env.NODE_ENV !== 'production' || process.env.AGENT_TASK_DISPATCH_DISABLED === 'true') return;
  const instance = process.env.NODE_APP_INSTANCE;
  if (instance !== undefined && instance !== '0') return;
  globalThis.__kronosAgentDispatchStarted = true;

  const owner = `${process.pid}-${randomUUID().slice(0, 8)}`;
  let lastErrorAt = 0;
  const loop = async () => {
    let waitMs = ERROR_MS;
    try {
      const [{ sqlDispatchStore }, { sendPushNotification }] = await Promise.all([import('./store'), import('../push.js')]);
      const round = await runDispatchRound(sqlDispatchStore, owner, (a) => sendPushNotification(a.email, a.payload));
      waitMs = round.waitMs;
      if (round.created || round.actions) {
        console.log(`[agent-dispatch] created=${round.created} actions=${round.actions}`);
      }
    } catch (error) {
      if (Date.now() - lastErrorAt > 60_000) {
        lastErrorAt = Date.now();
        console.error('[agent-dispatch] round failed, will retry:', error);
      }
    }
    setTimeout(loop, waitMs).unref();
  };
  setTimeout(loop, TICK_MS).unref();
  console.log('[agent-dispatch] started');
}
