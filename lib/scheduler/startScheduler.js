import cron from 'node-cron';
import { runDueJobs } from './runner.js';

export function startScheduler() {
  if (globalThis.__kronosSchedulerStarted) return;
  if (process.env.SCHEDULER_DISABLED === 'true') {
    console.log('[scheduler] Deshabilitado por SCHEDULER_DISABLED');
    return;
  }
  // En `next dev` no corre: cada equipo local ejecutaba los trabajos programados contra la
  // base cada minuto y además frenaba el servidor. Para probarlo en local: SCHEDULER_DEV=true.
  if (process.env.NODE_ENV !== 'production' && process.env.SCHEDULER_DEV !== 'true') {
    console.log('[scheduler] Apagado en desarrollo (SCHEDULER_DEV=true para encenderlo)');
    return;
  }
  const instance = process.env.NODE_APP_INSTANCE;
  if (instance !== undefined && instance !== '0') return;

  globalThis.__kronosSchedulerStarted = true;

  let running = false;
  cron.schedule('* * * * *', async () => {
    if (running) return;
    running = true;
    try {
      const summary = await runDueJobs();
      if (summary.due > 0 || summary.errors > 0) {
        console.log('[scheduler] Ejecución:', JSON.stringify(summary));
      }
    } catch (err) {
      console.error('[scheduler] Error en el tick:', err);
    } finally {
      running = false;
    }
  });

  // Reports between agents: the notices that did not go at once and the summary of the day.
  let telling = false;
  cron.schedule('* * * * *', async () => {
    if (telling) return;
    telling = true;
    try {
      const { talkSettings } = await import('../agent-talks/settings');
      const { tellAllReaders } = await import('../agent-talks/notices');
      await tellAllReaders(talkSettings());
    } catch (err) {
      console.error('[scheduler] agent talks notices failed:', err);
    } finally {
      telling = false;
    }
  });

  // Texts between agents: deleted at the end of their time, also when that feature is off.
  cron.schedule('17 * * * *', async () => {
    try {
      const { maintainTalks } = await import('../agent-talks/store');
      const deleted = await maintainTalks();
      if (deleted > 0) console.log(`[scheduler] agent talks: ${deleted} texts deleted`);
    } catch (err) {
      console.error('[scheduler] agent talks maintenance failed:', err);
    }
  });

  console.log(`[scheduler] Iniciado (instancia ${instance ?? 'única'}), tick cada minuto`);
}
