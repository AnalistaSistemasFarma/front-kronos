#!/usr/bin/env node
/**
 * Push to main right after a merge: did the pull request already check exactly this content?
 *
 * Prints `verified=true` only when ALL of this is proven:
 *   - the commit is the merge of a pull request to main from a branch of this repository;
 *   - the merge and the head of the pull request have the same git tree (same files, same bytes);
 *   - both required checks finished with success on that head, in every run;
 *   - the change does not touch the SGC, the schema, the dependencies or the CI files
 *     (scripts/ci/integracion-relevante.mjs), so their evidence is still made on the merge commit.
 * Any other case, missing data or error prints `verified=false` and everything runs.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The required checks of main (branch protection).
export const REQUIRED = ['Front — tsc, lint, build, tests', 'MCP — build y tests'];
// The API returns at most this many files; a longer list is not complete.
const MAX_FILES = 3000;

export function decide({ sha, repo, pulls, trees, checks, files, relevant }) {
  const no = (reason) => ({ verified: false, reason });
  const pull = findPull(pulls, sha, repo);
  if (!pull) return no('the commit is not the merge of a pull request to main from this repository');
  if (!trees?.merge || trees.merge !== trees.head) return no('the merge does not have the same content as the pull request');
  for (const name of REQUIRED) {
    const runs = (checks ?? []).filter((c) => c.name === name && c.app?.slug === 'github-actions');
    if (runs.length === 0) return no(`no result for "${name}"`);
    if (runs.some((c) => c.status !== 'completed' || c.conclusion !== 'success')) return no(`"${name}" did not finish with success in every run`);
  }
  if (!files?.length || files.length >= MAX_FILES) return no('the list of changed files is not complete');
  if (relevant !== false) return no('the change touches the SGC, the schema, the dependencies or the CI files');
  return { verified: true, reason: `pull request #${pull.number} checked the same content` };
}

export function findPull(pulls, sha, repo) {
  return (pulls ?? []).find((p) => p.merged_at && p.merge_commit_sha === sha && p.base?.ref === 'main' && p.head?.repo?.full_name === repo);
}

function api(route, jq) {
  const out = execFileSync('gh', ['api', '--paginate', route, '--jq', jq], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function isRelevant(files) {
  const list = path.join(mkdtempSync(path.join(tmpdir(), 'already-verified-')), 'files.txt');
  writeFileSync(list, files.join('\n'));
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'integracion-relevante.mjs');
  const out = execFileSync(process.execPath, [script, list], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return out.trim() !== 'relevante=false';
}

function collect(sha, repo) {
  const base = `repos/${repo}`;
  const pulls = api(`${base}/commits/${sha}/pulls`, '.[]');
  const data = { sha, repo, pulls };
  const pull = findPull(pulls, sha, repo);
  if (!pull) return data;
  const tree = (commit) => api(`${base}/git/commits/${commit}`, '.tree.sha | tojson')[0];
  data.trees = { merge: tree(sha), head: tree(pull.head.sha) };
  data.checks = api(`${base}/commits/${pull.head.sha}/check-runs?per_page=100`, '.check_runs[] | {name, status, conclusion, app: {slug: .app.slug}}');
  data.files = api(`${base}/pulls/${pull.number}/files?per_page=100`, '.[] | .filename, (.previous_filename // empty) | tojson');
  data.relevant = isRelevant(data.files);
  return data;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let result;
  try {
    result = decide(collect(process.env.GITHUB_SHA, process.env.GITHUB_REPOSITORY));
  } catch (error) {
    result = { verified: false, reason: `the check failed (${String(error.message).split('\n')[0]})` };
  }
  console.error(`[already-verified] ${result.verified ? 'no repeat' : 'everything runs'}: ${result.reason}`);
  console.log(`verified=${result.verified}`);
}
