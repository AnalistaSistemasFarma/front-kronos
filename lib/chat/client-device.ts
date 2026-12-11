/**
 * DEVICE OF THE PERSON WHO WROTE A MESSAGE (2026-12-04).
 *
 * Request from Nicolás Rivera (SynerLink conversation 1, message 47272): the agent should answer
 * phone-style (short bubbles, lists) when the person is on a phone and computer-style (one
 * structured message, tables) on a desktop. The agent learns it from the delivered message:
 * `device` in /api/chat/agent/inbox, «Dispositivo: celular» in the bridges' turn header.
 *
 * Two values only: a TABLET counts as 'mobile' (small screen, touch, no wide tables).
 *
 * Sources, in order (all of them are declared by the client: this is a style hint, never a
 * security or audit fact):
 *   1. `x-client-device`, sent by our own chat client (lib/chat/client-device-browser.ts). It is
 *      the only one that catches an iPad: iPadOS Safari sends a Macintosh user agent.
 *   2. `sec-ch-ua-mobile` (Chromium client hint): `?1` = mobile.
 *   3. The user agent string.
 * Nothing conclusive = null (the agent then answers as on a computer).
 */

export type ClientDevice = 'mobile' | 'desktop';

/** Values accepted from the `x-client-device` header (anything else is ignored). */
export const CLIENT_DEVICE_HEADER = 'x-client-device';

export function isClientDevice(value: unknown): value is ClientDevice {
  return value === 'mobile' || value === 'desktop';
}

// Plain alternations, no nested quantifiers (security/detect-unsafe-regex): the input is an HTTP header.
const MOBILE_UA = /mobi|android|iphone|ipad|ipod|tablet|silk|kindle|playbook|blackberry|bb10|opera mini|iemobile|webos/i;
const DESKTOP_UA = /windows nt|macintosh|mac os x|x11|linux|cros/i;

/** Device from a user agent string alone, or null when it says nothing useful. */
export function deviceFromUserAgent(userAgent: string | null | undefined): ClientDevice | null {
  const ua = (userAgent ?? '').slice(0, 400);
  if (!ua.trim()) return null;
  if (MOBILE_UA.test(ua)) return 'mobile';
  if (DESKTOP_UA.test(ua)) return 'desktop';
  return null;
}

/** Device of a request (see the source order above). */
export function resolveClientDevice(input: {
  hint?: string | null;
  chUaMobile?: string | null;
  userAgent?: string | null;
}): ClientDevice | null {
  const hint = (input.hint ?? '').trim().toLowerCase();
  if (isClientDevice(hint)) return hint;
  const ch = (input.chUaMobile ?? '').trim();
  if (ch === '?1') return 'mobile';
  const fromUa = deviceFromUserAgent(input.userAgent);
  if (fromUa) return fromUa;
  if (ch === '?0') return 'desktop';
  return null;
}

export function readClientDevice(headers: Headers): ClientDevice | null {
  return resolveClientDevice({
    hint: headers.get(CLIENT_DEVICE_HEADER),
    chUaMobile: headers.get('sec-ch-ua-mobile'),
    userAgent: headers.get('user-agent'),
  });
}

/** Stored value (chat_message.client_device) → API value. Unknown strings become null. */
export function storedDevice(value: string | null | undefined): ClientDevice | null {
  return isClientDevice(value) ? value : null;
}

/** Spanish word the agents read in the turn header («Dispositivo: celular»). */
export function deviceLabelEs(device: ClientDevice | null): 'celular' | 'computador' | null {
  if (device === 'mobile') return 'celular';
  if (device === 'desktop') return 'computador';
  return null;
}
