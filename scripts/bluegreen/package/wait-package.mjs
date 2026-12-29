#!/usr/bin/env node
/**
 * Job "package" of main.yml: waits until the build computer publishes the package of the head of main.
 *
 * The build computer publishes a commit status with the context "production-package":
 *   pending  it works on the commit (or waits for a free moment);
 *   success  the package is in the server; the text ends in "SHA-256 <64 hex>";
 *   failure  there is no package; the text gives a general reason.
 * A status is public and any account with write access can publish one. So only the statuses of the
 * expected account count, and the server compares file, manifest and commit again before it installs.
 */
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CONTEXT = 'production-package';
export const MINUTES_TO_START = 10;
export const MINUTES_TO_FINISH = 45;
const FALLBACK = 'To build in the server instead, run this workflow by hand with build_source = server.';

/**
 * Next step from what GitHub says now. `statuses` comes newest first.
 * Returns { action: 'wait' | 'ready' | 'superseded' | 'stop', ... }.
 */
export function decide({ event, ref, runSha, headSha, statuses, publisher, minutes }) {
  const stop = (reason) => ({ action: 'stop', reason });
  if (!publisher) return stop('The variable PRODUCTION_PACKAGE_PUBLISHER is empty.');
  if (ref !== 'refs/heads/main') return stop('A package is installed only from main.');
  if (!/^[0-9a-f]{40}$/.test(headSha)) return stop('GitHub did not give the head of main.');
  if (runSha !== headSha) {
    return event === 'push' ? { action: 'superseded' } : stop('main has a newer commit. Run the workflow again.');
  }
  const own = statuses.filter((s) => s.context === CONTEXT && s.creator?.login?.toLowerCase() === publisher.toLowerCase());
  const last = own[0];
  if (last?.state === 'success') {
    const sha256 = /SHA-256 ([0-9a-f]{64})$/.exec(last.description ?? '')?.[1];
    return sha256 ? { action: 'ready', sha256 } : stop('The status of the package has no SHA-256.');
  }
  if (last && last.state !== 'pending') return stop(`There is no package. ${last.description ?? ''}`.trim());
  if (!last && minutes >= MINUTES_TO_START) return stop(`The build computer did not start in ${MINUTES_TO_START} minutes. ${FALLBACK}`);
  if (minutes >= MINUTES_TO_FINISH) return stop(`The package was not ready in ${MINUTES_TO_FINISH} minutes. ${FALLBACK}`);
  return { action: 'wait' };
}

async function main() {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN, GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_SHA, GITHUB_OUTPUT, PUBLISHER } = process.env;
  const get = async (route) => {
    const r = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${route}`, {
      headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    return r.json();
  };
  const output = (values) => appendFileSync(GITHUB_OUTPUT, Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join(''));
  const start = Date.now();
  for (let errors = 0; ; ) {
    let next;
    try {
      const headSha = (await get('git/ref/heads/main')).object.sha;
      const statuses = await get(`commits/${headSha}/statuses?per_page=100`);
      next = decide({
        event: GITHUB_EVENT_NAME, ref: GITHUB_REF, runSha: GITHUB_SHA, headSha, statuses,
        publisher: PUBLISHER, minutes: (Date.now() - start) / 60_000,
      });
      errors = 0;
    } catch (e) {
      // GitHub fails now and then: five failures in a row (more than a minute) stop the job.
      console.log(`GitHub did not answer: ${e.message}`);
      next = ++errors >= 5 ? { action: 'stop', reason: 'GitHub does not answer.' } : { action: 'wait' };
    }
    if (next.action === 'stop') {
      console.log(`::error::${next.reason} The active version keeps working.`);
      return 1;
    }
    if (next.action === 'superseded') {
      console.log('::notice::main has a newer commit: its run does the deployment.');
      output({ superseded: 'true' });
      return 0;
    }
    if (next.action === 'ready') {
      console.log(`Package of ${GITHUB_SHA} ready, SHA-256 ${next.sha256}`);
      output({ superseded: 'false', sha: GITHUB_SHA, sha256: next.sha256, started_at: new Date(start).toISOString() });
      return 0;
    }
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main());
