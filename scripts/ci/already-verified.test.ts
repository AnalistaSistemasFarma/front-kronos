import { describe, expect, it } from 'vitest';
import { REQUIRED, decide } from './already-verified.mjs';

const repo = 'owner/repo';
const pull = { number: 7, merged_at: '2026-12-29T14:20:45Z', merge_commit_sha: 'merge', base: { ref: 'main' }, head: { sha: 'head', repo: { full_name: repo } } };
const check = (name: string, extra = {}) => ({ name, status: 'completed', conclusion: 'success', app: { slug: 'github-actions' }, ...extra });
const good = {
  sha: 'merge',
  repo,
  pulls: [pull],
  trees: { merge: 'tree', head: 'tree' },
  checks: REQUIRED.map((name) => check(name)),
  files: ['components/Table.tsx'],
  relevant: false,
};

describe('already-verified', () => {
  it('skips the repeat only when everything is proven', () => {
    expect(decide(good)).toEqual({ verified: true, reason: 'pull request #7 checked the same content' });
  });

  it.each([
    ['a direct push', { pulls: [] }],
    ['a pull request that is not merged', { pulls: [{ ...pull, merged_at: null }] }],
    ['another merge commit', { pulls: [{ ...pull, merge_commit_sha: 'other' }] }],
    ['a merge to another branch', { pulls: [{ ...pull, base: { ref: 'testing' } }] }],
    ['a fork', { pulls: [{ ...pull, head: { sha: 'head', repo: { full_name: 'other/repo' } } }] }],
    ['different content', { trees: { merge: 'tree', head: 'other' } }],
    ['no content data', { trees: undefined }],
    ['no checks', { checks: [] }],
    ['one required check missing', { checks: [check(REQUIRED[0])] }],
    ['a required check that failed', { checks: [check(REQUIRED[0]), check(REQUIRED[1], { conclusion: 'failure' })] }],
    ['a required check that was skipped', { checks: [check(REQUIRED[0], { conclusion: 'skipped' }), check(REQUIRED[1])] }],
    ['a second run still in progress', { checks: [...good.checks, check(REQUIRED[0], { status: 'in_progress', conclusion: null })] }],
    ['a check with the same name from another app', { checks: [check(REQUIRED[0], { app: { slug: 'other' } }), check(REQUIRED[1])] }],
    ['no list of files', { files: [] }],
    ['a list of files that may be cut', { files: Array(3000).fill('a.ts') }],
    ['a change in the SGC, the schema or the dependencies', { relevant: true }],
    ['an unknown answer about the SGC', { relevant: undefined }],
  ])('runs everything with %s', (_case, change) => {
    expect(decide({ ...good, ...change }).verified).toBe(false);
  });
});
