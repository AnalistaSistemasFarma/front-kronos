#!/usr/bin/env node
/**
 * PreToolUse hook for code turns that may merge into the TESTING branch
 * (codigo.mjs → hooksCodigo with `mergeTesting`).
 *
 * Why (2026-12-17): a development agent could open a PR from a project thread
 * but not merge it into the testing branch, while its direct chat could. People
 * had to switch to the chat to finish the job. The bridge now allows ONE extra
 * action for the authors listed in the Mac-local `mergeTesting` block of
 * repos-por-proyecto.json: `gh pr merge <n> --merge --admin` when the PR base is
 * the repo's testing branch. Production merges and workflow runs stay closed.
 *
 * Claude Code permission rules cannot see the PR base, so this hook checks it
 * with `gh pr view` before the command runs. Everything fails closed.
 *
 * Usage (from the hook settings): node hook-merge-testing.mjs <base64 JSON>
 *   JSON = { repos: [{ name, github, testingBranch, worktree }] }
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Heads that are never merged into testing from a thread (promotion branches). */
const FORBIDDEN_HEADS = new Set(['main', 'master', 'production', 'develop', 'testing', 'Testing']);
const MERGE_RE = /(^|[^A-Za-z0-9_-])gh\s+pr\s+merge(\s|$)/;

function deny(reason) {
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
}

/** Encodes the hook config for the command line (no secrets inside). */
export function encodeConfig(config) {
  return Buffer.from(JSON.stringify(config), 'utf8').toString('base64');
}

export function decodeConfig(arg) {
  const cfg = JSON.parse(Buffer.from(String(arg ?? ''), 'base64').toString('utf8'));
  if (!cfg || !Array.isArray(cfg.repos)) throw new Error('invalid config');
  return cfg;
}

/**
 * Parses a merge command. Accepted forms only:
 *   gh pr merge <n> --merge --admin [-R owner/repo]
 *   cd <dir> && gh pr merge <n> --merge --admin [-R owner/repo]
 * Flags in any order; nothing else, no chaining.
 */
export function parseMergeCommand(command) {
  let c = String(command ?? '').trim();
  let dir = null;
  const cd = /^cd\s+(\S+)\s*&&\s*/.exec(c);
  if (cd) {
    dir = cd[1];
    c = c.slice(cd[0].length);
  }
  if (/[;&|`<>\n\\'"]|\$/.test(c) || (dir && /[;&|`<>\n\\'"$]/.test(dir))) return null;
  const tokens = c.split(/\s+/);
  if (tokens[0] !== 'gh' || tokens[1] !== 'pr' || tokens[2] !== 'merge') return null;
  let number = null;
  let repo = null;
  let merge = false;
  let admin = false;
  for (let i = 3; i < tokens.length; i++) {
    const t = tokens[i];
    if (/^[1-9][0-9]{0,6}$/.test(t) && number === null) number = Number(t);
    else if (t === '--merge') merge = true;
    else if (t === '--admin') admin = true;
    else if ((t === '-R' || t === '--repo') && tokens[i + 1]) repo = tokens[++i];
    else if (t.startsWith('--repo=')) repo = t.slice('--repo='.length);
    else return null;
  }
  if (number === null || !merge || !admin) return null;
  return { number, repo, dir };
}

/** Which allowed repo the command targets (by -R or by the `cd` folder). */
export function resolveRepo(parsed, repos) {
  if (parsed.repo) return repos.find((r) => r.github.toLowerCase() === parsed.repo.toLowerCase()) ?? null;
  if (!parsed.dir) return null;
  const d = parsed.dir.replace(/\/+$/, '');
  return repos.find((r) => d === `codigo/${r.name}` || d === `./codigo/${r.name}` || (r.worktree && d === r.worktree)) ?? null;
}

/** Default PR lookup with the turn's GH_TOKEN (inherited from the Claude Code process). */
function viewPr(github, number) {
  const out = execFileSync('gh', ['pr', 'view', String(number), '-R', github, '--json', 'state,isDraft,baseRefName,headRefName'], { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(out);
}

/** Hook decision. null = no opinion (normal permission rules apply). */
export function decide(input, config, { view = viewPr } = {}) {
  if (input?.tool_name !== 'Bash') return null;
  const command = String(input.tool_input?.command ?? '');
  if (!MERGE_RE.test(command)) return null;
  if (input.agent_id) return deny('Only the main assistant can merge.');
  const usage = 'Merge into the testing branch alone, with no other command: `cd codigo/<repo> && gh pr merge <n> --merge --admin` (never --delete-branch, --squash or --auto).';
  const parsed = parseMergeCommand(command);
  if (!parsed) return deny(usage);
  const repo = resolveRepo(parsed, config.repos ?? []);
  if (!repo) return deny(`This repository is not enabled for merges into testing in this turn. ${usage}`);
  let pr;
  try {
    pr = view(repo.github, parsed.number);
  } catch {
    return deny(`Could not read PR #${parsed.number} in ${repo.github}; nothing was merged.`);
  }
  if (pr?.state !== 'OPEN') return deny(`PR #${parsed.number} is not open.`);
  if (pr.isDraft) return deny(`PR #${parsed.number} is a draft; mark it ready first.`);
  if (pr.baseRefName !== repo.testingBranch) return deny(`PR #${parsed.number} targets ${pr.baseRefName}. From a project thread you can only merge into ${repo.testingBranch}; production merges need Nicolás Rivera or Cristian Baldión.`);
  const head = String(pr.headRefName ?? '');
  if (FORBIDDEN_HEADS.has(head) || head.startsWith('release/')) return deny(`PR #${parsed.number} comes from ${head}, a promotion branch; it is not merged from a thread.`);
  return null;
}

function main() {
  let input = null;
  let config = null;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    process.stdout.write(JSON.stringify(deny('Merge hook: unreadable input.')));
    return;
  }
  // Not a merge: no opinion, even if the config were broken.
  if (input?.tool_name !== 'Bash' || !MERGE_RE.test(String(input.tool_input?.command ?? ''))) return;
  try {
    config = decodeConfig(process.argv[2]);
  } catch {
    process.stdout.write(JSON.stringify(deny('Merge hook: unreadable config; nothing was merged.')));
    return;
  }
  const d = decide(input, config);
  if (d) process.stdout.write(JSON.stringify(d));
}

let isEntry = false;
try {
  isEntry = Boolean(process.argv[1]) && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
} catch {}
if (isEntry) main();
