/**
 * Read-only view of a GitHub repository for the own applications of the
 * Dashboard TI (2026-12-23): latest changes, open pull requests, workflow runs,
 * languages and dependencies. Server side only.
 *
 * GITHUB_READ_TOKEN: fine-grained token with READ access (contents, metadata, pull
 * requests, actions). These tokens cover one account each, so several are written
 * as owner:token, comma separated. Without a token only public repositories answer,
 * with a low hourly limit, so the answers are kept longer.
 * GITHUB_ALLOWED_OWNERS: accounts that can be read (comma separated), so the token
 * cannot be pointed to another account from the form.
 */

const API = 'https://api.github.com';
const TIMEOUT_MS = 8000;
const LIVE_TTL_MS = 30_000;
const LIVE_TTL_ANONYMOUS_MS = 10 * 60_000;
const STACK_TTL_MS = 60 * 60_000;
const ERROR_TTL_MS = 60_000;
const MAX_CACHE = 200;
const DEFAULT_OWNERS = 'AnalistaSistemasFarma,gsslatam';

export interface GithubCommit {
  sha: string;
  title: string;
  author: string;
  date: string;
  url: string;
}
export interface GithubPull {
  number: number;
  title: string;
  author: string;
  base: string;
  draft: boolean;
  updatedAt: string;
  url: string;
}
export interface GithubRun {
  id: number;
  name: string;
  title: string;
  branch: string;
  state: 'running' | 'success' | 'failure' | 'cancelled';
  createdAt: string;
  url: string;
}
export interface GithubActivity {
  branch: string;
  commits: GithubCommit[];
  pulls: GithubPull[];
  runs: GithubRun[];
  fetchedAt: string;
}
export interface GithubDependency {
  name: string;
  version: string;
}
export interface GithubStack {
  languages: Array<{ name: string; percent: number }>;
  dependencies: GithubDependency[];
}

/** Error with a message that can be shown to the user. */
export class GithubError extends Error {}

/** Token for the owner of the repository: its own owner:token entry, or the one without owner. */
export function tokenFor(repository: string): string {
  const owner = repository.split('/')[0].toLowerCase();
  const entries = (process.env.GITHUB_READ_TOKEN ?? '').split(',').map((e) => e.trim()).filter(Boolean);
  const own = entries.find((e) => e.toLowerCase().startsWith(`${owner}:`));
  return own ? own.slice(owner.length + 1).trim() : (entries.find((e) => !e.includes(':')) ?? '');
}

export function isAllowedRepository(repository: string): boolean {
  const owner = repository.split('/')[0]?.toLowerCase();
  const owners = (process.env.GITHUB_ALLOWED_OWNERS || DEFAULT_OWNERS).split(',').map((o) => o.trim().toLowerCase());
  return Boolean(owner) && owners.includes(owner);
}

