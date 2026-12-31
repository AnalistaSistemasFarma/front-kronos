import { AGENT_APP_PREFIX, isAgentAppPath } from './paths';

/**
 * Second address of the installation, only for the agent apps on Android. PURE: the middleware uses it.
 *
 * Why it needs ANOTHER HOST NAME: Android gives an installed app its links by scheme, host and path. The main
 * app is installed with the scope `/`, so for Chrome every page of its host is already installed and it never
 * offers the app of an agent there. Another port does not help: Android ignores the port.
 *
 * AGENT_APP_BASE_URL is the setting, read at run time. Without it, or with a value that breaks a rule below,
 * Android has no install button and nothing else changes.
 */
const HOST_PREFIX = /^apps[.-]/i;
/** The matcher of middleware.ts needs the same rule as a literal. */
export const AGENT_HOST_MATCHER_VALUE = 'apps[.-].*';

const isLocal = (hostname: string) => hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.localhost');

/** Host names that can only be the second address. The browser uses it to hide what that address cannot do. */
export const isAgentAppHostname = (hostname: string) => HOST_PREFIX.test(hostname);

function parseOrigin(value: string | undefined): URL | null {
  try {
    const url = new URL((value ?? '').trim());
    return url.protocol === 'https:' || (url.protocol === 'http:' && isLocal(url.hostname)) ? url : null;
  } catch {
    return null;
  }
}

/** Address of the main app, or null when NEXTAUTH_URL is not usable. */
export function mainAppOrigin(env: NodeJS.ProcessEnv = process.env): string | null {
  return parseOrigin(env.NEXTAUTH_URL)?.origin ?? null;
}

/** Address of the agent apps, or null: missing, not https, with a path, the main host or without the prefix. */
export function agentAppOrigin(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = parseOrigin(env.AGENT_APP_BASE_URL);
  const main = parseOrigin(env.NEXTAUTH_URL);
  if (!url || !main || url.hostname === main.hostname || !isAgentAppHostname(url.hostname)) return null;
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
  return url.origin;
}

/** The Host header is exactly the one of the setting. It is only compared, never used to build an address. */
export function isAgentAppHost(host: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const origin = agentAppOrigin(env);
  return Boolean(origin && host && host.toLowerCase() === new URL(origin).host);
}

/** What the chat of an agent, its sign-in and its icon need. Each route still checks the session and its own rules. */
const API_PREFIXES = [
  '/api/agent-app',
  '/api/auth',
  '/api/account-security',
  '/api/avatar',
  '/api/chat',
  '/api/correo/agente',
  '/api/health',
  '/api/meeting-recordings',
  '/api/profile',
  '/api/ui-fonts',
];
const PAGES = ['/login', '/change-password'];
const PUBLIC_FOLDERS = ['/agents', '/brands', '/chat', '/icons', '/landing'];
const ROOT_FILE = /^\/[\w.-]+\.(png|jpe?g|svg|ico|webp|js|mjs|html|txt)$/i;

const under = (pathname: string, prefixes: readonly string[]) =>
  prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

export type AgentHostRule =
  /** Follow the normal checks of the middleware. */
  | 'guarded'
  /** Sign-in pages and public files. */
  | 'public'
  /** A page of the main app: the person continues there. */
  | 'main'
  | 'not-found';

/** What the second address does with a path. */
export function agentHostRule(pathname: string): AgentHostRule {
  if (pathname === '/manifest.webmanifest') return 'not-found'; // The main app is never offered here.
  if (isAgentAppPath(pathname)) return pathname === AGENT_APP_PREFIX ? 'main' : 'guarded';
  if (under(pathname, ['/api'])) return under(pathname, API_PREFIXES) ? 'guarded' : 'not-found';
  if (PAGES.includes(pathname) || ROOT_FILE.test(pathname) || under(pathname, PUBLIC_FOLDERS)) return 'public';
  return 'main';
}

/** The same page in the main app. The path is only added to the configured address, so it cannot change the host. */
export function mainAppUrl(path: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const origin = mainAppOrigin(env);
  if (!origin) return null;
  const url = new URL(origin);
  const query = path.indexOf('?');
  url.pathname = query < 0 ? path : path.slice(0, query);
  if (query >= 0) url.search = path.slice(query);
  url.searchParams.delete('_rsc');
  return url.href;
}
