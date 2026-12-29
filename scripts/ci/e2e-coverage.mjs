#!/usr/bin/env node
/**
 * Did the shards run every e2e spec, each one in a single shard?
 *
 *   node scripts/ci/e2e-coverage.mjs <folder with one front-e2e-reports-<shard> folder per shard>
 *   node scripts/ci/e2e-coverage.mjs <folder> --durations > scripts/ci/e2e-durations.json
 *
 * It compares the JUnit reports with the spec files of the repository. SPECS (space separated) is the
 * smaller list of a pull request to `testing`; empty = all. E2E_GROUPS is the plan of e2e-plan.mjs; without
 * it Playwright split the suite by test, so one file may be in several shards.
 * `--durations` prints the measured seconds of each spec, to refresh the file that e2e-plan.mjs reads.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicSpecs } from './e2e-plan.mjs';

const REPORT = /^front-e2e-reports-(\d+)$/;

export function checkCoverage(expected, shards, grouped) {
  return expected.flatMap((spec) => {
    const where = shards.filter((s) => s.files.includes(spec)).map((s) => s.shard);
    if (!where.length) return [`${spec} did not run`];
    return grouped && where.length > 1 ? [`${spec} ran in shards ${where.join(', ')}`] : [];
  });
}

/** Seconds of each spec file in a JUnit report of Playwright. */
export function readReport(xml) {
  const seconds = {};
  for (const [, attributes, body] of xml.matchAll(/<testsuite\s([^>]*)>([\s\S]*?)<\/testsuite>/g)) {
    const name = attributes.match(/(?:^|\s)name="([^"]+)"/)?.[1];
    if (!name) continue;
    const file = `e2e/${name}`;
    seconds[file] ??= 0;
    for (const [, time] of body.matchAll(/<testcase\s[^>]*?\stime="([\d.]+)"/g)) seconds[file] += Number(time);
  }
  return seconds;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2];
  const reports = fs.readdirSync(folder).filter((d) => REPORT.test(d)).map((d) => {
    const file = path.join(folder, d, 'playwright', 'junit.xml');
    return { shard: d.match(REPORT)[1], seconds: fs.existsSync(file) ? readReport(fs.readFileSync(file, 'utf8')) : {} };
  });
  if (process.argv.includes('--durations')) {
    const total = {};
    for (const r of reports) for (const [f, s] of Object.entries(r.seconds)) total[f] = (total[f] ?? 0) + s;
    const rows = Object.entries(total).sort(([a], [b]) => a.localeCompare(b)).map(([f, s]) => [f, Math.max(1, Math.round(s))]);
    console.log(JSON.stringify(Object.fromEntries(rows), null, 2));
  } else {
    const chosen = (process.env.SPECS ?? '').split(' ').filter(Boolean);
    const expected = chosen.length ? chosen : publicSpecs(process.cwd());
    const grouped = !['', '{}'].includes((process.env.E2E_GROUPS ?? '').trim());
    const shards = reports.map((r) => ({ shard: r.shard, files: Object.keys(r.seconds) }));
    const problems = expected.length ? checkCoverage(expected, shards, grouped) : ['no spec files found'];
    for (const p of problems) console.error(`::error::${p}`);
    console.log(`${expected.length} spec files expected, ${shards.length} shard reports, ${problems.length} problems`);
    process.exit(problems.length ? 1 : 0);
  }
}
