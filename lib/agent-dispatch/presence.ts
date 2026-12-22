import 'server-only';
import { getPool, sql } from '../mssqlPool';

/**
 * Presence of the enrolled agents: every inbox poll of the live connector says "I am here". One
 * write per agent every 20 s at most, and never an error for the poll itself.
 */
const EVERY_MS = 20_000;
const PAUSE_AFTER_ERROR_MS = 10 * 60_000;
const lastNote = new Map<number, number>();
let pausedUntil = 0;

export function noteAgentPoll(idAgent: number): void {
  const now = Date.now();
  if (now < pausedUntil || now - (lastNote.get(idAgent) ?? 0) < EVERY_MS) return;
  lastNote.set(idAgent, now);
  void (async () => {
    await (await getPool())
      .request()
      .input('agent', sql.Int, idAgent)
      .query('UPDATE dbo.agent_task_dispatch_agent SET last_seen_at = SYSUTCDATETIME() WHERE id_agent = @agent');
  })().catch(() => {
    // Table not created yet in this database, or a short SQL failure: try again later.
    pausedUntil = Date.now() + PAUSE_AFTER_ERROR_MS;
  });
}
