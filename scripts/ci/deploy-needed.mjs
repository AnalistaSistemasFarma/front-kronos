/**
 * Does a set of changed files reach the deployed app (front or MCP)? Prints true or false.
 *   node scripts/ci/deploy-needed.mjs <file with one path per line>
 * Only paths that are certainly outside the app are listed: anything else deploys.
 */
import { existsSync, readFileSync } from 'node:fs';

const OUTSIDE_THE_APP = [
  /^(docs|e2e|tests|puente-hilos|analytics|\.claude|\.agents|\.vscode)\//,
  /^mcp\/(test|test-integracion)\//,
  /^prisma\/manual\//,
  /^scripts\/(preview|ci|sgc|evidencia)\//,
  /^\.github\/(?!workflows\/(deploy-testing|build-windows)\.yml$|dbconfig\.env\.js$)/,
  /(^|\/)__tests__\//,
  /\.test\.(ts|tsx|mts)$/,
  /^[^/]+\.md$/,
  /^(vitest\.[^/]+|playwright\.config\.ts|\.gitignore|\.graphifyignore)$/,
];

export function deployNeeded(paths) {
  return !paths.length || paths.some((p) => !OUTSIDE_THE_APP.some((r) => r.test(p)));
}

const list = process.argv[2];
if (list) {
  const paths = existsSync(list) ? readFileSync(list, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) : [];
  console.log(deployNeeded(paths));
}
