import { isAgentAppPath } from './paths';

/**
 * Where the automatic sign-out leaves the person. In the app of an agent: the sign-in page of the SAME
 * address, and then back to that agent. In the main app: as always.
 */
export function signedOutUrl(reason: string, { origin, pathname }: { origin: string; pathname: string }): string {
  if (!isAgentAppPath(pathname)) return `/login?reason=${reason}`;
  return `${origin}/login?reason=${reason}&callbackUrl=${encodeURIComponent(pathname)}`;
}
