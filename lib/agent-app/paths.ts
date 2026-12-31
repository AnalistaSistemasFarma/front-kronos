/**
 * Addresses of the installable app of ONE agent. PURE: used by the middleware, the server and the browser.
 *
 * The scope ends with a slash on purpose: a manifest scope is a prefix, and `/a/andrea` would also
 * cover `/a/andrea-olp`.
 */
export const AGENT_APP_PREFIX = '/a';

const CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/;

export function isAgentAppCode(value: unknown): value is string {
  return typeof value === 'string' && CODE.test(value);
}

const base = (code: string) => `${AGENT_APP_PREFIX}/${encodeURIComponent(code)}`;

export const agentAppId = (code: string) => base(code);
export const agentAppScope = (code: string) => `${base(code)}/`;
export const agentAppInstallPath = (code: string) => `${base(code)}/install`;
export const agentAppChatPath = (code: string) => `${base(code)}/chat`;
export const agentAppManifestPath = (code: string) => `${base(code)}/manifest.webmanifest`;

export function isAgentAppPath(pathname: string | null | undefined): boolean {
  return pathname === AGENT_APP_PREFIX || Boolean(pathname?.startsWith(`${AGENT_APP_PREFIX}/`));
}

/** Chat of the agent in the main app. */
export const mainAppChatPath = (code: string) => `/process/chat?agent=${encodeURIComponent(code)}`;

/** `?from=menu`: the person came from the chat of the main app. */
export const AGENT_APP_FROM_MENU = 'menu';
export const agentAppMenuHref = (code: string) => `${agentAppInstallPath(code)}?from=${AGENT_APP_FROM_MENU}`;