async function request(path: string, accept = 'application/vnd.github+json'): Promise<Response> {
  const key = tokenFor(path.replace('/repos/', ''));
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      headers: {
        Accept: accept,
        'User-Agent': 'synerlink-it-dashboard',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new GithubError('GitHub no respondió. Intente de nuevo en un momento.');
  }
  if (res.ok) return res;
  if (res.status === 401) throw new GithubError('La llave de GitHub no es válida o ya venció.');
  if (res.status === 429 || res.headers.get('x-ratelimit-remaining') === '0') {
    throw new GithubError('Se alcanzó el límite de consultas de GitHub. Se restablece en menos de una hora.');
  }
  if (res.status === 404 || res.status === 403) {
    throw new GithubError(
      key
        ? 'No se encontró la información: revise el repositorio, la rama y los permisos de la llave de GitHub.'
        : 'El repositorio es privado o no existe. Para verlo falta configurar la llave de lectura de GitHub.'
    );
  }
  throw new GithubError(`GitHub respondió con el código ${res.status}.`);
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const firstLine = (v: unknown) => str(v).split('\n')[0].slice(0, 200);
const getJson = async (path: string): Promise<unknown> => (await request(path)).json();

export function toCommit(raw: Json): GithubCommit {
  const commit = obj(raw.commit);
  const author = obj(commit.author);
  // A merge commit hides the title of the pull request in the third line of the message.
  const lines = str(commit.message).split('\n').map((l) => l.trim()).filter(Boolean);
  const merge = /^Merge pull request (#\d+)/.exec(lines[0] ?? '');
  const title = merge && lines[1] ? `${lines[1]} (${merge[1]})` : (lines[0] ?? '');
  return {
    sha: str(raw.sha).slice(0, 7),
    title: title.slice(0, 200),
    author: str(author.name) || str(obj(raw.author).login),
    date: str(obj(commit.committer).date) || str(author.date),
    url: str(raw.html_url),
  };
}

export function runState(status: string, conclusion: string): GithubRun['state'] {
  if (status !== 'completed') return 'running';
  if (conclusion === 'success') return 'success';
  return conclusion === 'cancelled' || conclusion === 'skipped' || conclusion === 'neutral' ? 'cancelled' : 'failure';
}

async function loadActivity(repository: string, branch: string): Promise<GithubActivity> {
  const base = `/repos/${repository}`;
  // Pull requests and runs are extras: without permission for them the changes are still shown.
  const [commits, pulls, runs] = await Promise.all([
    getJson(`${base}/commits?per_page=15${branch ? `&sha=${encodeURIComponent(branch)}` : ''}`),
    getJson(`${base}/pulls?state=open&sort=updated&direction=desc&per_page=10`).catch(() => []),
    getJson(`${base}/actions/runs?per_page=10`).catch(() => ({})),
  ]);
  return {
    branch,
    commits: list(commits).map(toCommit),
    pulls: list(pulls).map((p) => ({
      number: Number(p.number),
      title: firstLine(p.title),
      author: str(obj(p.user).login),
      base: str(obj(p.base).ref),
      draft: p.draft === true,
      updatedAt: str(p.updated_at),
      url: str(p.html_url),
    })),
    runs: list(obj(runs).workflow_runs).map((r) => ({
      id: Number(r.id),
      name: str(r.name),
      title: firstLine(r.display_title),
      branch: str(r.head_branch),
      state: runState(str(r.status), str(r.conclusion)),
      createdAt: str(r.created_at),
      url: str(r.html_url),
    })),
    fetchedAt: new Date().toISOString(),
  };
}

export function languageShares(raw: unknown): GithubStack['languages'] {
  const entries = Object.entries(obj(raw)).filter((e): e is [string, number] => typeof e[1] === 'number' && e[1] > 0);
  const total = entries.reduce((sum, [, bytes]) => sum + bytes, 0);
  return entries.sort((a, b) => b[1] - a[1]).map(([name, bytes]) => ({ name, percent: Math.round((bytes / total) * 1000) / 10 }));
}

/** Runtime dependencies of a package.json. */
export function packageDependencies(text: string): GithubDependency[] {
  try {
    return Object.entries(obj(obj(JSON.parse(text)).dependencies)).map(([name, version]) => ({ name, version: str(version) }));
  } catch {
    return [];
  }
}

/** Direct dependencies of a go.mod (the indirect ones are left out). */
export function goDependencies(text: string): GithubDependency[] {
  return text
    .split('\n')
    .filter((l) => !l.includes('// indirect'))
    .map((l) => l.trim().replace(/^require\s+/, '').split(/\s+/))
    .filter(([name, version]) => name.includes('/') && name.includes('.') && /^v\d/.test(version ?? ''))
    .map(([name, version]) => ({ name, version }));
}

async function loadStack(repository: string): Promise<GithubStack> {
  const base = `/repos/${repository}`;
  const file = (path: string) =>
    request(`${base}/contents/${path}`, 'application/vnd.github.raw+json').then((r) => r.text()).catch(() => null);
  const [languages, pkg, goMod] = await Promise.all([getJson(`${base}/languages`), file('package.json'), file('go.mod')]);
  return {
    languages: languageShares(languages),
    dependencies: [...(pkg ? packageDependencies(pkg) : []), ...(goMod ? goDependencies(goMod) : [])],
  };
}

type Entry = { until: number; value: Promise<unknown> };
const cache = new Map<string, Entry>();

/** Shared answer per key, so several users watching the same screen cost one request. */
function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value as Promise<T>;
  const value = load();
  const entry: Entry = { until: Date.now() + ttl, value };
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as string);
  value.catch(() => {
    entry.until = Math.min(entry.until, Date.now() + ERROR_TTL_MS);
  });
  return value;
}

export const clearGithubCache = () => cache.clear();

function assertAllowed(repository: string) {
  if (!isAllowedRepository(repository)) throw new GithubError('Esa cuenta de GitHub no está autorizada en el tablero.');
}

export async function githubActivity(repository: string, branch: string): Promise<GithubActivity> {
  assertAllowed(repository);
  const ttl = tokenFor(repository) ? LIVE_TTL_MS : LIVE_TTL_ANONYMOUS_MS;
  return cached(`activity:${repository}:${branch}`, ttl, () => loadActivity(repository, branch));
}

export async function githubStack(repository: string): Promise<GithubStack> {
  assertAllowed(repository);
  return cached(`stack:${repository}`, STACK_TTL_MS, () => loadStack(repository));
}

/** Main languages to store with the application when none were typed. Never fails. */
export async function mainLanguages(repository: string): Promise<string[]> {
  try {
    const { languages } = await githubStack(repository);
    return languages.filter((l) => l.percent >= 1).slice(0, 6).map((l) => l.name);
  } catch {
    return [];
  }
}
